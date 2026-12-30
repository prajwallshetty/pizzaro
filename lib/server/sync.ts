import pg from 'pg'
import { beginCopy, deleteRows, readRows, tables, writeRows } from './copy'

/*
 * One-way copy from the shop to a cloud database, so the owner can look at the
 * dashboard and reports from anywhere. The shop never waits for it: a trigger
 * notes each changed row in SyncOutbox, and this sends the current version of
 * those rows whenever the internet works.
 */

const connect = async (url: string) => {
  const c = new pg.Client({ connectionString: url, connectionTimeoutMillis: 10_000, query_timeout: 60_000 })
  c.on('error', () => {}) // a dropped line shows up on the next query
  await c.connect()
  return c
}

/** A new or replaced cloud database needs everything, not only what changes from now on. */
export async function isEmptyCloud(cloudUrl: string): Promise<boolean> {
  const c = await connect(cloudUrl)
  try {
    return (await c.query('SELECT 1 FROM "User" LIMIT 1')).rowCount === 0
  } finally {
    await c.end()
  }
}

/** Two restaurants must never write into one cloud database: their bills would replace each other. */
export async function checkOutlet(localUrl: string, cloudUrl: string) {
  const [local, cloud] = [await connect(localUrl), await connect(cloudUrl)]
  try {
    const read = async (c: pg.Client) => (await c.query(`SELECT value FROM "Setting" WHERE id = 'outlet'`)).rows[0]?.value as string | undefined
    // Restaurants set up before outlets had a number get one now.
    await local.query(`INSERT INTO "Setting" VALUES ('outlet', to_jsonb(gen_random_uuid()::text)) ON CONFLICT DO NOTHING`)
    const [mine, theirs] = [await read(local), await read(cloud)]
    if (theirs && theirs !== mine) throw new Error('This cloud database belongs to another outlet. Every outlet needs its own.')
    if (!theirs) await cloud.query(`INSERT INTO "Setting" VALUES ('outlet', $1)`, [JSON.stringify(mine)])
  } finally {
    await Promise.all([local.end(), cloud.end()])
  }
}

/** Turn change tracking on or off. Turning it on, or `again`, queues everything that exists. */
export async function setSync(localUrl: string, on: boolean, again = false) {
  const c = await connect(localUrl)
  try {
    await c.query('BEGIN')
    const { rows } = await c.query(`SELECT value FROM "Setting" WHERE id = 'cloud_sync' FOR UPDATE`)
    if ((rows[0]?.value === true) !== on || again) {
      await c.query(`INSERT INTO "Setting" VALUES ('cloud_sync', $1) ON CONFLICT (id) DO UPDATE SET value = excluded.value`, [JSON.stringify(on)])
      await c.query('DELETE FROM "SyncOutbox"')
      if (on)
        for (const t of await tables(c))
          await c.query(`INSERT INTO "SyncOutbox" ("table", "rowId") SELECT $1, id::text FROM "${t}" ${t === 'Setting' ? `WHERE id = 'settings'` : ''} ORDER BY id`, [t])
    }
    await c.query('COMMIT')
  } finally {
    await c.end()
  }
}

// Two rows can trade a unique value within one batch (say, two product codes).
const SWAPPABLE: Record<string, string> = { User: 'name', Product: 'code', Customer: 'mobile', Ingredient: 'name', Location: 'name', Supplier: 'name' }

async function send(local: pg.Client, cloud: pg.Client, limit: number, careful: boolean): Promise<number> {
  await local.query('BEGIN ISOLATION LEVEL REPEATABLE READ')
  try {
    const { rows } = await local.query<{ id: string; table: string; rowId: string }>(`SELECT id, "table", "rowId" FROM "SyncOutbox" ORDER BY id LIMIT $1`, [limit])
    if (rows.length) {
      const order = await tables(local)
      const byTable = Map.groupBy(rows, (r) => r.table)
      const batch = []
      for (const t of order) {
        const ids = [...new Set((byTable.get(t) ?? []).map((r) => r.rowId))]
        if (!ids.length) continue
        const { json, found } = await readRows(local, t, ids)
        const have = new Set(found)
        batch.push({ t, json, found, gone: ids.filter((i) => !have.has(i)) })
      }
      await beginCopy(cloud)
      try {
        for (const b of batch.toReversed()) if (b.gone.length) await deleteRows(cloud, b.t, b.gone)
        for (const b of batch) {
          if (careful && SWAPPABLE[b.t]) await cloud.query(`UPDATE "${b.t}" SET "${SWAPPABLE[b.t]}" = '~' || id WHERE id::text = ANY($1)`, [b.found])
          if (b.found.length) await writeRows(cloud, b.t, b.json)
        }
        await cloud.query('COMMIT')
      } catch (e) {
        await cloud.query('ROLLBACK').catch(() => {})
        throw e
      }
      await local.query(`DELETE FROM "SyncOutbox" WHERE id = ANY($1::bigint[])`, [rows.map((r) => r.id)])
    }
    await local.query('COMMIT')
    return rows.length
  } catch (e) {
    await local.query('ROLLBACK').catch(() => {})
    throw e
  }
}

/**
 * The only thing that travels the other way: ratings customers gave through the cloud
 * copy. The shop keeps them, and from there they go up again like any other row.
 */
export async function pullFeedback(localUrl: string, cloudUrl: string): Promise<number> {
  const cloud = await connect(cloudUrl)
  let local: pg.Client | null = null
  try {
    const { rows } = await cloud.query<{ id: number; json: string }>(`SELECT id, row_to_json(f)::text AS json FROM "Feedback" f WHERE NOT "atShop" ORDER BY id LIMIT 500`)
    if (!rows.length) return 0
    local = await connect(localUrl)
    const { rowCount } = await local.query(
      `INSERT INTO "Feedback" (id, overall, food, service, comment, name, mobile, at) SELECT f.id, f.overall, f.food, f.service, f.comment, COALESCE(f.name, ''), COALESCE(f.mobile, ''), f.at
       FROM json_populate_recordset(null::"Feedback", $1::json) f JOIN "Order" o ON o.id = f.id ON CONFLICT (id) DO NOTHING`,
      [`[${rows.map((r) => r.json).join(',')}]`],
    )
    // Saved at the shop first: if this fails, the next round finds them there already.
    await beginCopy(cloud)
    await cloud.query(`UPDATE "Feedback" SET "atShop" = true WHERE id = ANY($1::int[])`, [rows.map((r) => r.id)])
    await cloud.query('COMMIT')
    return rowCount ?? 0
  } finally {
    await cloud.end().catch(() => {})
    await local?.end().catch(() => {})
  }
}

/** Send everything that is waiting. Returns how many changes went out. */
export async function pushChanges(localUrl: string, cloudUrl: string, size = 2000): Promise<number> {
  const local = await connect(localUrl)
  let cloud: pg.Client | null = null
  try {
    cloud = await connect(cloudUrl)
    let total = 0
    let limit = size
    let careful = false
    for (;;) {
      try {
        const n = await send(local, cloud, limit, careful)
        total += n
        if (n < limit) return total
        ;(limit = size), (careful = false)
      } catch (e) {
        const code = (e as { code?: string }).code
        if (code === '23505' && !careful) careful = true
        // A row points to one that is further back in the queue: take a bigger bite.
        else if (code === '23503' && limit < 1e7) limit *= 8
        else throw e
      }
    }
  } finally {
    await local.end().catch(() => {})
    await cloud?.end().catch(() => {})
  }
}

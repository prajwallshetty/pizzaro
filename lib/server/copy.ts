import type { Client } from 'pg'

// Moves whole rows between databases as JSON. Used by backup, restore and cloud sync.

/** Rows that belong to one computer only. */
const LOCAL = ['Session', 'SyncOutbox', 'PrintJob', 'PrintDevice', 'LoginAttempt', 'SigningKey', '_prisma_migrations']
const q = (name: string) => `"${name.replaceAll('"', '""')}"`

/** Every table worth copying, each after the tables it points to. */
export async function tables(c: Client): Promise<string[]> {
  const { rows } = await c.query<{ name: string }>(`SELECT tablename AS name FROM pg_tables WHERE schemaname = current_schema() ORDER BY 1`)
  const { rows: refs } = await c.query<{ a: string; b: string }>(
    `SELECT x.relname AS a, y.relname AS b FROM pg_constraint JOIN pg_class x ON x.oid = conrelid JOIN pg_class y ON y.oid = confrelid
     WHERE contype = 'f' AND connamespace = current_schema()::regnamespace AND conrelid <> confrelid`,
  )
  const out: string[] = []
  const visit = (t: string) => {
    if (out.includes(t)) return
    refs.filter((r) => r.a === t).forEach((r) => visit(r.b))
    out.push(t)
  }
  rows.forEach((r) => visit(r.name))
  return out.filter((t) => !LOCAL.includes(t))
}

/** Rows as a JSON array. Kept as text, so no number is ever rounded on the way. */
export async function readRows(c: Client, table: string, ids: string[]): Promise<{ json: string; found: string[] }> {
  const { rows } = await c.query(`SELECT id::text AS id, row_to_json(t)::text AS json FROM ${q(table)} t WHERE id::text = ANY($1) ORDER BY t.id`, [ids])
  return { json: `[${rows.map((r) => r.json).join(',')}]`, found: rows.map((r) => r.id) }
}

export async function* readAll(c: Client, table: string, size = 2000) {
  let last: unknown = null
  for (;;) {
    const { rows } = await c.query(
      `SELECT id, row_to_json(t)::text AS json FROM ${q(table)} t ${last === null ? '' : 'WHERE id > $1'} ORDER BY id LIMIT ${size}`,
      last === null ? [] : [last],
    )
    if (!rows.length) return
    yield rows.map((r) => r.json as string)
    last = rows.at(-1)!.id
  }
}

const columnCache = new WeakMap<Client, Map<string, string[]>>()
async function columns(c: Client, table: string) {
  const known = columnCache.get(c) ?? new Map<string, string[]>()
  columnCache.set(c, known)
  if (!known.has(table)) {
    const { rows } = await c.query(`SELECT column_name FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = $1`, [table])
    known.set(table, rows.map((r) => r.column_name))
  }
  return known.get(table)!
}

/** Insert rows, or replace the ones that exist. */
export async function writeRows(c: Client, table: string, json: string) {
  const cols = await columns(c, table)
  const list = cols.map(q).join(', ')
  await c.query(
    `INSERT INTO ${q(table)} (${list}) SELECT ${list} FROM json_populate_recordset(null::${q(table)}, $1::json)
     ON CONFLICT (id) DO UPDATE SET ${cols.map((x) => `${q(x)} = excluded.${q(x)}`).join(', ')}`,
    [json],
  )
}
export const deleteRows = (c: Client, table: string, ids: string[]) => c.query(`DELETE FROM ${q(table)} WHERE id::text = ANY($1)`, [ids])

/** Start a transaction that may write finished records, in any order. */
export async function beginCopy(c: Client) {
  await c.query(`BEGIN; SET LOCAL pos.sync = 'on'; SET CONSTRAINTS ALL DEFERRED`)
}

export async function resetSequences(c: Client, list: string[]) {
  for (const t of list) {
    const { rows } = await c.query(`SELECT pg_get_serial_sequence($1, 'id') AS seq`, [q(t)])
    if (rows[0].seq) await c.query(`SELECT setval($1, COALESCE((SELECT max(id) FROM ${q(t)}), 0) + 1, false)`, [rows[0].seq])
  }
}

import fs from 'node:fs'
import path from 'node:path'
import readline from 'node:readline'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { createGunzip, createGzip } from 'node:zlib'
import pg from 'pg'
import { formatWhen, localDate } from '../time'
import { dataDir } from './db'
import { beginCopy, readAll, resetSequences, tables, writeRows } from './copy'

/** Write everything to one compressed file: a header line, then one line per block of rows. */
export async function backupTo(url: string, file: string) {
  const c = new pg.Client({ connectionString: url })
  await c.connect()
  try {
    // One consistent moment, while the tills keep working.
    await c.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY')
    const lines = async function* () {
      const { rows } = await c.query('SELECT migration_name FROM _prisma_migrations WHERE finished_at IS NOT NULL ORDER BY migration_name DESC LIMIT 1')
      yield JSON.stringify({ pizzaro: 1, version: rows[0]?.migration_name ?? null }) + '\n'
      for (const t of await tables(c)) for await (const rows of readAll(c, t)) yield `{"table":${JSON.stringify(t)},"rows":[${rows.join(',')}]}\n`
      yield '{"end":true}\n'
    }
    await pipeline(Readable.from(lines()), createGzip(), fs.createWriteStream(`${file}.tmp`))
    fs.renameSync(`${file}.tmp`, file)
  } finally {
    await c.end()
  }
}

/** Put a backup into an empty database of the same version. All or nothing. */
export async function restoreFrom(url: string, file: string) {
  const c = new pg.Client({ connectionString: url })
  await c.connect()
  try {
    const list = await tables(c)
    if ((await c.query('SELECT 1 FROM "User" LIMIT 1')).rowCount) throw new Error('This database already has data. Restore into an empty one.')
    await beginCopy(c)
    // A new database comes with a chart of accounts, quotes and work shifts; the backup has the real ones.
    for (const t of list.toReversed()) await c.query(`DELETE FROM "${t}"`)
    const { rows } = await c.query('SELECT migration_name FROM _prisma_migrations ORDER BY migration_name DESC LIMIT 1')
    let ended = false
    let count = 0
    for await (const line of readline.createInterface({ input: fs.createReadStream(file).pipe(createGunzip()) })) {
      const x = JSON.parse(line)
      // Backups from before the name change say pizzapos.
      if ((x.pizzaro || x.pizzapos) && x.version !== rows[0]?.migration_name) throw new Error(`This backup is from version ${x.version}; the program is at ${rows[0]?.migration_name}.`)
      if (x.end) ended = true
      if (!x.table) continue
      if (!list.includes(x.table)) throw new Error(`Unknown table ${x.table}`)
      // Cut the rows out of the line itself, so numbers are not reinterpreted.
      await writeRows(c, x.table, line.slice(line.indexOf('"rows":') + 7, -1))
      count += x.rows.length
    }
    if (!ended) throw new Error('The backup file is incomplete.')
    await resetSequences(c, list)
    await c.query('COMMIT')
    return count
  } finally {
    await c.end()
  }
}

const NAME = /^(pizzaro|pizzapos)-(\d{4}-\d\d-\d\d)\.json\.gz$/
const dayOf = (f: string) => NAME.exec(f)?.[2] ?? ''
const listed = (dir: string) => (fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => NAME.test(f)).sort((a, b) => dayOf(a).localeCompare(dayOf(b))) : [])

/** Newest daily file in the backup folder is replaced through the day; old ones are removed. */
export async function dailyBackup(url: string, dir: string, date: string, keep = 30, copyTo = '') {
  fs.mkdirSync(dir, { recursive: true })
  const name = `pizzaro-${date}.json.gz`
  await backupTo(url, path.join(dir, name))
  for (const f of listed(dir).slice(0, -keep)) fs.rmSync(path.join(dir, f))
  if (!copyTo) return
  // Not created: a missing folder means the drive is not plugged in, and files must not land underneath.
  if (!fs.existsSync(copyTo)) throw new Error(`The second backup folder ${copyTo} is not there. Is the drive plugged in?`)
  const target = path.join(copyTo, name)
  fs.copyFileSync(path.join(dir, name), `${target}.tmp`)
  fs.renameSync(`${target}.tmp`, target)
  for (const f of listed(copyTo).slice(0, -keep)) fs.rmSync(path.join(copyTo, f))
}

type BackupSettings = { keepDays: number; folder: string }
const main = () => path.join(/*turbopackIgnore: true*/ dataDir(), 'backups')
export const backupNow = (url: string, s: BackupSettings) => dailyBackup(url, main(), localDate(Date.now()), s.keepDays, s.folder)
export function listBackups(s: BackupSettings) {
  const last = (dir: string) => {
    const f = listed(dir).at(-1)
    if (!f) return null
    const { mtimeMs, size } = fs.statSync(path.join(dir, f))
    return { when: formatWhen(mtimeMs), size }
  }
  return { folder: main(), count: listed(main()).length, last: last(main()), second: s.folder ? { ready: fs.existsSync(s.folder), last: last(s.folder) } : null }
}

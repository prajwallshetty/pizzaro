// The shop's own PostgreSQL, kept in data/pg. Used unless DATABASE_URL points elsewhere.
import { spawnSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import pg from 'pg'

const NAME = 'pizzapos'

const reach = async (url) => {
  const c = new pg.Client({ connectionString: url, connectionTimeoutMillis: 3000 })
  try {
    await c.connect()
    return true
  } catch {
    return false
  } finally {
    await c.end().catch(() => {})
  }
}

/** Start it (first time: create it) and return its address and a way to stop it. */
export async function startPostgres({ dir = path.resolve(process.env.POS_DATA_DIR || 'data'), port = Number(process.env.POS_DB_PORT) || 5433, database = NAME } = {}) {
  fs.mkdirSync(dir, { recursive: true })
  const secret = path.join(dir, 'pg-password')
  if (!fs.existsSync(secret)) fs.writeFileSync(secret, randomBytes(18).toString('hex'), { mode: 0o600 })
  const password = fs.readFileSync(secret, 'utf8').trim()
  const url = `postgresql://postgres:${password}@127.0.0.1:${port}/${database}`
  // Still running after the program was killed: carry on with it.
  if (await reach(url)) return { url, stop: async () => {} }

  const { default: EmbeddedPostgres } = await import('embedded-postgres')
  const databaseDir = path.join(dir, 'pg')
  const log = []
  const db = new EmbeddedPostgres({
    databaseDir, port, password, user: 'postgres', persistent: true, authMethod: 'scram-sha-256',
    createPostgresUser: process.getuid?.() === 0, // PostgreSQL refuses to run as root
    initdbFlags: ['--encoding=UTF8', '--locale=C'],
    postgresFlags: ['-c', 'listen_addresses=127.0.0.1'],
    onLog: (m) => log.push(String(m)) > 50 && log.shift(),
    onError: (m) => log.push(String(m)) > 50 && log.shift(),
  })
  try {
    if (!fs.existsSync(path.join(databaseDir, 'PG_VERSION'))) await db.initialise()
    await db.start()
    if (!(await reach(url))) await db.createDatabase(database)
  } catch (e) {
    throw new Error(`The database did not start. ${e?.message ?? ''}\n${log.join('')}`)
  }
  return { url, stop: () => db.stop() }
}

/** Bring a database up to the current version. Safe to run every time. */
export function migrate(url) {
  const r = spawnSync(process.execPath, ['node_modules/prisma/build/index.js', 'migrate', 'deploy'], {
    env: { ...process.env, DATABASE_URL: url, PRISMA_HIDE_UPDATE_MESSAGE: '1', CHECKPOINT_DISABLE: '1' }, encoding: 'utf8',
  })
  if (r.status !== 0) throw new Error(`Updating the database failed.\n${r.stdout}\n${r.stderr}`)
}

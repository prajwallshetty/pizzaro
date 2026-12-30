import { existsSync } from 'node:fs'
import { migrate } from '../scripts/postgres.mjs'
import { importImages } from '../lib/server/images'
import { backupNow } from '../lib/server/backup'
import { closeDays } from '../lib/server/day'
import { getDb, getSettings } from '../lib/server/db'
import { heartbeat, sweep } from '../lib/server/jobs'
import { checkOutlet, isEmptyCloud, pullFeedback, pushChanges, setSync } from '../lib/server/sync'
import { logError } from '../lib/server/log'
import { printNext } from './worker'

// The local service: a small process, separate from the web app. It takes print
// jobs from the queue and talks to the printers, so a stuck printer can never
// slow down billing and no browser is involved. It also makes the daily backup
// and keeps the cloud copy up to date.

// The agent's database is far away, so it asks less often.
const POLL_MS = process.argv.includes('--agent') ? 1000 : 200
// Online, two programs share this work: the server does the housekeeping, and
// "--agent" runs on a computer in the shop, next to the printers, and only prints.
const agent = process.argv.includes('--agent')
if (agent && existsSync('.env')) process.loadEnvFile('.env')
if (agent && !process.env.DATABASE_URL) {
  console.error('Set DATABASE_URL to the cloud database, in the file .env or in the environment.')
  process.exit(1)
}
const prints = agent || process.env.POS_ONLINE !== '1'
const house = !agent
const db = getDb()
const url = process.env.DATABASE_URL!
const cloud = process.env.CLOUD_DATABASE_URL
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))
let running = true

/** Repeat something until the program stops; problems are logged and never end the loop. */
async function every(ms: number, name: string, task: () => Promise<unknown>) {
  let said = ''
  while (running) {
    try {
      await task()
      said = ''
    } catch (e) {
      const m = e instanceof Error ? e.message : String(e)
      if (m !== said) logError(name, e)
      said = m
    }
    for (let left = ms; running && left > 0; left -= 500) await wait(Math.min(left, 500))
  }
}

// One lane per printer, so one that is offline does not hold up the others.
const lanes = new Map<number | null, Promise<void>>()
async function lane(id: number | null) {
  while (running) {
    let worked = false
    try {
      const printer = id === null ? null : await db.printer.findUnique({ where: { id } })
      if (id !== null && !printer) break
      worked = await printNext(db, printer)
    } catch (e) {
      logError('print', e)
      await wait(1000)
    }
    if (!worked) await wait(POLL_MS)
  }
  lanes.delete(id)
}
const openLanes = async () => {
  for (const id of [null, ...(await db.printer.findMany({ select: { id: true } })).map((p) => p.id)])
    if (running && !lanes.has(id)) lanes.set(id, lane(id))
}

let prepared = false
async function syncCloud() {
  if (!cloud) return
  if (!prepared) {
    migrate(cloud)
    await checkOutlet(url, cloud)
    await setSync(url, true, await isEmptyCloud(cloud))
    prepared = true
    console.log('[cloud] connected')
  }
  await pullFeedback(url, cloud)
  await pushChanges(url, cloud)
  await heartbeat(db, 'cloud_last_sync')
}
if (house && !cloud) await setSync(url, false)
if (house) await importImages(db).catch((e) => logError('pictures', e))

const loops = [
  ...(prints ? [every(2000, 'print', async () => {
    await heartbeat(db)
    await sweep(db)
    await openLanes()
  })] : []),
  ...(house ? [
    every(60 * 60 * 1000, 'backup', async () => backupNow(url, (await getSettings(db)).backup)),
    every(5 * 60 * 1000, 'day report', () => closeDays(db)),
    ...(cloud ? [every(15_000, 'cloud', syncCloud)] : []),
  ] : []),
]
console.log(prints ? '[print] service started' : '[service] started; printing is done by the print agent in the shop')

// Finish the ticket being printed before stopping.
async function stop() {
  if (!running) return
  running = false
  await Promise.race([Promise.all([...loops, ...lanes.values()]), wait(20000)])
  process.exit(0)
}
process.on('SIGINT', stop)
process.on('SIGTERM', stop)

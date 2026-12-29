import fs from 'node:fs'
import path from 'node:path'
import { dataDir, getDb } from '../lib/db'
import { heartbeat, sweep } from '../lib/print/jobs'
import { localDate } from '../lib/time'
import type { PrinterRole } from '../lib/types'
import { printNext } from './worker'

// The local print service: a small process, separate from the web app, that
// takes jobs from the queue in the database and talks to the printers. A stuck
// printer can therefore never slow down billing, and a browser is not involved.

const POLL_MS = 200
const KEEP_BACKUPS = 30
const db = getDb()
let running = true

// One lane per printer, so an offline kitchen printer does not hold up receipts.
async function lane(role: PrinterRole) {
  while (running) {
    let worked = false
    try {
      worked = await printNext(db, role)
    } catch (e) {
      console.error(`[print] ${role} lane:`, e)
      await new Promise((r) => setTimeout(r, 1000))
    }
    if (!worked) await new Promise((r) => setTimeout(r, POLL_MS))
  }
}

function tick() {
  try {
    heartbeat(db)
    sweep(db)
  } catch (e) {
    console.error('[print] housekeeping:', e)
  }
}

/** A consistent copy of the database once a day (and at every start). */
async function backup() {
  try {
    const dir = path.join(dataDir(), 'backups')
    fs.mkdirSync(dir, { recursive: true })
    const file = path.join(dir, `pos-${localDate(Date.now())}.db`)
    await db.backup(`${file}.tmp`)
    fs.renameSync(`${file}.tmp`, file)
    const old = fs.readdirSync(dir).filter((f) => /^pos-[\d-]+\.db$/.test(f)).sort().slice(0, -KEEP_BACKUPS)
    for (const f of old) fs.rmSync(path.join(dir, f))
  } catch (e) {
    console.error('[backup] failed:', e)
  }
}

tick()
const timers = [setInterval(tick, 2000), setInterval(backup, 60 * 60 * 1000)]
void backup()
const lanes = Promise.all([lane('kitchen'), lane('customer')])
console.log('[print] service started')

// Finish the ticket being printed before stopping.
async function stop() {
  if (!running) return
  running = false
  timers.forEach(clearInterval)
  await Promise.race([lanes, new Promise((r) => setTimeout(r, 20000))])
  process.exit(0)
}
process.on('SIGINT', stop)
process.on('SIGTERM', stop)

import type { DB } from '../lib/db'
import { encodeDoc } from '../lib/print/encode'
import { claimNext, markFailed, markPrinted, type JobRow } from '../lib/print/jobs'
import { docText } from '../lib/print/layout'
import { renderJob } from '../lib/print/render'
import { PrintError, sendToPrinter, targetKey } from '../lib/print/transport'
import { getSettings } from '../lib/settings'
import type { PrinterRole } from '../lib/types'

const busy = new Map<string, Promise<unknown>>()

/** Run tasks for the same physical printer one after another. */
async function inTurn<T>(key: string, task: () => Promise<T>): Promise<T> {
  const mine = (busy.get(key) ?? Promise.resolve()).catch(() => {}).then(task)
  busy.set(key, mine)
  try {
    return await mine
  } finally {
    if (busy.get(key) === mine) busy.delete(key)
  }
}

async function print(db: DB, job: JobRow) {
  const s = getSettings(db)
  const printer = s.printers[job.role]
  const doc = renderJob(db, job, s)
  const name = `${String(job.id).padStart(6, '0')}-${job.kind}`
  await sendToPrinter(printer, encodeDoc(doc, printer.columns), { name, text: docText(doc, printer.columns) })
}

/** Print the next due job for one printer. Returns false when there is nothing to do. */
export async function printNext(db: DB, role: PrinterRole): Promise<boolean> {
  return inTurn(targetKey(getSettings(db).printers[role]), async () => {
    const job = claimNext(db, role)
    if (!job) return false
    try {
      await print(db, job)
      markPrinted(db, job.id)
      console.log(`[print] #${job.id} ${job.kind} printed`)
    } catch (e) {
      // Anything unexpected happened before sending (e.g. building the ticket).
      const uncertain = e instanceof PrintError && e.uncertain
      const message = e instanceof Error ? e.message : String(e)
      markFailed(db, job, message, uncertain)
      console.error(`[print] #${job.id} ${job.kind} attempt ${job.attempts}: ${message}${uncertain ? ' (outcome unknown)' : ''}`)
    }
    return true
  })
}

import type { DB } from '../lib/server/db'
import { claimNext, markFailed, markPrinted } from '../lib/server/jobs'
import { docText, renderJob, toBytes } from '../lib/server/render'
import { targetKey } from '../lib/print/queue'
import { PrintError, sendToPrinter } from '../lib/print/transport'
import type { Printer } from '../lib/generated/prisma/client'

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

/** Print the next due job for one printer (null: jobs without one). Returns false when there is nothing to do. */
export async function printNext(db: DB, printer: Printer | null): Promise<boolean> {
  return inTurn(printer ? targetKey(printer) : 'none', async () => {
    const job = await claimNext(db, printer?.id ?? null)
    if (!job) return false
    try {
      if (!printer?.active) throw new PrintError(printer ? `${printer.name} is switched off in Settings` : 'No printer is set up for this. Add one in Settings.')
      const doc = await renderJob(db, job, printer)
      const name = `${String(job.id).padStart(6, '0')}-${job.kind}`
      const proof = await sendToPrinter(printer, toBytes(doc, printer.columns), { name, text: docText(doc, printer.columns) })
      await markPrinted(db, job.id, proof)
      console.log(`[print] #${job.id} ${job.kind} printed on ${printer.name}`)
    } catch (e) {
      // Anything unexpected happened before sending (e.g. building the ticket).
      const uncertain = e instanceof PrintError && e.uncertain
      const message = e instanceof Error ? e.message : String(e)
      await markFailed(db, job, message, uncertain)
      console.error(`[print] #${job.id} ${job.kind} attempt ${job.attempts}: ${message}${uncertain ? ' (outcome unknown)' : ''}`)
    }
    return true
  })
}

import type { DB } from '../db'
import { getOrder } from '../orders'
import { dayReport, lastClosing } from '../reports'
import type { Settings } from '../settings'
import { formatWhen } from '../time'
import type { JobRow } from './jobs'
import { closingDoc, kotDoc, receiptDoc, testDoc, type Doc } from './layout'

/** Build the ticket for a queued job from the stored bill and current printer settings. */
export function renderJob(db: DB, job: JobRow, s: Settings): Doc {
  const reprint = !!job.is_reprint
  switch (job.kind) {
    case 'kot':
      return kotDoc(getOrder(db, job.order_id!), s, { reprint })
    case 'cancel_kot':
      return kotDoc(getOrder(db, job.order_id!), s, { cancelled: true })
    case 'receipt':
      return receiptDoc(getOrder(db, job.order_id!), s, { reprint })
    case 'closing': {
      const { date } = JSON.parse(job.payload!) as { date: string }
      const closing = lastClosing(db, date)
      return closingDoc(closing?.report ?? dayReport(db, date), closing, s)
    }
    case 'test':
      return testDoc(job.role === 'kitchen' ? 'Kitchen' : 'Customer', s.printers[job.role].columns, formatWhen(job.created_at))
  }
}

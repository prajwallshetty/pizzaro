import type { DB } from '../db'
import { AppError } from '../errors'
import { getSettings } from '../settings'
import { formatWhen } from '../time'
import type { PrintJob, PrintKind, PrinterRole, PrintStatus, PrintStatusReport } from '../types'

/*
 * The print queue lives in the database next to the bills. The web app only
 * adds rows; the print service (a separate process) does the printing.
 *
 *   queued -> printing -> printed
 *      ^          |-----> queued     not delivered, nothing reached the printer: automatic retry
 *      |          |-----> failed     automatic retries used up
 *      |          '-----> uncertain  data was sent but the result is unknown
 *      '-- cashier presses Retry (failed / uncertain)
 *
 * "uncertain" is never retried automatically: the ticket may be hanging in the
 * kitchen already, and a second one means a second pizza.
 */

const MINUTE = 60_000
/** An old kitchen ticket must not appear by surprise after a long outage. */
const EXPIRY: Record<PrintKind, number> = {
  kot: 15 * MINUTE,
  cancel_kot: 15 * MINUTE,
  receipt: 10 * MINUTE,
  closing: 10 * MINUTE,
  test: 2 * MINUTE,
}
/** Wait after the 1st, 2nd... failed attempt. After the last one the job is "failed". */
export const RETRY_DELAYS = [2000, 4000, 8000, 15000, 25000]
/** Longer than any single print can take, so an older claim means a crash. */
export const STALE_CLAIM_MS = 60_000

export const roleOf = (kind: PrintKind, testRole: PrinterRole = 'kitchen'): PrinterRole =>
  kind === 'test' ? testRole : kind === 'kot' || kind === 'cancel_kot' ? 'kitchen' : 'customer'

type NewJob = {
  orderId?: number
  kind: PrintKind
  role?: PrinterRole
  dedupeKey?: string
  isReprint?: boolean
  payload?: unknown
}

/** Add a job. With a dedupeKey, only the first call ever creates one. */
export function enqueue(db: DB, j: NewJob, now = Date.now()): number | null {
  const r = db
    .prepare(
      `INSERT INTO print_jobs (order_id, kind, role, is_reprint, dedupe_key, payload, created_at, next_attempt_at, expires_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (dedupe_key) DO NOTHING`,
    )
    .run(
      j.orderId ?? null, j.kind, j.role ?? roleOf(j.kind), +!!j.isReprint, j.dedupeKey ?? null,
      j.payload === undefined ? null : JSON.stringify(j.payload), now, now, now + EXPIRY[j.kind],
    )
  return r.changes ? Number(r.lastInsertRowid) : null
}

export type JobRow = {
  id: number
  order_id: number | null
  kind: PrintKind
  role: PrinterRole
  is_reprint: number
  payload: string | null
  attempts: number
  created_at: number
}

/** Take the next due job. The status change is atomic, so a job is only ever taken once. */
export function claimNext(db: DB, role: PrinterRole, now = Date.now()): JobRow | undefined {
  return db
    .prepare(
      `UPDATE print_jobs SET status = 'printing', attempts = attempts + 1, claimed_at = @now
       WHERE id = (SELECT id FROM print_jobs WHERE role = @role AND status = 'queued'
                   AND next_attempt_at <= @now ORDER BY id LIMIT 1) AND status = 'queued'
       RETURNING *`,
    )
    .get({ role, now }) as JobRow | undefined
}

export function markPrinted(db: DB, jobId: number, now = Date.now()) {
  db.prepare(`UPDATE print_jobs SET status = 'printed', error = NULL, printed_at = ? WHERE id = ?`).run(now, jobId)
}

export function markFailed(db: DB, job: JobRow, error: string, uncertain: boolean, now = Date.now()) {
  const delay = RETRY_DELAYS[job.attempts - 1]
  const cancelled = job.order_id !== null && job.kind !== 'cancel_kot' &&
    !!db.prepare(`SELECT 1 FROM orders WHERE id = ? AND status = 'cancelled'`).get(job.order_id)
  const status: PrintStatus = uncertain ? 'uncertain' : cancelled ? 'cancelled' : delay ? 'queued' : 'failed'
  db.prepare(
    `UPDATE print_jobs SET status = ?, error = ?, next_attempt_at = ?, acknowledged = 0 WHERE id = ?`,
  ).run(status, error, now + (delay ?? 0), job.id)
}

/** Deal with jobs left behind by a crash or a long outage. */
export function sweep(db: DB, now = Date.now()) {
  db.prepare(
    `UPDATE print_jobs SET status = 'uncertain', acknowledged = 0,
       error = 'The print service stopped while this was printing. Check whether it came out.'
     WHERE status = 'printing' AND claimed_at < ?`,
  ).run(now - STALE_CLAIM_MS)
  db.prepare(
    `UPDATE print_jobs SET status = 'failed', acknowledged = 0,
       error = COALESCE(error, 'Not printed in time') || ' (too old to print automatically)'
     WHERE status = 'queued' AND expires_at < ?`,
  ).run(now)
}

/** Put a failed or uncertain job back in the queue. A second click changes nothing. */
export function retryJob(db: DB, jobId: number, now = Date.now()): boolean {
  return (
    db
      .prepare(
        // A ticket that may already be in the kitchen is marked as a reprint.
        `UPDATE print_jobs SET is_reprint = CASE WHEN status = 'uncertain' THEN 1 ELSE is_reprint END,
           status = 'queued', attempts = 0, next_attempt_at = ?, expires_at = ?, acknowledged = 0
         WHERE id = ? AND status IN ('failed','uncertain')`,
      )
      .run(now, now + 15 * MINUTE, jobId).changes > 0
  )
}

/** The cashier dealt with it another way (told the kitchen, or found the ticket). */
export function acknowledgeJob(db: DB, jobId: number, didPrint: boolean) {
  if (didPrint)
    db.prepare(`UPDATE print_jobs SET status = 'printed', acknowledged = 1 WHERE id = ? AND status = 'uncertain'`).run(jobId)
  else db.prepare(`UPDATE print_jobs SET acknowledged = 1 WHERE id = ? AND status IN ('failed','uncertain')`).run(jobId)
}

/** Manual print of a bill or KOT. Pressing it repeatedly yields one copy, not many. */
export function requestPrint(db: DB, orderId: number, kind: 'kot' | 'receipt', now = Date.now()): 'queued' | 'already_queued' {
  return db
    .transaction(() => {
      const order = db.prepare('SELECT status FROM orders WHERE id = ?').get(orderId) as { status: string } | undefined
      if (!order) throw new AppError(404, 'NOT_FOUND', 'Bill not found.')
      if (order.status === 'cancelled' && kind === 'kot')
        throw new AppError(409, 'CANCELLED', 'This bill is cancelled, so its KOT cannot be printed.')
      if (getSettings(db).printers[roleOf(kind)].type === 'none')
        throw new AppError(409, 'NO_PRINTER', `Set up the ${roleOf(kind)} printer in Settings first.`)

      const jobs = db
        .prepare(`SELECT id, status FROM print_jobs WHERE order_id = ? AND kind = ? ORDER BY id DESC`)
        .all(orderId, kind) as { id: number; status: PrintStatus }[]
      const waiting = jobs.find((j) => j.status === 'queued' || j.status === 'printing')
      if (waiting) {
        // Between automatic retries: try again now.
        db.prepare(`UPDATE print_jobs SET next_attempt_at = ? WHERE id = ? AND status = 'queued'`).run(now, waiting.id)
        return 'already_queued' as const
      }
      if (jobs[0]?.status === 'failed' || jobs[0]?.status === 'uncertain') retryJob(db, jobs[0].id, now)
      else enqueue(db, { orderId, kind, isReprint: jobs.some((j) => j.status === 'printed') }, now)
      return 'queued' as const
    })
    .immediate()
}

type ListRow = Record<string, never>
const toJob = (r: ListRow): PrintJob => ({
  id: r.id,
  orderId: r.order_id,
  orderNo: r.order_no,
  kind: r.kind,
  role: r.role,
  status: r.status,
  isReprint: !!r.is_reprint,
  attempts: r.attempts,
  error: r.error,
  createdAt: r.created_at,
  when: formatWhen(r.created_at),
  printedAt: r.printed_at,
  acknowledged: !!r.acknowledged,
})
const LIST = 'SELECT j.*, o.order_no FROM print_jobs j LEFT JOIN orders o ON o.id = j.order_id'

export const jobsForOrder = (db: DB, orderId: number): PrintJob[] =>
  (db.prepare(`${LIST} WHERE j.order_id = ? ORDER BY j.id`).all(orderId) as ListRow[]).map(toJob)

export const heartbeat = (db: DB, now = Date.now()) =>
  db
    .prepare(`INSERT INTO kv VALUES ('print_heartbeat', ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value`)
    .run(String(now))

/** Everything the till needs to warn the cashier, plus the jobs it is following. */
export function printStatus(db: DB, follow: number | null, now = Date.now()): PrintStatusReport {
  const beat = db.prepare(`SELECT value FROM kv WHERE key = 'print_heartbeat'`).get() as { value: string } | undefined
  return {
    serviceUp: !!beat && now - Number(beat.value) < 10_000,
    kitchenConfigured: getSettings(db).printers.kitchen.type !== 'none',
    // Failed, unknown, or struggling (at least one failed attempt so far).
    attention: (
      db
        .prepare(
          `${LIST} WHERE (j.status IN ('failed','uncertain') AND j.acknowledged = 0)
             OR (j.status IN ('queued','printing') AND j.error IS NOT NULL)
             OR (j.status = 'queued' AND j.created_at < ? AND j.attempts = 0 AND j.next_attempt_at < ?)
           ORDER BY j.role = 'customer', j.id DESC LIMIT 20`,
        )
        .all(now - 8000, now - 8000) as ListRow[]
    ).map(toJob),
    jobs: follow ? jobsForOrder(db, follow) : [],
  }
}

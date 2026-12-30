import { AppError } from '../errors'
import { formatWhen } from '../time'
import type { Proof } from '../print/queue'
import { PRINT_LABEL, type JobDTO, type KotLine, type PrintKind } from '../types'
import type { Prisma } from './db'
import { inTx, type DB, type Tx } from './db'
import { notify, settle } from './notify'

/*
 * The print queue lives in the database next to the bills. The web app only
 * adds rows; the print service (a separate process) does the printing.
 *
 *   queued -> printing -> printed
 *      ^          |-----> queued     nothing reached the printer: automatic retry
 *      |          |-----> failed     automatic retries used up
 *      |          '-----> uncertain  data was sent but the result is unknown
 *      '-- someone presses Print again (failed / uncertain)
 *
 * "uncertain" is never retried automatically: the ticket may be hanging in the
 * kitchen already, and a second one means the food is made twice.
 */

const MINUTE = 60_000
/** An old kitchen ticket must not appear by surprise after a long outage. */
const EXPIRY: Record<PrintKind, number> = { kot: 15 * MINUTE, receipt: 10 * MINUTE, refund: 10 * MINUTE, cancel: 10 * MINUTE, shift: 10 * MINUTE, day: 12 * 60 * MINUTE, test: 2 * MINUTE, payment: 10 * MINUTE }
/** Wait after the 1st, 2nd... failed attempt. After the last one the job is "failed". */
export const RETRY_DELAYS = [2000, 4000, 8000, 15000, 25000]
/** Longer than any single print can take, so an older claim means a crash. */
export const STALE_CLAIM_MS = 60_000

type NewJob = {
  kind: PrintKind
  printerId: number | null
  orderId?: number
  kotId?: number
  dedupeKey?: string
  isReprint?: boolean
  payload?: Prisma.InputJsonValue
}

/** Add a job. With a dedupeKey, only the first call ever creates one. */
export async function enqueue(tx: Tx, j: NewJob): Promise<void> {
  const now = Date.now()
  await tx.printJob.createMany({
    data: [{ ...j, dueAt: new Date(now), expiresAt: new Date(now + EXPIRY[j.kind]) }],
    skipDuplicates: true,
  })
}

export const receiptPrinter = (db: Tx) =>
  db.printer.findFirst({ where: { use: 'receipt', active: true }, orderBy: [{ isDefault: 'desc' }, { id: 'asc' }] })

export type KotPayload = { lines: KotLine[] }

/** One print job per kitchen printer, or per item where the printer is set to item-wise tickets. */
export async function enqueueKot(tx: Tx, kot: { id: number; orderId: number }, lines: KotLine[], isReprint = false) {
  const printers = new Map((await tx.printer.findMany({ where: { use: 'kitchen' } })).map((p) => [p.id, p]))
  const byPrinter = Map.groupBy(lines, (l) => l.printerId)
  for (const [printerId, own] of byPrinter) {
    const tickets = printerId !== null && printers.get(printerId)?.itemWise ? own.map((l) => [l]) : [own]
    for (const [i, t] of tickets.entries())
      await enqueue(tx, {
        kind: 'kot', printerId, orderId: kot.orderId, kotId: kot.id, isReprint,
        dedupeKey: isReprint ? undefined : `kot:${kot.id}:${printerId}:${i}`,
        payload: { lines: t },
      })
  }
}

export type ClaimedJob = Prisma.PrintJobModel
const dbNow = async (db: DB) => (await db.$queryRaw<[{ now: Date }]>`SELECT now() AS now`)[0].now

/**
 * Take the next due job for a printer (null: jobs that have no printer). The
 * change is atomic, so a job is only ever taken once. Tickets of one order stay
 * in order: a change is not printed before the ticket it changes.
 */
export async function claimNext(db: DB, printerId: number | null, at?: Date, deviceId: number | null = null): Promise<ClaimedJob | null> {
  // The database's clock by default: the computer that prints may not agree with the server's.
  const now = at ?? (await dbNow(db))
  const rows = await db.$queryRaw<ClaimedJob[]>`
    UPDATE "PrintJob" SET status = 'printing', attempts = attempts + 1, "claimedAt" = ${now}, "deviceId" = ${deviceId}, proof = ''
    WHERE id = (
      SELECT j.id FROM "PrintJob" j
      WHERE j.status = 'queued' AND j."dueAt" <= ${now} AND j."restaurantId" = COALESCE((SELECT value #>> '{}' FROM "Setting" WHERE id = 'outlet'), '') AND j."printerId" IS NOT DISTINCT FROM ${printerId}::int
        AND NOT EXISTS (SELECT 1 FROM "PrintJob" e WHERE e."orderId" = j."orderId" AND e.kind = j.kind
          AND e."printerId" IS NOT DISTINCT FROM j."printerId" AND e.id < j.id AND e.status IN ('queued', 'printing'))
      ORDER BY j.id LIMIT 1 FOR UPDATE SKIP LOCKED)
    RETURNING *`
  return rows[0] ?? null
}

export async function markPrinted(db: DB, id: number, proof: Proof = 'sent') {
  await db.printJob.update({ where: { id }, data: { status: 'printed', error: null, printedAt: new Date(), proof } })
  await settle(db, [`job:${id}`])
}

export async function markFailed(db: DB, job: ClaimedJob, error: string, uncertain: boolean) {
  const delay = RETRY_DELAYS[job.attempts - 1]
  await db.printJob.update({
    where: { id: job.id },
    data: {
      error, acknowledged: false,
      status: uncertain ? 'uncertain' : delay ? 'queued' : 'failed',
      dueAt: new Date(Date.now() + (delay ?? 0)),
    },
  })
  if (uncertain || !delay) await reportJobs(db)
}

/** Tell people about tickets that did not come out. Each one is reported once, however often this runs. */
export async function reportJobs(db: Tx) {
  const stuck = await db.printJob.findMany({ where: { status: { in: ['failed', 'uncertain'] }, acknowledged: false, createdAt: { gt: new Date(Date.now() - 2 * 86_400_000) } }, include, orderBy: { id: 'asc' }, take: 100 })
  for (const j of stuck)
    await notify(db, {
      category: 'print_failed', important: true, key: `job:${j.id}`, jobId: j.id, href: j.orderId ? `/orders?open=${j.orderId}` : '/printers',
      title: `${j.order ? `Order ${j.order.orderNo}: ` : ''}${PRINT_LABEL[j.kind]} ${j.status === 'uncertain' ? 'may not have printed' : 'did not print'}`,
      body: [j.printer?.name, j.error, j.status === 'uncertain' && 'Check the printer before printing again.'].filter(Boolean).join('. '),
    })
  const open = await db.notification.findMany({ where: { key: { startsWith: 'job:' } }, select: { key: true, jobId: true } })
  const still = new Set((await db.printJob.findMany({ where: { id: { in: open.map((n) => n.jobId!) }, status: { in: ['failed', 'uncertain'] }, acknowledged: false }, select: { id: true } })).map((j) => j.id))
  await settle(db, open.filter((n) => !still.has(n.jobId!)).map((n) => n.key!))
}

/** Deal with jobs left behind by a crash or a long outage. */
export async function sweep(db: DB, at?: number) {
  const now = at ?? (await dbNow(db)).getTime()
  await db.printJob.updateMany({
    where: { status: 'printing', claimedAt: { lt: new Date(now - STALE_CLAIM_MS) } },
    data: { status: 'uncertain', acknowledged: false, error: 'The print service stopped while this was printing' },
  })
  await db.printJob.updateMany({
    where: { status: 'queued', expiresAt: { lt: new Date(now) } },
    data: { status: 'failed', acknowledged: false, error: 'Too old to print automatically' },
  })
}

/** Put a failed or uncertain job back in the queue. A second click changes nothing. */
export async function retryJob(db: Tx, id: number): Promise<boolean> {
  const n = await db.$executeRaw`
    UPDATE "PrintJob" SET "isReprint" = "isReprint" OR status = 'uncertain', status = 'queued', attempts = 0,
      "dueAt" = now(), "expiresAt" = now() + interval '15 minutes', acknowledged = false
    WHERE id = ${id} AND status IN ('failed', 'uncertain')`
  if (n) await settle(db, [`job:${id}`])
  return n > 0
}

/** Someone dealt with it another way (told the kitchen, or found the ticket). */
export async function acknowledgeJob(db: Tx, id: number, didPrint: boolean) {
  await db.printJob.updateMany({
    where: { id, status: didPrint ? 'uncertain' : { in: ['failed', 'uncertain'] } },
    data: { acknowledged: true, ...(didPrint && { status: 'printed' as const, proof: 'seen' }) },
  })
  await settle(db, [`job:${id}`])
}

/** Manual print. Pressing it repeatedly yields one copy, not many. */
export async function requestPrint(db: DB, orderId: number, what: { kind: 'receipt' | 'cancel' } | { kind: 'kot'; kotId?: number } | { kind: 'refund'; refundId: number } | { kind: 'payment'; ref: string }) {
  return inTx(db, async (tx) => {
    // Two quick clicks take turns here.
    const [order] = await tx.$queryRaw<{ status: string }[]>`SELECT status FROM "Order" WHERE id = ${orderId} FOR UPDATE`
    if (!order) throw new AppError(404, 'NOT_FOUND', 'Bill not found.')
    if (what.kind === 'kot') {
      const kots = await tx.kot.findMany({ where: { orderId, id: what.kotId }, include: { jobs: true }, orderBy: { id: 'asc' } })
      if (!kots.length) throw new AppError(409, 'NO_KOT', 'Nothing has been sent to the kitchen for this order.')
      if (order.status === 'cancelled') throw new AppError(409, 'CANCELLED', 'This order is cancelled, so its KOT cannot be printed.')
      let queued = 0
      for (const k of kots) {
        if (k.jobs.some((j) => j.status === 'queued' || j.status === 'printing')) {
          await tx.printJob.updateMany({ where: { kotId: k.id, status: 'queued' }, data: { dueAt: new Date() } })
          continue
        }
        queued++
        const stuck = k.jobs.filter((j) => j.status === 'failed' || j.status === 'uncertain')
        if (stuck.length) for (const j of stuck) await retryJob(tx, j.id)
        else await enqueueKot(tx, k, k.lines as KotLine[], true)
      }
      return queued ? 'queued' : 'already_queued'
    }
    if (what.kind === 'cancel' && order.status !== 'cancelled') throw new AppError(409, 'NOT_CANCELLED', 'This order is not cancelled.')
    const printer = await receiptPrinter(tx)
    if (!printer) throw new AppError(409, 'NO_PRINTER', 'Set up a customer bill printer in Settings first.')
    const payload = what.kind === 'refund' ? { refundId: what.refundId } : what.kind === 'payment' ? { ref: what.ref } : undefined
    const jobs = (await tx.printJob.findMany({ where: { orderId, kind: what.kind }, orderBy: { id: 'desc' } })).filter(
      (j) => (what.kind === 'refund' ? (j.payload as { refundId?: number })?.refundId === what.refundId : what.kind === 'payment' ? (j.payload as { ref?: string })?.ref === what.ref : true),
    )
    if (jobs.some((j) => j.status === 'queued' || j.status === 'printing')) return 'already_queued'
    if (jobs[0]?.status === 'failed' || jobs[0]?.status === 'uncertain') await retryJob(tx, jobs[0].id)
    else await enqueue(tx, { kind: what.kind, printerId: printer.id, orderId, isReprint: jobs.some((j) => j.status === 'printed'), payload })
    return 'queued'
  })
}

const include = { order: { select: { orderNo: true } }, printer: { select: { name: true } } }
type Loaded = Prisma.PrintJobGetPayload<{ include: typeof include }>
const toDTO = (j: Loaded): JobDTO => ({
  id: j.id, orderId: j.orderId, orderNo: j.order?.orderNo ?? null, printer: j.printer?.name ?? null, kind: j.kind,
  status: j.status, proof: j.proof, isReprint: j.isReprint, attempts: j.attempts, error: j.error, when: formatWhen(j.createdAt),
})
export const jobsForOrder = async (db: Tx, orderId: number) =>
  (await db.printJob.findMany({ where: { orderId }, include, orderBy: { id: 'asc' } })).map(toDTO)

export const heartbeat = (db: DB, key = 'print_heartbeat') =>
  db.$executeRaw`INSERT INTO "Setting" VALUES (${key}, to_jsonb((extract(epoch FROM now()) * 1000)::bigint)) ON CONFLICT (id) DO UPDATE SET value = excluded.value`

export type PrintReport = { serviceUp: boolean; kitchenReady: boolean; attention: JobDTO[]; jobs: JobDTO[] }

/** Everything the till needs to warn about printing, plus the jobs of one order. */
export async function printStatus(db: DB, orderId: number | null): Promise<PrintReport> {
  const late = new Date(Date.now() - 8000)
  const [now, beat, kitchen, attention, jobs] = await Promise.all([
    dbNow(db),
    db.setting.findUnique({ where: { id: 'print_heartbeat' } }),
    db.printer.count({ where: { use: 'kitchen', active: true } }),
    db.printJob.findMany({
      where: {
        OR: [
          { status: { in: ['failed', 'uncertain'] }, acknowledged: false },
          { status: { in: ['queued', 'printing'] }, error: { not: null } },
          { status: 'queued', attempts: 0, dueAt: { lt: late } },
        ],
      },
      include, orderBy: { id: 'desc' }, take: 20,
    }),
    orderId ? jobsForOrder(db, orderId) : [],
  ])
  return { serviceUp: !!beat && now.getTime() - Number(beat.value) < 10_000, kitchenReady: kitchen > 0, attention: attention.map(toDTO), jobs }
}

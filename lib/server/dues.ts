import { z } from 'zod'
import { AppError } from '../errors'
import { rupees } from '../pricing'
import { businessDate, formatWhen } from '../time'
import { payLabel, payStatus, TYPE_LABEL } from '../types'
import { ON_ACCOUNT } from './books'
import { getSettings, inTx, type Actor, type DB, type Tx } from './db'
import { enqueue, receiptPrinter } from './jobs'
import { savePayment } from './money'
import { getOrder } from './orders'
import { settle } from './notify'

/*
 * Bills that are paid later. The bill is made and printed at once, with what is still
 * open on Order.due. Money that comes in afterwards is a payment of its own, tied to the
 * bill, so the bill itself never changes. A customer is never needed for any of it.
 */

const id = z.number().int().positive()
export const collectSchema = z.object({
  /** Made once per form. The same one again never takes the money twice. */
  clientRef: z.string().regex(/^[0-9a-f]{32}$/),
  orderId: id,
  payments: z.array(z.object({ method: z.string().regex(/^[a-z0-9_]{1,20}$/), amount: z.number().int().min(1, 'Enter an amount').max(1_00_00_000_00), ref: z.string().trim().max(60).default('') })).min(1, 'Enter an amount').max(10),
  note: z.string().trim().max(140).default(''),
})

/** Take money for an open bill, all of it or a part, in one or several ways. */
export async function collect(db: DB, input: unknown, who: Actor, now = Date.now()) {
  const x = collectSchema.parse(input)
  const duplicate = await inTx(db, async (tx) => {
    const [bill] = await tx.$queryRaw<{ id: number; invoiceNo: string | null; status: string; due: number; customerId: number | null }[]>`SELECT id, "invoiceNo", status::text, due, "customerId" FROM "Order" WHERE id = ${x.orderId} FOR UPDATE`
    if (!bill) throw new AppError(404, 'NOT_FOUND', 'Bill not found.')
    // Behind the lock, so a second press finds what the first one saved.
    if (await tx.partyPayment.findUnique({ where: { clientRef: x.clientRef } })) return true
    if (bill.status !== 'confirmed') throw new AppError(409, 'NOT_BILLED', 'Only finished bills can be paid here.')
    const total = x.payments.reduce((a, p) => a + p.amount, 0)
    if (total > bill.due) throw new AppError(409, 'TOO_MUCH', bill.due ? `Only ${rupees(bill.due)} of this bill is still open.` : 'This bill is already paid in full.')
    const s = await getSettings(tx)
    const off = x.payments.find((p) => !s.payments.some((m) => m.id === p.method && m.active) || p.method === ON_ACCOUNT)
    if (off) throw new AppError(400, 'PAYMENTS', `${payLabel(s.payments, off.method)} is not accepted as a payment method. See Settings.`)
    let due = bill.due
    for (const [n, p] of x.payments.entries()) {
      // Cash goes into the drawer, so closing the register expects it.
      await savePayment(tx, { clientRef: n ? `${x.clientRef}-${n}` : x.clientRef, kind: 'customer', date: null, amount: p.amount, method: p.method, fromDrawer: p.method === 'cash', customerId: bill.customerId, bill: { ...bill, due }, note: [p.ref && `Ref. ${p.ref}`, x.note].filter(Boolean).join(', ') }, who, now)
      due -= p.amount
    }
    const printer = s.receipt.autoPrint ? await receiptPrinter(tx) : null
    if (printer) await enqueue(tx, { kind: 'payment', printerId: printer.id, orderId: bill.id, payload: { ref: x.clientRef }, dedupeKey: `payment:${x.clientRef}` })
    return false
  })
  if (!(await db.order.count({ where: { due: { gt: 0 }, invoiceDate: { lt: businessDate(now, (await getSettings(db)).numbering.dayStartHour) } } }))) await settle(db, (await db.notification.findMany({ where: { key: { startsWith: 'due:' } }, select: { key: true } })).map((n) => n.key!))
  return { order: await getOrder(db, x.orderId), duplicate }
}

/** Bills that were open at the end of a day and how much of each, worked out from the payments themselves, so an old day never changes when a bill is paid later. */
export const openAt = (db: Tx, date: string) =>
  db.$queryRaw<{ id: number; day: string; total: number; due: number }[]>`
    SELECT * FROM (
      SELECT o.id, o."invoiceDate" AS day, o.total::float8 AS total, (p.amount
        - COALESCE((SELECT sum(r."offDue") FROM "Refund" r WHERE r."orderId" = o.id AND r."businessDate" <= ${date}), 0)
        - COALESCE((SELECT sum(d.amount) FROM "DuePaid" d JOIN "PartyPayment" y ON y.id = d."paymentId" WHERE d."orderId" = o.id AND y."voidedAt" IS NULL AND y."businessDate" <= ${date}), 0))::float8 AS due
      FROM "Order" o JOIN (SELECT "orderId", sum(amount) AS amount FROM "Payment" WHERE method = ${ON_ACCOUNT} GROUP BY 1) p ON p."orderId" = o.id
      WHERE o.status = 'confirmed' AND o."invoiceDate" <= ${date}) x WHERE due > 0 ORDER BY id`
export async function outstandingAt(db: Tx, date: string) {
  const rows = await openAt(db, date)
  const today = rows.filter((r) => r.day === date)
  const got = await db.partyPayment.groupBy({ by: ['method'], where: { kind: 'customer', voidedAt: null, businessDate: date }, _sum: { amount: true } })
  const add = (list: typeof rows) => ({ count: list.length, amount: list.reduce((a, r) => a + r.due, 0) })
  return { all: add(rows), today: add(today), collected: got.map((g) => ({ method: g.method, amount: g._sum.amount ?? 0 })) }
}
export type Outstanding = Awaited<ReturnType<typeof outstandingAt>>

export const pendingSchema = z.object({ show: z.enum(['open', 'partial', 'today', 'done']), q: z.string().trim().max(40).default(''), from: z.string().regex(/^\d{4}-\d\d-\d\d$/), to: z.string().regex(/^\d{4}-\d\d-\d\d$/) })

/** The Pending collections page. */
export async function pending(db: DB, input: unknown, now = Date.now()) {
  const f = pendingSchema.parse(input)
  const s = await getSettings(db)
  const today = businessDate(now, s.numbering.dayStartHour)
  const like = { contains: f.q.replace(/[\\%_]/g, '\\$&'), mode: 'insensitive' as const }
  const open = await db.order.findMany({ where: { status: 'confirmed', due: { gt: 0 } }, select: { id: true, total: true, refunded: true, due: true, status: true, invoiceDate: true, customerId: true, customerName: true, mobile: true } })
  const partial = open.filter((o) => payStatus(o) === 'partial')
  const laterIn = { some: { method: ON_ACCOUNT } }
  const rows = await db.order.findMany({
    where: {
      status: 'confirmed', ...(f.q && { OR: [{ invoiceNo: like }, { orderNo: like }, { customerName: like }, { mobile: like }, { tableName: like }] }),
      ...(f.show === 'done' ? { due: 0, payments: laterIn, invoiceDate: { gte: f.from, lte: f.to } } : f.show === 'partial' ? { id: { in: partial.map((o) => o.id) } } : { due: { gt: 0 }, ...(f.show === 'today' && { invoiceDate: today }) }),
    },
    orderBy: { id: f.show === 'done' ? 'desc' : 'asc' }, take: 300,
  })
  const span = { kind: 'customer', voidedAt: null, businessDate: { gte: f.from, lte: f.to } }
  const got = await db.partyPayment.findMany({ where: span, include: { customer: { select: { name: true } }, shift: { select: { closedAt: true } }, bills: { include: { order: { select: { id: true, invoiceNo: true, refunded: true } } } } }, orderBy: { id: 'desc' }, take: 300 })
  const by = async (k: 'userName' | 'method') => (await db.partyPayment.groupBy({ by: [k], where: span, _sum: { amount: true }, _count: true })).map((g) => ({ name: g[k] as string, amount: g._sum.amount ?? 0, count: g._count })).sort((a, b) => b.amount - a.amount)
  const people = [...Map.groupBy(open, (o) => o.customerId ?? 0)].map(([customerId, os]) => ({
    customerId, name: customerId ? os[0].customerName : 'No customer named', mobile: customerId ? os[0].mobile : '', bills: os.length, due: os.reduce((a, o) => a + o.due, 0), oldest: os.map((o) => o.invoiceDate!).sort()[0],
  })).sort((a, b) => b.due - a.due)
  const sum = (list: typeof open) => ({ count: list.length, amount: list.reduce((a, o) => a + o.due, 0) })
  return {
    today,
    totals: { all: sum(open), today: sum(open.filter((o) => o.invoiceDate === today)), partial: sum(partial), done: await db.order.count({ where: { status: 'confirmed', due: 0, payments: laterIn, invoiceDate: { gte: f.from, lte: f.to } } }) },
    rows: rows.map((o) => ({
      id: o.id, invoiceNo: o.invoiceNo!, orderNo: o.orderNo, customer: o.customerName, mobile: o.mobile, table: o.tableName, type: TYPE_LABEL[o.type], date: o.invoiceDate!, when: formatWhen(o.confirmedAt!),
      total: o.total, refunded: o.refunded, due: o.due, paid: o.total - o.refunded - o.due, pay: payStatus(o)!, status: o.status,
    })),
    people, cashiers: await by('userName'), methods: await by('method'),
    received: got.map((p) => ({ id: p.id, ref: p.clientRef.slice(0, 32), when: formatWhen(p.at), amount: p.amount, method: p.method, user: p.userName, note: p.note, customer: p.customer?.name ?? '', bills: p.bills.map((b) => ({ id: b.order.id, invoiceNo: b.order.invoiceNo })), canVoid: !p.shift?.closedAt && !p.bills.some((b) => b.order.refunded) })),
  }
}
export type PendingRow = Awaited<ReturnType<typeof pending>>['rows'][number]

/** Everything that was paid for one bill, when it was made and afterwards, and payments that were taken back. */
export async function payHistory(db: DB, orderId: number) {
  const o = await db.order.findUnique({ where: { id: orderId }, include: { payments: { where: { method: { not: ON_ACCOUNT } }, orderBy: { id: 'asc' } }, refunds: { orderBy: { id: 'asc' } }, duePaid: { include: { payment: true }, orderBy: { id: 'asc' } } } })
  if (!o?.invoiceNo) throw new AppError(404, 'NOT_FOUND', 'Bill not found.')
  return {
    invoiceNo: o.invoiceNo, total: o.total, refunded: o.refunded, due: o.due, paid: o.total - o.refunded - o.due, pay: payStatus(o),
    rows: [
      ...o.payments.map((p) => ({ key: `b${p.id}`, at: p.at, kind: 'With the bill', method: p.method, amount: p.amount, user: o.userName, note: p.ref, ref: null as string | null, removed: false })),
      ...o.duePaid.map(({ amount, payment: p }) => ({ key: `c${p.id}`, at: p.at, kind: 'Collected', method: p.method, amount, user: p.userName, note: p.note, ref: p.clientRef.slice(0, 32) as string | null, removed: !!p.voidedAt })),
      ...o.refunds.filter((r) => r.amount > r.offDue).map((r) => ({ key: `r${r.id}`, at: r.at, kind: 'Refunded', method: r.method, amount: r.offDue - r.amount, user: r.userName, note: r.reason, ref: null as string | null, removed: false })),
    ].sort((a, b) => a.at.getTime() - b.at.getTime()).map(({ at, ...r }) => ({ ...r, when: formatWhen(at) })),
  }
}

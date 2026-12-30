import { TYPE_LABEL, ORDER_TYPES } from '../types'
import { addDays, businessDate } from '../time'
import { audit, getSettings, inTx, type DB, type Prisma, type Tx } from './db'
import { enqueue, receiptPrinter } from './jobs'
import { paymentTotals } from './reports'
import { outstandingAt, type Outstanding } from './dues'
import { refundsBy, shiftSummary, type ShiftSummary } from './register'

type Line = { name: string; count: number; amount: number }
export type DayReportData = {
  bills: number
  gross: number
  discount: number
  taxable: number
  cgst: number
  sgst: number
  roundOff: number
  sales: number
  refunded: number
  net: number
  average: number
  free: number
  cancelled: { count: number; amount: number }
  payments: { method: string; amount: number; refunded: number }[]
  types: Line[]
  categories: Line[]
  cashiers: Line[]
  top: Line[]
  expenses: { category: string; amount: number }[]
  /** Dues received, suppliers and staff paid, money matched with the bank. Missing in older reports. */
  parties?: { label: string; amount: number }[]
  /** Bills still to be paid when the day ended, and what came in for earlier ones. Missing in older reports. */
  outstanding?: Outstanding
  shifts: { opened: string; closed: string | null; by: string; expected: number; counted: number | null }[]
}

const PARTY_LABEL: Record<string, string> = { customer: 'Dues received', supplier: 'Suppliers paid', salary: 'Salaries paid', advance: 'Advances to staff' }

/** Everything that happened on one business day, over all shifts. */
export async function dayReport(db: Tx, date: string): Promise<DayReportData> {
  const billed = { status: 'confirmed' as const, invoiceDate: date }
  const a = (await db.order.aggregate({ where: billed, _count: true, _sum: { subtotal: true, discount: true, taxable: true, cgst: true, sgst: true, roundOff: true, total: true } }))
  const sum = a._sum
  const refunds = await refundsBy(db, { businessDate: date })
  const cancelled = await db.order.aggregate({ where: { status: 'cancelled', mergedIntoId: null, businessDate: date }, _count: true, _sum: { total: true } })
  const paid = await paymentTotals(db, { from: date, to: date })
  const types = await db.order.groupBy({ by: ['type'], where: billed, _count: true, _sum: { total: true } })
  const cashiers = await db.order.groupBy({ by: ['userName'], where: billed, _count: true, _sum: { total: true } })
  const items = { order: billed }
  const categories = await db.orderItem.groupBy({ by: ['categoryName'], where: items, _sum: { qty: true, netTotal: true } })
  const products = await db.orderItem.groupBy({ by: ['name'], where: items, _sum: { qty: true, netTotal: true }, orderBy: [{ _sum: { qty: 'desc' } }, { name: 'asc' }], take: 10 })
  const given = await db.orderItem.findMany({ where: { ...items, freeValue: { gt: 0 } }, select: { freeValue: true, qty: true } })
  const expenses = await db.expense.groupBy({ by: ['category'], where: { businessDate: date, voidedAt: null }, _sum: { amount: true }, orderBy: { category: 'asc' } })
  const parties = await db.partyPayment.groupBy({ by: ['kind'], where: { businessDate: date, voidedAt: null, kind: { not: 'settlement' } }, _sum: { amount: true }, orderBy: { kind: 'asc' } })
  const shifts = await db.shift.findMany({ where: { businessDate: date }, orderBy: { id: 'asc' } })
  const clock = (d: Date) => new Intl.DateTimeFormat('en-GB', { timeZone: process.env.POS_TIMEZONE || 'Asia/Kolkata', hour: '2-digit', minute: '2-digit' }).format(d)
  const big = (rows: Line[]) => rows.sort((x, y) => y.amount - x.amount)
  const sales = sum.total ?? 0
  const refunded = refunds.reduce((n, r) => n + r.amount, 0)
  return {
    bills: a._count, gross: sum.subtotal ?? 0, discount: sum.discount ?? 0, taxable: sum.taxable ?? 0, cgst: sum.cgst ?? 0, sgst: sum.sgst ?? 0, roundOff: sum.roundOff ?? 0,
    sales, refunded, net: sales - refunded, average: a._count ? Math.round(sales / a._count) : 0,
    free: given.reduce((n, i) => n + i.freeValue * i.qty, 0),
    cancelled: { count: cancelled._count, amount: cancelled._sum.total ?? 0 },
    payments: paid.map((p) => ({ method: p.method, amount: p.amount, refunded: refunds.find((r) => r.method === p.method)?.amount ?? 0 })),
    types: ORDER_TYPES.flatMap((t) => types.filter((x) => x.type === t).map((x) => ({ name: TYPE_LABEL[t], count: x._count, amount: x._sum.total ?? 0 }))),
    categories: big(categories.map((c) => ({ name: c.categoryName, count: c._sum.qty ?? 0, amount: c._sum.netTotal ?? 0 }))),
    cashiers: big(cashiers.map((c) => ({ name: c.userName, count: c._count, amount: c._sum.total ?? 0 }))),
    top: products.map((p) => ({ name: p.name, count: p._sum.qty ?? 0, amount: p._sum.netTotal ?? 0 })),
    expenses: expenses.map((e) => ({ category: e.category, amount: e._sum.amount ?? 0 })),
    parties: parties.map((p) => ({ label: PARTY_LABEL[p.kind] ?? p.kind, amount: (p.kind === 'customer' ? 1 : -1) * (p._sum.amount ?? 0) })),
    outstanding: await outstandingAt(db, date),
    shifts: await Promise.all(
      shifts.map(async (s) => ({
        opened: clock(s.openedAt), closed: s.closedAt && clock(s.closedAt), by: s.closedBy ?? s.openedBy, counted: s.countedCash,
        expected: s.expectedCash ?? ((s.summary as ShiftSummary | null) ?? (await shiftSummary(db, s))).expectedCash,
      })),
    ),
  }
}

/**
 * Save the report of every finished day that does not have one yet, and print the
 * latest. Runs every few minutes, so days when the computer was off at the end are
 * made up for the next morning.
 */
export async function closeDays(db: DB, now = Date.now()): Promise<string[]> {
  const s = await getSettings(db)
  const today = businessDate(now, s.numbering.dayStartHour)
  const last = await db.dayReport.findFirst({ orderBy: { businessDate: 'desc' } })
  // After an update, start with the last month instead of all history.
  const after = last?.businessDate ?? addDays(today, -31)
  const span = { gt: after, lt: today }
  const days = new Set([
    ...(await db.order.findMany({ where: { businessDate: span }, distinct: ['businessDate'], select: { businessDate: true } })),
    ...(await db.refund.findMany({ where: { businessDate: span }, distinct: ['businessDate'], select: { businessDate: true } })),
    ...(await db.expense.findMany({ where: { businessDate: span }, distinct: ['businessDate'], select: { businessDate: true } })),
    ...(await db.partyPayment.findMany({ where: { businessDate: span }, distinct: ['businessDate'], select: { businessDate: true } })),
    ...(await db.shift.findMany({ where: { businessDate: span }, distinct: ['businessDate'], select: { businessDate: true } })),
  ].map((x) => x.businessDate))
  const done = [...days].sort()
  for (const date of done)
    await inTx(db, async (tx) => {
      const data = (await dayReport(tx, date)) as unknown as Prisma.InputJsonValue
      const { count } = await tx.dayReport.createMany({ data: [{ businessDate: date, data }], skipDuplicates: true })
      if (!count) return
      // Food of a day that is over has been handed out, whether anyone pressed the buttons or not.
      await tx.order.updateMany({ where: { businessDate: date, status: 'confirmed', kitchenStatus: { in: ['queued', 'preparing', 'ready', 'served'] } }, data: { kitchenStatus: 'completed' } })
      await audit(tx, { id: null, name: 'System' }, 'day.report', `Day report for ${date} saved`)
      const printer = s.pos.printDayReport && date === done.at(-1) ? await receiptPrinter(tx) : null
      if (printer) await enqueue(tx, { kind: 'day', printerId: printer.id, payload: { date }, dedupeKey: `day:${date}` })
    })
  return done
}

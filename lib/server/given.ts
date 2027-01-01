import { z } from 'zod'
import { addDays, formatWhen } from '../time'
import { Prisma, type Tx } from './db'

/*
 * What was given away: whole complimentary bills, and single free items on bills that
 * were paid. Three figures, never mixed: what the menu asks for it, what it really
 * cost (kept on the bill, see keepCosts), and nothing at all for sales.
 */

export const SINGLE = 'Single items on paid bills'
const day = z.string().regex(/^\d{4}-\d\d-\d\d$/)
export const givenSchema = z.object({
  from: day, to: day, reason: z.string().max(60).optional(), user: z.string().max(60).optional(), productId: z.number().int().positive().optional(), approval: z.enum(['pin', 'own', 'unknown']).optional(),
})
type Range = { from: string; to: string }
type Filter = z.infer<typeof givenSchema>

type Raw = {
  orderId: number; invoiceNo: string; orderNo: string; date: string; at: Date; whole: boolean; reason: string; note: string; recipient: string; mobile: string; user: string; by: string; pin: boolean
  productId: number; name: string; size: string; qty: number; worth: number; ingredients: number; packaging: number; other: number
}
export type Approval = 'pin' | 'own' | 'unknown'
export type GivenRow = Raw & { approval: Approval }

/** Every line given away on bills of these days. */
export async function givenRows(db: Tx, r: Range): Promise<GivenRow[]> {
  const rows = await db.$queryRaw<Raw[]>`
    SELECT o.id AS "orderId", o."invoiceNo", o."orderNo", o."invoiceDate" AS date, o."confirmedAt" AS at, o."compReason" IS NOT NULL AS whole, COALESCE(o."compReason", ${SINGLE}) AS reason, o."compNote" AS note,
      o."customerName" AS recipient, o.mobile, o."userName" AS "user", o."freeBy" AS "by", o."freeByPin" AS pin,
      i."productId", i.name, COALESCE(i.size, '') AS size, i.qty, (i."freeValue" * i.qty)::float8 AS worth, COALESCE(i.cost, 0)::float8 AS ingredients, COALESCE(i."packCost", 0)::float8 AS packaging, COALESCE(i."otherCost", 0)::float8 AS other
    FROM "OrderItem" i JOIN "Order" o ON o.id = i."orderId"
    WHERE o.status = 'confirmed' AND o."invoiceDate" BETWEEN ${r.from} AND ${r.to} AND (i."freeValue" > 0 OR o."compReason" IS NOT NULL) ORDER BY i.id`
  return rows.map((x) => ({ ...x, approval: !x.by ? 'unknown' : x.pin ? 'pin' : 'own' }))
}

export function addUp(rows: GivenRow[]) {
  const t = { /** Whole bills. */ orders: new Set(rows.filter((x) => x.whole).map((x) => x.orderId)).size, bills: new Set(rows.map((x) => x.orderId)).size, qty: 0, worth: 0, ingredients: 0, packaging: 0, other: 0, cost: 0 }
  for (const x of rows) {
    for (const k of ['qty', 'worth', 'ingredients', 'packaging', 'other'] as const) t[k] += x[k]
    t.cost += x.ingredients + x.packaging + x.other
  }
  return t
}
export type Sums = ReturnType<typeof addUp>
/** Sums per something, dearest first. */
export const groupBy = (rows: GivenRow[], key: (x: GivenRow) => string) =>
  [...Map.groupBy(rows, key)].map(([name, xs]) => ({ name, ...addUp(xs) })).sort((a, b) => b.cost - a.cost || b.worth - a.worth)
export const productName = (x: { name: string; size: string }) => [x.name, x.size].filter(Boolean).join(', ')

/** The day, the Monday of its week, or the first of its month. */
export const startOf = (date: string, unit: 'day' | 'week' | 'month') =>
  unit === 'day' ? date : unit === 'month' ? `${date.slice(0, 7)}-01` : addDays(date, -((new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7))
export const byPeriod = (rows: GivenRow[], unit: 'day' | 'week' | 'month') => groupBy(rows, (x) => startOf(x.date, unit)).sort((a, b) => a.name.localeCompare(b.name))

/** One line per bill, newest first. */
export const byBill = (rows: GivenRow[]) =>
  [...Map.groupBy(rows, (x) => x.orderId).values()].reverse().map((xs) => ({
    id: xs[0].orderId, invoiceNo: xs[0].invoiceNo, orderNo: xs[0].orderNo, when: formatWhen(xs[0].at), whole: xs[0].whole, reason: xs[0].reason, note: xs[0].note, recipient: xs[0].recipient, mobile: xs[0].mobile, user: xs[0].user, by: xs[0].by, approval: xs[0].approval,
    items: xs.map((x) => `${x.qty} x ${productName(x)}`).join(', '), ...addUp(xs),
  }))

/** Everything on the Complimentary page. */
export async function complimentary(db: Tx, f: Filter) {
  const all = await givenRows(db, f)
  const rows = all.filter((x) => (!f.reason || x.reason === f.reason) && (!f.user || x.user === f.user) && (!f.productId || x.productId === f.productId) && (!f.approval || x.approval === f.approval))
  const bills = byBill(rows)
  const noRecipe = rows.filter((x) => !x.ingredients)
  return {
    totals: addUp(rows), reasons: groupBy(rows, (x) => x.reason), products: groupBy(rows, productName), staff: groupBy(rows, (x) => x.user),
    periods: { day: byPeriod(rows, 'day'), week: byPeriod(rows, 'week'), month: byPeriod(rows, 'month') },
    bills: bills.slice(0, 300), more: Math.max(0, bills.length - 300),
    /** Their ingredient cost is not known, so the cost shown is too low. */
    uncosted: { qty: noRecipe.reduce((a, x) => a + x.qty, 0), worth: noRecipe.reduce((a, x) => a + x.worth, 0) },
    options: {
      reasons: [...new Set(all.map((x) => x.reason))].sort(), staff: [...new Set(all.map((x) => x.user))].sort(),
      products: [...new Map(all.map((x) => [x.productId, x.name]))].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name)),
    },
  }
}

/** The short version for the dashboard. */
export async function givenSummary(db: Tx, r: Range) {
  const rows = await givenRows(db, r)
  return { ...addUp(rows), /** Items whose ingredient cost is not known. */ uncosted: rows.reduce((a, x) => a + (x.ingredients ? 0 : x.qty), 0), top: groupBy(rows, productName).sort((a, b) => b.qty - a.qty).slice(0, 5).map(({ name, qty }) => ({ name, qty })), reasons: groupBy(rows, (x) => x.reason).slice(0, 6).map(({ name, cost, worth }) => ({ name, cost, worth })) }
}

/** What the ingredients of things given away cost, for the profit estimate. */
export async function givenCost(db: Tx, r: Range): Promise<number> {
  const [x] = await db.$queryRaw<{ cost: number }[]>(Prisma.sql`SELECT COALESCE(sum(i.cost), 0)::float8 AS cost FROM "OrderItem" i JOIN "Order" o ON o.id = i."orderId" WHERE o.status = 'confirmed' AND o."invoiceDate" BETWEEN ${r.from} AND ${r.to} AND i."freeValue" > 0`)
  return x.cost
}

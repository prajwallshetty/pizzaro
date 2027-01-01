import { AppError } from '../errors'
import { TZ, addDays, dayLabel, formatWhen } from '../time'
import { rupees } from '../pricing'
import { LATER, ORDER_TYPES, payLabel, TYPE_LABEL, type OrderType } from '../types'
import type { Perm } from '../perms'
import { BOOK_REPORTS } from './book-reports'
import { getSettings, Prisma, type Tx } from './db'
import { earnings } from './costing'
import { openAt } from './dues'
import { byBill, byPeriod, givenCost, givenRows, givenSummary, groupBy, productName, type GivenRow, type Sums } from './given'
import { refundsBy } from './register'
import { stockList } from './stock'

/*
 * Every report returns the same shape, so one screen and one Excel export show
 * them all. Sales count on the business day the bill was made; refunds count on
 * the day the money went back; cancelled bills are never part of sales.
 */

export type Column = { key: string; label: string; type?: 'money' | 'number' | 'percent' | 'qty' }
export type Row = Record<string, string | number | null>
export type Report = { columns: Column[]; rows: Row[]; totals?: Row; note?: string }
type Range = { from: string; to: string }

const m = (key: string, label: string): Column => ({ key, label, type: 'money' })
const n = (key: string, label: string): Column => ({ key, label, type: 'number' })
const t = (key: string, label: string): Column => ({ key, label })

const sum = (rows: Row[], cols: Column[]): Row => ({
  ...Object.fromEntries(cols.filter((c) => c.type === 'money' || c.type === 'number').map((c) => [c.key, rows.reduce((a, r) => a + Number(r[c.key] ?? 0), 0)])),
  [cols[0].key]: 'Total',
})
const withTotals = (columns: Column[], rows: Row[], note?: string): Report => ({ columns, rows, totals: rows.length ? sum(rows, columns) : undefined, note })

type Unit = 'day' | 'week' | 'month'
/** The day itself, the Monday of its week, or its month. */
const period = (column: Prisma.Sql, unit: Unit) =>
  unit === 'day' ? column : unit === 'month' ? Prisma.sql`left(${column}, 7)` : Prisma.sql`to_char(date_trunc('week', ${column}::date), 'YYYY-MM-DD')`
const periodName = (key: string, unit: Unit) => (unit === 'month' ? key : unit === 'day' ? `${dayLabel(key)} ${key.slice(0, 4)}` : `${dayLabel(key)} to ${dayLabel(addDays(key, 6))}`)
const PERIOD: Record<Unit, string> = { day: 'Day', week: 'Week', month: 'Month' }

/** Sales per period, by business date. */
async function salesBy(db: Tx, r: Range, unit: Unit): Promise<Report> {
  const rows = await db.$queryRaw<Row[]>`
    WITH s AS (
      SELECT ${period(Prisma.sql`"invoiceDate"`, unit)} AS k, count(*)::int AS bills, sum(subtotal)::float8 AS gross, sum(discount)::float8 AS discount, sum(taxable)::float8 AS taxable,
        sum(cgst + sgst)::float8 AS gst, sum("roundOff")::float8 AS round, sum(total)::float8 AS total
      FROM "Order" WHERE status = 'confirmed' AND "compReason" IS NULL AND "invoiceDate" BETWEEN ${r.from} AND ${r.to} GROUP BY 1),
    f AS (SELECT ${period(Prisma.sql`"businessDate"`, unit)} AS k, sum(amount)::float8 AS refunds FROM "Refund" WHERE "businessDate" BETWEEN ${r.from} AND ${r.to} GROUP BY 1)
    SELECT COALESCE(s.k, f.k) AS day, COALESCE(bills, 0) AS bills, COALESCE(gross, 0) AS gross, COALESCE(discount, 0) AS discount, COALESCE(taxable, 0) AS taxable,
      COALESCE(gst, 0) AS gst, COALESCE(round, 0) AS round, COALESCE(total, 0) AS total, COALESCE(refunds, 0) AS refunds, COALESCE(total, 0) - COALESCE(refunds, 0) AS net
    FROM s FULL JOIN f ON s.k = f.k ORDER BY 1`
  for (const x of rows) x.day = periodName(x.day as string, unit)
  return withTotals(
    [t('day', PERIOD[unit]), n('bills', 'Bills'), m('gross', 'Item total'), m('discount', 'Discounts'), m('taxable', 'Taxable value'), m('gst', 'GST'), m('round', 'Round off'), m('total', 'Sales'), m('refunds', 'Refunds'), m('net', 'Net sales')],
    rows,
  )
}

/** Expenses per period, one column per category. */
async function expensesBy(db: Tx, r: Range, unit: Unit): Promise<Report> {
  const rows = await db.$queryRaw<{ k: string; category: string; amount: number }[]>`
    SELECT ${period(Prisma.sql`"businessDate"`, unit)} AS k, category, sum(amount)::float8 AS amount FROM "Expense"
    WHERE "voidedAt" IS NULL AND "businessDate" BETWEEN ${r.from} AND ${r.to} GROUP BY 1, 2 ORDER BY 1, 2`
  const categories = [...new Set(rows.map((x) => x.category))].sort()
  return withTotals(
    [t('period', PERIOD[unit]), ...categories.map((c) => m(`c:${c}`, c)), m('total', 'Total')],
    [...Map.groupBy(rows, (x) => x.k)].map(([k, xs]) => ({ period: periodName(k, unit), ...Object.fromEntries(categories.map((c) => [`c:${c}`, xs.find((x) => x.category === c)?.amount ?? 0])), total: xs.reduce((a, x) => a + x.amount, 0) })),
  )
}

/** Bills that count as sales. Complimentary ones never do; see given.ts. */
const confirmed = (r: Range) => Prisma.sql`o.status = 'confirmed' AND o."compReason" IS NULL AND o."invoiceDate" BETWEEN ${r.from} AND ${r.to}`

export type ReportDef = { id: string; group: string; title: string; about: string; /** Needed to see it; otherwise the general one for reports. */ perm?: Perm; run: (db: Tx, r: Range) => Promise<Report> }

const GIVEN = [n('bills', 'Bills'), n('qty', 'Items'), m('worth', 'Menu value'), m('ingredients', 'Ingredients'), m('packaging', 'Packaging'), m('other', 'Other costs'), m('cost', 'Actual cost')]
const GIVEN_NOTE = 'Menu value is what customers would have paid before GST is added. It is not sales. Products without a recipe count as having no ingredient cost.'
const figures = ({ bills, qty, worth, ingredients, packaging, other, cost }: Sums) => ({ bills, qty, worth, ingredients, packaging, other, cost })
const givenReport = (id: string, title: string, first: string, rows: (x: GivenRow[]) => ({ name: string } & Sums)[]): ReportDef => ({
  id: `free-${id}`, group: 'Complimentary', title, about: 'Menu value and actual cost of what was given away',
  run: async (db, r) => withTotals([t('name', first), ...GIVEN], rows(await givenRows(db, r)).map((x) => ({ name: x.name, ...figures(x) })), GIVEN_NOTE),
})

const MAIN: ReportDef[] = [
  { id: 'daily', group: 'Sales', title: 'Daily sales', about: 'One row per day', run: (db, r) => salesBy(db, r, 'day') },
  { id: 'weekly', group: 'Sales', title: 'Weekly sales', about: 'One row per week, Monday to Sunday', run: (db, r) => salesBy(db, r, 'week') },
  { id: 'monthly', group: 'Sales', title: 'Monthly sales', about: 'One row per month', run: (db, r) => salesBy(db, r, 'month') },
  {
    id: 'products', group: 'Sales', title: 'Products', about: 'What sold, by quantity and value',
    run: async (db, r) => {
      const columns = [t('name', 'Product'), t('size', 'Variant'), t('category', 'Category'), n('qty', 'Sold'), m('gross', 'Item total'), m('net', 'Paid (after discount, with GST)'), n('refunded', 'Refunded')]
      return withTotals(columns, await db.$queryRaw<Row[]>`
        SELECT i.name, COALESCE(i.size, '') AS size, i."categoryName" AS category, sum(i.qty)::int AS qty, sum(i."lineTotal")::float8 AS gross, sum(i."netTotal")::float8 AS net, sum(i."refundedQty")::int AS refunded
        FROM "OrderItem" i JOIN "Order" o ON o.id = i."orderId" WHERE ${confirmed(r)} GROUP BY 1, 2, 3 ORDER BY net DESC, name`)
    },
  },
  {
    id: 'slow', group: 'Sales', title: 'Least sold', about: 'Every product on the menu, slowest first, including those that did not sell',
    run: async (db, r) =>
      withTotals([t('name', 'Product'), t('category', 'Category'), n('qty', 'Sold'), m('net', 'Paid (after discount, with GST)'), t('last', 'Last sold')], await db.$queryRaw<Row[]>`
        SELECT p.name, c.name AS category, COALESCE(sum(s.qty), 0)::int AS qty, COALESCE(sum(s."netTotal"), 0)::float8 AS net,
          COALESCE((SELECT max(o."invoiceDate") FROM "OrderItem" i JOIN "Order" o ON o.id = i."orderId" WHERE i."productId" = p.id AND o.status = 'confirmed'), 'Never') AS last
        FROM "Product" p JOIN "Category" c ON c.id = p."categoryId"
          LEFT JOIN (SELECT i."productId", i.qty, i."netTotal" FROM "OrderItem" i JOIN "Order" o ON o.id = i."orderId" WHERE ${confirmed(r)}) s ON s."productId" = p.id
        WHERE p.active GROUP BY p.id, c.name ORDER BY qty, net, p.name`),
  },
  {
    id: 'categories', group: 'Sales', title: 'Categories', about: 'Sales by menu category',
    run: async (db, r) => {
      const rows = await db.$queryRaw<Row[]>`
        SELECT i."categoryName" AS name, sum(i.qty)::int AS qty, sum(i."lineTotal")::float8 AS gross, sum(i."netTotal")::float8 AS net
        FROM "OrderItem" i JOIN "Order" o ON o.id = i."orderId" WHERE ${confirmed(r)} GROUP BY 1 ORDER BY net DESC`
      const all = rows.reduce((a, x) => a + Number(x.net), 0)
      return withTotals([t('name', 'Category'), n('qty', 'Items sold'), m('gross', 'Item total'), m('net', 'Paid (after discount, with GST)'), { key: 'share', label: 'Share', type: 'percent' }], rows.map((x) => ({ ...x, share: all ? (Number(x.net) / all) * 100 : 0 })))
    },
  },
  {
    id: 'types', group: 'Sales', title: 'Order types', about: 'Dine-in, takeaway, pickup and delivery',
    run: async (db, r) => {
      const rows = await db.order.groupBy({ by: ['type'], where: { status: 'confirmed', compReason: null, invoiceDate: { gte: r.from, lte: r.to } }, _count: true, _sum: { total: true } })
      return withTotals([t('name', 'Type'), n('bills', 'Bills'), m('total', 'Sales')], ORDER_TYPES.map((type) => {
        const x = rows.find((y) => y.type === type)
        return { name: TYPE_LABEL[type], bills: x?._count ?? 0, total: x?._sum.total ?? 0 }
      }))
    },
  },
  {
    id: 'hours', group: 'Sales', title: 'Busy hours', about: 'Bills and sales by hour of the day',
    run: async (db, r) => {
      const rows = await hourly(db, r)
      return withTotals([t('hour', 'Hour'), n('bills', 'Bills'), m('total', 'Sales')], rows.map((x) => ({ ...x, hour: `${String(x.hour).padStart(2, '0')}:00` })))
    },
  },
  {
    id: 'customers', group: 'Sales', title: 'Customers', about: 'Sales per saved customer',
    run: async (db, r) =>
      withTotals([t('name', 'Customer'), t('mobile', 'Mobile'), n('bills', 'Bills'), m('total', 'Sales'), t('last', 'Last visit')], await db.$queryRaw<Row[]>`
        SELECT c.name, c.mobile, count(*)::int AS bills, sum(o.total - o.refunded)::float8 AS total, max(o."invoiceDate") AS last
        FROM "Order" o JOIN "Customer" c ON c.id = o."customerId" WHERE ${confirmed(r)} GROUP BY c.id ORDER BY total DESC`),
  },
  {
    id: 'repeat', group: 'Sales', title: 'Repeat customers', about: 'Customers with two or more visits in this period',
    run: async (db, r) =>
      withTotals([t('name', 'Customer'), t('mobile', 'Mobile'), n('bills', 'Visits'), m('total', 'Sales'), m('average', 'Average bill'), t('first', 'First visit'), t('last', 'Last visit')], await db.$queryRaw<Row[]>`
        SELECT c.name, c.mobile, count(*)::int AS bills, sum(o.total - o.refunded)::float8 AS total, round(avg(o.total - o.refunded))::float8 AS average, min(o."invoiceDate") AS first, max(o."invoiceDate") AS last
        FROM "Order" o JOIN "Customer" c ON c.id = o."customerId" WHERE ${confirmed(r)} GROUP BY c.id HAVING count(*) > 1 ORDER BY bills DESC, total DESC`),
  },
  {
    id: 'feedback', group: 'Sales', title: 'Customer ratings', about: 'Stars from 1 to 5, given through the QR code on the bill, by the day they were given',
    run: async (db, r) => {
      const rows = await db.$queryRaw<{ overall: number; food: number | null; service: number | null }[]>`
        SELECT to_char(f.at AT TIME ZONE ${TZ}, 'YYYY-MM-DD HH24:MI') AS "when", f.overall, f.food, f.service, f.comment, o."invoiceNo" AS invoice, COALESCE(c.name, o."customerName") AS customer, o."userName" AS cashier
        FROM "Feedback" f JOIN "Order" o ON o.id = f.id LEFT JOIN "Customer" c ON c.id = o."customerId"
        WHERE ${await ratedIn(db, r)} ORDER BY f.at DESC, f.id DESC`
      const avg = (k: 'overall' | 'food' | 'service') => mean(rows.map((x) => x[k]))
      return {
        columns: [t('when', 'When'), n('overall', 'Overall'), n('food', 'Food'), n('service', 'Service'), t('comment', 'Comment'), t('invoice', 'Bill'), t('customer', 'Customer'), t('cashier', 'Cashier')],
        rows: rows as Row[],
        totals: rows.length ? { when: `Average of ${rows.length}`, overall: avg('overall'), food: avg('food'), service: avg('service') } : undefined,
      }
    },
  },
  {
    id: 'offers', group: 'Sales', title: 'Offers and coupons', about: 'How often each was used and what it cost',
    run: async (db, r) =>
      withTotals([t('name', 'Offer'), t('code', 'Coupon'), n('bills', 'Bills'), n('customers', 'Customers'), m('discount', 'Discount given'), m('total', 'Sales with it')], await db.$queryRaw<Row[]>`
        SELECT o."discountLabel" AS name, o."couponCode" AS code, count(*)::int AS bills, count(DISTINCT o."customerId")::int AS customers, sum(o."billDiscount")::float8 AS discount, sum(o.total)::float8 AS total
        FROM "Order" o WHERE ${confirmed(r)} AND o."offerId" IS NOT NULL GROUP BY 1, 2 ORDER BY bills DESC`),
  },
  {
    id: 'payments', group: 'Money', title: 'Payment methods', about: 'Received and refunded, by method',
    run: async (db, r) => {
      const { payments: methods } = await getSettings(db)
      const back = await refundsBy(db, { businessDate: { gte: r.from, lte: r.to } })
      const open = (await openAt(db, r.to)).filter((o) => o.day >= r.from)
      return withTotals([t('name', 'Method'), n('count', 'Payments'), m('amount', 'Received'), m('refunds', 'Refunded'), m('net', 'Net')], (await moneyIn(db, r)).map((x) => {
        const refunds = back.find((b) => b.method === x.method)?.amount ?? 0
        return { name: payLabel(methods, x.method), count: x.count, amount: x.amount, refunds, net: x.amount - refunds }
      }), open.length ? `${rupees(open.reduce((a, o) => a + o.due, 0))} on ${open.length} ${open.length === 1 ? 'bill' : 'bills'} of these days is still to be paid, and not counted here.` : undefined)
    },
  },
  {
    id: 'outstanding', group: 'Money', title: 'Outstanding bills', about: 'Bills not paid in full at the end of the period',
    run: async (db, r) => {
      const open = await openAt(db, r.to)
      const os = new Map((await db.order.findMany({ where: { id: { in: open.map((o) => o.id) } } })).map((o) => [o.id, o]))
      return withTotals([t('invoice', 'Bill'), t('order', 'Order'), t('date', 'Date'), t('customer', 'Customer'), t('mobile', 'Mobile'), t('table', 'Table'), m('total', 'Bill amount'), m('paid', 'Paid or refunded'), m('due', 'Still open')], open.map((x) => {
        const o = os.get(x.id)!
        return { invoice: o.invoiceNo, order: o.orderNo, date: x.day, customer: o.customerName, mobile: o.mobile, table: o.tableName, total: x.total, paid: x.total - x.due, due: x.due }
      }), 'As it was at the end of the last day chosen, whatever was paid since.')
    },
  },
  {
    id: 'outstanding-customers', group: 'Money', title: 'Outstanding by customer', about: 'Who still has open bills',
    run: async (db, r) => {
      const open = await openAt(db, r.to)
      const os = new Map((await db.order.findMany({ where: { id: { in: open.map((o) => o.id) } }, select: { id: true, customerId: true, customer: true } })).map((o) => [o.id, o]))
      const rows = [...Map.groupBy(open, (x) => os.get(x.id)!.customerId ?? 0)].map(([id, xs]) => {
        const c = os.get(xs[0].id)!.customer
        return { name: id ? c!.name : 'No customer named', mobile: c?.mobile ?? '', bills: xs.length, oldest: xs.map((x) => x.day).sort()[0], due: xs.reduce((a, x) => a + x.due, 0) }
      })
      return withTotals([t('name', 'Customer'), t('mobile', 'Mobile'), n('bills', 'Open bills'), t('oldest', 'Oldest from'), m('due', 'Still open')], rows.sort((a, b) => b.due - a.due), 'As it was at the end of the last day chosen.')
    },
  },
  {
    id: 'collections', group: 'Money', title: 'Collections by cashier', about: 'Money taken for bills made earlier, by person and method',
    run: async (db, r) => {
      const { payments: methods } = await getSettings(db)
      const rows = await db.partyPayment.groupBy({ by: ['userName', 'method'], where: { kind: 'customer', voidedAt: null, businessDate: { gte: r.from, lte: r.to } }, _sum: { amount: true }, _count: true, orderBy: [{ userName: 'asc' }, { method: 'asc' }] })
      return withTotals([t('name', 'Cashier'), t('method', 'Method'), n('count', 'Payments'), m('amount', 'Collected')], rows.map((x) => ({ name: x.userName, method: payLabel(methods, x.method), count: x._count, amount: x._sum.amount ?? 0 })))
    },
  },
  {
    id: 'contribution', group: 'Money', title: 'Contribution by product', about: 'What each product leaves over after its own costs',
    run: async (db, r) => {
      const cols: Column[] = [t('name', 'Product'), t('size', 'Size'), t('category', 'Category'), n('qty', 'Sold'), m('revenue', 'Sales without GST'), m('ingredients', 'Ingredients'), m('packaging', 'Packaging'), m('other', 'Other'), m('contribution', 'Contribution'), { key: 'margin', label: 'Margin', type: 'percent' }]
      const rows = await earnings(db, r)
      return withTotals(cols, rows.filter((x) => x.costed).sort((a, b) => b.contribution - a.contribution).map(({ name, size, category, qty, revenue, ingredients, packaging, other, contribution, margin }) => ({ name, size, category, qty, revenue, ingredients, packaging, other, contribution, margin })),
        `Contribution is what is left for rent, salaries and other running costs. It is not profit.${rows.some((x) => x.without.qty) ? ' Sales without a recipe at that time are left out, because their cost is not known.' : ''}`)
    },
  },
  {
    id: 'gst', group: 'Money', title: 'GST summary', about: 'Taxable value and tax by rate, with refunds taken off',
    run: async (db, r) => {
      const rows = await db.$queryRaw<Row[]>`
        WITH g AS (
          SELECT 1 AS side, x.* FROM "Order" o, jsonb_to_recordset(o."taxGroups") AS x(bps int, taxable float8, cgst float8, sgst float8) WHERE ${confirmed(r)}
          UNION ALL
          SELECT -1, x.* FROM "Refund" f, jsonb_to_recordset(f."taxGroups") AS x(bps int, taxable float8, cgst float8, sgst float8) WHERE f."businessDate" BETWEEN ${r.from} AND ${r.to})
        SELECT (bps / 100.0)::float8 || '%' AS rate, sum(taxable) FILTER (WHERE side = 1) AS sales, -COALESCE(sum(taxable) FILTER (WHERE side = -1), 0) AS returns,
          sum(side * taxable) AS taxable, sum(side * cgst) AS cgst, sum(side * sgst) AS sgst, sum(side * (cgst + sgst)) AS gst
        FROM g GROUP BY bps ORDER BY bps`
      return withTotals([t('rate', 'GST rate'), m('sales', 'Taxable sales'), m('returns', 'Taxable refunds'), m('taxable', 'Net taxable'), m('cgst', 'CGST'), m('sgst', 'SGST'), m('gst', 'Total GST')], rows)
    },
  },
  {
    id: 'invoices', group: 'Money', title: 'Invoice register', about: 'Every bill and credit note, for the accountant',
    run: async (db, r) =>
      withTotals([t('number', 'Number'), t('date', 'Date'), t('kind', 'Type'), t('customer', 'Customer'), t('gstin', 'Customer GSTIN'), m('taxable', 'Taxable'), m('cgst', 'CGST'), m('sgst', 'SGST'), m('total', 'Total')], await db.$queryRaw<Row[]>`
        SELECT * FROM (
          SELECT o."invoiceNo" AS number, o."invoiceDate" AS date, 'Invoice' AS kind, o."customerName" AS customer, COALESCE(c.gstin, '') AS gstin, o.taxable::float8, o.cgst::float8, o.sgst::float8, o.total::float8
          FROM "Order" o LEFT JOIN "Customer" c ON c.id = o."customerId" WHERE ${confirmed(r)}
          UNION ALL
          SELECT o."invoiceNo", o."invoiceDate", 'Complimentary', o."customerName", COALESCE(c.gstin, ''), 0, 0, 0, 0
          FROM "Order" o LEFT JOIN "Customer" c ON c.id = o."customerId" WHERE o.status = 'confirmed' AND o."compReason" IS NOT NULL AND o."invoiceDate" BETWEEN ${r.from} AND ${r.to}
          UNION ALL
          SELECT f.number, f."businessDate", 'Credit note', o."customerName", COALESCE(c.gstin, ''), -f.taxable, -f.cgst, -f.sgst, -f.amount
          FROM "Refund" f JOIN "Order" o ON o.id = f."orderId" LEFT JOIN "Customer" c ON c.id = o."customerId" WHERE f."businessDate" BETWEEN ${r.from} AND ${r.to}) x
        ORDER BY date, kind DESC, number`),
  },
  {
    id: 'expenses', group: 'Money', title: 'Expenses', about: 'Money spent, by entry',
    run: async (db, r) => {
      const { payments: methods } = await getSettings(db)
      const rows = await db.expense.findMany({ where: { voidedAt: null, businessDate: { gte: r.from, lte: r.to } }, orderBy: { id: 'asc' } })
      return withTotals([t('date', 'Date'), t('category', 'Category'), t('vendor', 'Paid to'), t('note', 'Note'), t('method', 'Paid by'), t('user', 'Recorded by'), m('amount', 'Amount')], rows.map((x) => ({ date: x.businessDate, category: x.category, vendor: x.vendor, note: x.note, method: payLabel(methods, x.method) + (x.shiftId ? ' (drawer)' : ''), user: x.userName, amount: x.amount })))
    },
  },
  { id: 'expenses-daily', group: 'Money', title: 'Expenses by day', about: 'One row per day, one column per category', run: (db, r) => expensesBy(db, r, 'day') },
  { id: 'expenses-monthly', group: 'Money', title: 'Expenses by month', about: 'One row per month, one column per category', run: (db, r) => expensesBy(db, r, 'month') },
  {
    id: 'profit', group: 'Money', title: 'Profit estimate', about: 'Sales without GST, less ingredients, waste and expenses',
    run: async (db, r) => {
      const p = await profit(db, r)
      return {
        columns: [t('line', ''), m('amount', 'Amount')],
        rows: [
          { line: 'Sales without GST', amount: p.sales }, { line: 'Refunds without GST', amount: -p.refunds }, { line: 'Ingredients used (from recipes)', amount: -p.food },
          ...(p.given ? [{ line: 'Ingredients given away (complimentary)', amount: -p.given }] : []),
          { line: 'Wastage and stock corrections', amount: -p.waste }, ...p.expenses.map((e) => ({ line: `Expense: ${e.category}`, amount: -e.amount })),
        ],
        totals: { line: 'Estimated profit', amount: p.profit },
        note: 'An estimate. Ingredients count when they are used, so do not also record stock purchases as an expense. Products without a recipe count as having no cost.',
      }
    },
  },
  {
    id: 'discounts', group: 'Control', title: 'Discounts', about: 'Every bill with a discount, and why',
    run: async (db, r) => {
      const rows = await db.order.findMany({ where: { status: 'confirmed', discount: { gt: 0 }, invoiceDate: { gte: r.from, lte: r.to } }, orderBy: { id: 'asc' } })
      return withTotals([t('invoice', 'Bill'), t('when', 'Time'), t('label', 'Discount'), t('user', 'Cashier'), m('subtotal', 'Item total'), m('bill', 'Discount'), m('points', 'Loyalty points'), m('total', 'Paid')], rows.map((o) => ({ invoice: o.invoiceNo, when: formatWhen(o.confirmedAt!), label: o.discountLabel || 'Loyalty points', user: o.userName, subtotal: o.subtotal, bill: o.billDiscount, points: o.pointsDiscount, total: o.total })))
    },
  },
  {
    id: 'free', group: 'Complimentary', title: 'Complimentary bills', about: 'Who gave what to whom, why, and who allowed it',
    run: async (db, r) => withTotals([t('invoice', 'Bill'), t('when', 'Time'), t('reason', 'Reason'), t('recipient', 'Given to'), t('items', 'Items'), t('user', 'Created by'), t('by', 'Approved by'), ...GIVEN.slice(1)],
      byBill(await givenRows(db, r)).reverse().map((x) => ({ invoice: x.invoiceNo, when: x.when, reason: [x.reason, x.note].filter(Boolean).join(': '), recipient: [x.recipient, x.mobile].filter(Boolean).join(', '), items: x.items, user: x.user, by: x.by ? x.by + (x.approval === 'pin' ? ' (PIN)' : '') : 'Not recorded', ...figures(x) })), GIVEN_NOTE),
  },
  givenReport('reasons', 'Complimentary by reason', 'Reason', (rows) => groupBy(rows, (x) => x.reason)),
  givenReport('products', 'Complimentary by product', 'Product', (rows) => groupBy(rows, productName)),
  givenReport('staff', 'Complimentary by staff', 'Created by', (rows) => groupBy(rows, (x) => x.user)),
  ...(['day', 'week', 'month'] as const).map((unit) => givenReport({ day: 'daily', week: 'weekly', month: 'monthly' }[unit], `Complimentary per ${unit}`, PERIOD[unit], (rows) => byPeriod(rows, unit).map((x) => ({ ...x, name: periodName(unit === 'month' ? x.name.slice(0, 7) : x.name, unit) })))),
  {
    id: 'cancelled', group: 'Control', title: 'Cancelled orders', about: 'Who cancelled what, and the reason',
    run: async (db, r) => {
      const rows = await db.order.findMany({ where: { status: 'cancelled', mergedIntoId: null, businessDate: { gte: r.from, lte: r.to } }, orderBy: { id: 'asc' } })
      return withTotals([t('order', 'Order'), t('invoice', 'Bill'), t('stage', 'Stage'), t('when', 'Cancelled'), t('reason', 'Reason'), t('user', 'Cashier'), t('by', 'Approved by'), m('total', 'Amount')], rows.map((o) => ({
        order: `${o.businessDate} #${o.orderNo}`, invoice: o.invoiceNo ?? '', stage: `${o.invoiceNo ? 'After billing' : 'Before billing'}${o.deletedAt ? ', deleted' : ''}`, when: formatWhen(o.cancelledAt!), reason: o.cancelReason, user: o.userName, by: o.cancelledBy, total: o.total,
      })))
    },
  },
  {
    id: 'refunds', group: 'Control', title: 'Refunds', about: 'Money given back',
    run: async (db, r) => {
      const { payments: methods } = await getSettings(db)
      const rows = await db.refund.findMany({ where: { businessDate: { gte: r.from, lte: r.to } }, include: { order: true }, orderBy: { id: 'asc' } })
      return withTotals([t('number', 'Credit note'), t('invoice', 'Bill'), t('when', 'Time'), t('reason', 'Reason'), t('method', 'Paid by'), t('user', 'Cashier'), t('by', 'Approved by'), m('amount', 'Amount')], rows.map((x) => ({ number: x.number, invoice: x.order.invoiceNo, when: formatWhen(x.at), reason: x.reason, method: payLabel(methods, x.method), user: x.userName, by: x.approvedBy, amount: x.amount })))
    },
  },
  {
    id: 'cashiers', group: 'Control', title: 'Cashier performance', about: 'Bills, sales, discounts and cancellations per person',
    run: async (db, r) =>
      withTotals([t('name', 'Cashier'), n('bills', 'Bills'), m('total', 'Sales'), m('average', 'Average bill'), m('discount', 'Discounts'), n('cancelled', 'Cancelled')], (await db.$queryRaw<Row[]>`
        SELECT o."userName" AS name, count(*) FILTER (WHERE status = 'confirmed' AND "compReason" IS NULL)::int AS bills, COALESCE(sum(total) FILTER (WHERE status = 'confirmed' AND "compReason" IS NULL), 0)::float8 AS total,
          COALESCE(round(avg(total) FILTER (WHERE status = 'confirmed' AND "compReason" IS NULL)), 0)::float8 AS average, COALESCE(sum(discount) FILTER (WHERE status = 'confirmed' AND "compReason" IS NULL), 0)::float8 AS discount, count(*) FILTER (WHERE status = 'cancelled' AND "mergedIntoId" IS NULL)::int AS cancelled
        FROM "Order" o WHERE COALESCE(o."invoiceDate", o."businessDate") BETWEEN ${r.from} AND ${r.to} GROUP BY 1 ORDER BY total DESC`)),
  },
  {
    id: 'shifts', group: 'Control', title: 'Cash variance', about: 'Expected and counted cash for each shift',
    run: async (db, r) => {
      const rows = await db.shift.findMany({ where: { closedAt: { not: null }, businessDate: { gte: r.from, lte: r.to } }, orderBy: { id: 'asc' } })
      return withTotals([t('opened', 'Opened'), t('closed', 'Closed'), t('by', 'Closed by'), m('opening', 'Opening'), m('expected', 'Expected'), m('counted', 'Counted'), m('diff', 'Difference'), t('note', 'Note')], rows.map((s) => ({
        opened: formatWhen(s.openedAt), closed: formatWhen(s.closedAt!), by: s.closedBy, opening: s.openingCash, expected: s.expectedCash, counted: s.countedCash, diff: s.countedCash! - s.expectedCash!, note: s.note,
      })))
    },
  },
  {
    id: 'logins', group: 'Control', title: 'Login history', about: 'Who signed in, when and on which screen, and wrong PINs',
    run: async (db, r) => {
      // Calendar days here: people sign in before and after business hours.
      const rows = await db.$queryRaw<{ at: Date; name: string; action: string; detail: { device?: string; address?: string } | null }[]>`
        SELECT at, "userName" AS name, action, detail FROM "AuditLog" WHERE action IN ('login.ok', 'login.failed', 'login.out') AND to_char(at AT TIME ZONE ${TZ}, 'YYYY-MM-DD') BETWEEN ${r.from} AND ${r.to} ORDER BY id`
      const what: Record<string, string> = { 'login.ok': 'Signed in', 'login.failed': 'Wrong PIN', 'login.out': 'Signed out' }
      return { columns: [t('when', 'Time'), t('name', 'Person'), t('what', 'What'), t('device', 'Screen'), t('address', 'Address')], rows: rows.map((x) => ({ when: formatWhen(x.at), name: x.name, what: what[x.action], device: x.detail?.device ?? '', address: x.detail?.address ?? '' })) }
    },
  },
  {
    id: 'consumption', group: 'Stock', title: 'Ingredient use', about: 'Sold, wasted, corrected and bought',
    run: async (db, r) => {
      const rows = await db.$queryRaw<Row[]>`
        SELECT i.name, i.unit, -COALESCE(sum(m.qty) FILTER (WHERE m.kind IN ('sale', 'sale_return')), 0)::float8 AS used, -COALESCE(sum(m.qty) FILTER (WHERE m.kind = 'wastage'), 0)::float8 AS wasted,
          COALESCE(sum(m.qty) FILTER (WHERE m.kind = 'adjustment'), 0)::float8 AS corrected, COALESCE(sum(m.qty) FILTER (WHERE m.kind IN ('purchase', 'opening', 'purchase_return')), 0)::float8 AS bought,
          -COALESCE(sum(m.value) FILTER (WHERE m.kind IN ('sale', 'sale_return')), 0)::float8 AS "usedValue", -COALESCE(sum(m.value) FILTER (WHERE m.kind = 'wastage'), 0)::float8 AS "wastedValue"
        FROM "StockMove" m JOIN "Ingredient" i ON i.id = m."ingredientId" WHERE m."businessDate" BETWEEN ${r.from} AND ${r.to} GROUP BY i.id ORDER BY "usedValue" DESC, i.name`
      const q = (key: string, label: string): Column => ({ key, label, type: 'qty' })
      return withTotals([t('name', 'Ingredient'), t('unit', 'Unit'), q('used', 'Used in sales'), q('wasted', 'Wasted'), q('corrected', 'Corrected'), q('bought', 'Bought'), m('usedValue', 'Used, value'), m('wastedValue', 'Wasted, value')], rows)
    },
  },
  {
    id: 'valuation', group: 'Stock', title: 'Stock value now', about: 'What is on the shelf today, at average cost',
    run: async (db) => {
      const rows = (await stockList(db)).filter((s) => s.active || s.total)
      return withTotals([t('name', 'Ingredient'), { key: 'total', label: 'In stock', type: 'qty' }, t('unit', 'Unit'), t('status', 'Status'), m('value', 'Value')], rows.map((s) => ({ name: s.name, unit: s.unit, total: s.total, status: s.low ? 'Low' : '', value: s.value })), 'Shows the stock at this moment, whatever dates are chosen.')
    },
  },
  {
    id: 'purchases', group: 'Stock', title: 'Purchases', about: 'Bills from suppliers',
    run: async (db, r) => {
      const rows = await db.purchase.findMany({ where: { businessDate: { gte: r.from, lte: r.to } }, include: { supplier: true, lines: { include: { ingredient: true } } }, orderBy: { id: 'asc' } })
      return withTotals([t('date', 'Date'), t('supplier', 'Supplier'), t('bill', 'Bill no.'), t('items', 'Items'), m('total', 'Amount')], rows.map((p) => ({
        date: p.businessDate, supplier: p.supplier?.name ?? '', bill: p.billNo, items: p.lines.map((l) => `${Number(l.qty)} ${l.ingredient.unit} ${l.ingredient.name}`).join(', '), total: p.total,
      })))
    },
  },
]

/** Late, so the two files may refer to each other. */
export const allReports = (): ReportDef[] => [...MAIN, ...BOOK_REPORTS]
export const mayRead = (perms: Perm[]) => (d: { perm?: Perm }) => perms.includes(d.perm ?? 'reports')

export async function runReport(db: Tx, id: string, r: Range, perms: Perm[]) {
  const def = allReports().find((x) => x.id === id)
  if (!def || !mayRead(perms)(def)) throw new AppError(404, 'NOT_FOUND', 'Unknown report.')
  return { id, title: def.title, ...r, ...(await def.run(db, r)) }
}

async function hourly(db: Tx, r: Range) {
  return db.$queryRaw<{ hour: number; bills: number; total: number }[]>`
    SELECT extract(hour FROM o."confirmedAt" AT TIME ZONE ${TZ})::int AS hour, count(*)::int AS bills, sum(o.total)::float8 AS total
    FROM "Order" o WHERE ${confirmed(r)} GROUP BY 1 ORDER BY 1`
}

export async function paymentTotals(db: Tx, r: Range): Promise<{ method: string; amount: number; count: number }[]> {
  const rows = await db.payment.groupBy({ by: ['method'], where: { order: { status: 'confirmed', invoiceDate: { gte: r.from, lte: r.to } } }, _sum: { amount: true }, _count: true })
  const { payments: methods } = await getSettings(db)
  // Methods that were switched off since still show when money came in through them.
  return [...new Set([...methods.filter((x) => x.active).map((x) => x.id), ...rows.map((x) => x.method)])].map((method) => {
    const x = rows.find((y) => y.method === method)
    return { method, amount: x?._sum.amount ?? 0, count: x?._count ?? 0 }
  })
}

/** Money that really came in, by method: on the bill, or collected afterwards for one with Pay later. */
async function moneyIn(db: Tx, r: Range) {
  const after = await db.partyPayment.groupBy({ by: ['method'], where: { kind: 'customer', voidedAt: null, businessDate: { gte: r.from, lte: r.to } }, _sum: { amount: true }, _count: true })
  const rows = (await paymentTotals(db, r)).filter((p) => p.method !== LATER)
  for (const x of after) {
    let row = rows.find((p) => p.method === x.method)
    if (!row) rows.push((row = { method: x.method, amount: 0, count: 0 }))
    row.amount += x._sum.amount ?? 0
    row.count += x._count
  }
  return rows
}

/** Ingredient cost comes from the stock ledger, so cancelled but wasted food is included. */
export async function profit(db: Tx, r: Range) {
  const date = { gte: r.from, lte: r.to }
  const sales = (await db.order.aggregate({ where: { status: 'confirmed', invoiceDate: date }, _sum: { taxable: true } }))._sum.taxable ?? 0
  const refunds = (await db.refund.aggregate({ where: { businessDate: date }, _sum: { taxable: true } }))._sum.taxable ?? 0
  const moves = await db.stockMove.groupBy({ by: ['kind'], where: { businessDate: date }, _sum: { value: true } })
  const used = (...kinds: string[]) => 0 - moves.filter((x) => kinds.includes(x.kind)).reduce((a, x) => a + (x._sum.value ?? 0), 0)
  const given = await givenCost(db, r)
  const food = used('sale', 'sale_return') - given
  const waste = used('wastage', 'adjustment')
  const byCategory = await db.expense.groupBy({ by: ['category'], where: { businessDate: date, voidedAt: null }, _sum: { amount: true }, orderBy: { category: 'asc' } })
  const pay = (await db.payslip.aggregate({ where: { cancelledAt: null, businessDate: date }, _sum: { gross: true } }))._sum.gross ?? 0
  const expenses = [...byCategory.map((e) => ({ category: e.category, amount: e._sum.amount ?? 0 })), ...(pay ? [{ category: 'Salaries from approved payslips', amount: pay }] : [])]
  return { sales, refunds, food, given, waste, expenses, profit: sales - refunds - food - given - waste - expenses.reduce((a, e) => a + e.amount, 0) }
}

async function headline(db: Tx, r: Range) {
  const a = await db.order.aggregate({ where: { status: 'confirmed', compReason: null, invoiceDate: { gte: r.from, lte: r.to } }, _count: true, _sum: { total: true, discount: true, cgst: true, sgst: true } })
  const refunds = (await db.refund.aggregate({ where: { businessDate: { gte: r.from, lte: r.to } }, _sum: { amount: true } }))._sum.amount ?? 0
  const sales = a._sum.total ?? 0
  return { bills: a._count, discount: a._sum.discount ?? 0, gst: (a._sum.cgst ?? 0) + (a._sum.sgst ?? 0), sales, refunds, net: sales - refunds, average: a._count ? Math.round(sales / a._count) : 0 }
}

export type Span = 'day' | 'week' | 'month'

/** Numbers for today, this week or this month, next to the same stretch of the one before. */
/** To one decimal; null when nobody answered. */
const mean = (v: (number | null)[]) => {
  const x = v.filter((n) => n !== null)
  return x.length ? Math.round((x.reduce((a, b) => a + b, 0) / x.length) * 10) / 10 : null
}
/** Given on these business days, which end some hours after midnight. */
async function ratedIn(db: Tx, r: Range) {
  const { dayStartHour } = (await getSettings(db)).numbering
  return Prisma.sql`(f.at AT TIME ZONE ${TZ} - make_interval(hours => ${dayStartHour}::int))::date BETWEEN ${r.from}::date AND ${r.to}::date`
}
async function ratings(db: Tx, r: Range) {
  const day = await ratedIn(db, r)
  const rows = await db.$queryRaw<{ overall: number; food: number | null; service: number | null }[]>`SELECT f.overall, f.food, f.service FROM "Feedback" f WHERE ${day}`
  const latest = await db.$queryRaw<{ id: number; orderNo: string; overall: number; comment: string; at: Date }[]>`
    SELECT f.id, o."orderNo", f.overall, f.comment, f.at FROM "Feedback" f JOIN "Order" o ON o.id = f.id WHERE ${day} AND f.comment <> '' ORDER BY f.at DESC, f.id DESC LIMIT 4`
  return {
    count: rows.length, overall: mean(rows.map((x) => x.overall)), food: mean(rows.map((x) => x.food)), service: mean(rows.map((x) => x.service)),
    spread: [5, 4, 3, 2, 1].map((stars) => ({ stars, count: rows.filter((x) => x.overall === stars).length })),
    latest: latest.map(({ at, ...x }) => ({ ...x, when: formatWhen(at) })),
  }
}

export async function dashboard(db: Tx, today: string, span: Span = 'day') {
  const weekday = (new Date(`${today}T00:00:00Z`).getUTCDay() + 6) % 7
  const from = span === 'day' ? today : span === 'week' ? addDays(today, -weekday) : `${today.slice(0, 7)}-01`
  const now = { from, to: today }
  const monthBack = (d: string) => {
    const first = addDays(`${today.slice(0, 7)}-01`, -1).slice(0, 7)
    const last = addDays(`${today.slice(0, 7)}-01`, -1)
    const same = `${first}-${d.slice(8)}`
    return same > last ? last : same
  }
  const before = span === 'month' ? { from: monthBack(from), to: monthBack(today) } : { from: addDays(from, -7), to: addDays(today, -7) }
  const trendFrom = span === 'month' ? from : addDays(today, -13)
  const days = Math.round((Date.parse(today) - Date.parse(trendFrom)) / 86_400_000) + 1
  const sold = (r: Range) => Prisma.sql`SELECT i."productId", sum(i.qty)::int AS qty, sum(i."netTotal")::float8 AS total FROM "OrderItem" i JOIN "Order" o ON o.id = i."orderId" WHERE ${confirmed(r)} GROUP BY 1`
  const [current, past, payments, hours, top, least, categories, cashiers, trendRows, types, estimate, stock, held, cancelled, feedback, [bills], later, given] = await Promise.all([
    headline(db, now), headline(db, before), moneyIn(db, now), hourly(db, now),
    db.$queryRaw<{ name: string; image: string | null; qty: number; total: number }[]>`SELECT p.name, p.image, s.qty, s.total FROM (${sold(now)}) s JOIN "Product" p ON p.id = s."productId" ORDER BY qty DESC, total DESC LIMIT 5`,
    db.$queryRaw<{ name: string; qty: number }[]>`SELECT p.name, COALESCE(s.qty, 0)::int AS qty FROM "Product" p LEFT JOIN (${sold(now)}) s ON p.id = s."productId" WHERE p.active AND p.available ORDER BY qty, COALESCE(s.total, 0), p.name LIMIT 5`,
    db.$queryRaw<{ name: string; qty: number; total: number }[]>`
      SELECT i."categoryName" AS name, sum(i.qty)::int AS qty, sum(i."netTotal")::float8 AS total FROM "OrderItem" i JOIN "Order" o ON o.id = i."orderId" WHERE ${confirmed(now)} GROUP BY 1 ORDER BY total DESC, name`,
    db.$queryRaw<{ name: string; bills: number; total: number }[]>`SELECT o."userName" AS name, count(*)::int AS bills, sum(o.total)::float8 AS total FROM "Order" o WHERE ${confirmed(now)} GROUP BY 1 ORDER BY total DESC`,
    db.order.groupBy({ by: ['invoiceDate'], where: { status: 'confirmed', compReason: null, invoiceDate: { gte: trendFrom, lte: today } }, _sum: { total: true }, _count: true }),
    db.order.groupBy({ by: ['type'], where: { status: 'confirmed', compReason: null, invoiceDate: { gte: from, lte: today } }, _count: true, _sum: { total: true } }),
    profit(db, now),
    stockList(db),
    db.order.groupBy({ by: ['status'], where: { status: { in: ['held', 'open'] } }, _count: true, _sum: { total: true } }),
    db.order.aggregate({ where: { status: 'cancelled', mergedIntoId: null, businessDate: { gte: from, lte: today } }, _count: true, _sum: { total: true } }),
    ratings(db, now),
    // The same rules as payStatus.
    db.$queryRaw<{ closed: number; refunded: number; paid: number; unpaid: number; partial: number }[]>`
      SELECT count(*)::int AS closed, (count(*) FILTER (WHERE p = 'refunded'))::int AS refunded, (count(*) FILTER (WHERE p = 'paid'))::int AS paid,
        (count(*) FILTER (WHERE p = 'unpaid'))::int AS unpaid, (count(*) FILTER (WHERE p = 'partial'))::int AS partial
      FROM (SELECT CASE WHEN o.refunded > 0 AND o.refunded = o.total THEN 'refunded' WHEN o.due = 0 THEN 'paid' WHEN o.due >= o.total - o.refunded THEN 'unpaid' ELSE 'partial' END AS p FROM "Order" o WHERE ${confirmed(now)}) x`,
    db.partyPayment.aggregate({ where: { kind: 'customer', voidedAt: null, businessDate: { gte: now.from, lte: now.to } }, _sum: { amount: true } }),
    givenSummary(db, now),
  ])
  return {
    feedback,
    today, span, from, now: current, before: past, payments, hours, top, least, categories, cashiers, profit: estimate,
    cancelled: { count: cancelled._count, total: cancelled._sum.total ?? 0 },
    trend: Array.from({ length: days }, (_, i) => {
      const date = addDays(trendFrom, i)
      const x = trendRows.find((y) => y.invoiceDate === date)
      return { date, label: dayLabel(date), total: x?._sum.total ?? 0, bills: x?._count ?? 0 }
    }),
    types: ORDER_TYPES.map((type: OrderType) => {
      const x = types.find((y) => y.type === type)
      return { type, count: x?._count ?? 0, total: x?._sum.total ?? 0 }
    }),
    lowStock: stock.filter((s) => s.low).map((s) => ({ id: s.id, name: s.name, unit: s.unit, total: s.total, lowLevel: s.lowLevel })),
    due: await db.order.aggregate({ where: { status: 'confirmed', due: { gt: 0 } }, _count: true, _sum: { due: true } }).then((x) => ({ count: x._count, total: x._sum.due ?? 0 })),
    given, bills, collected: { total: payments.reduce((a, p) => a + p.amount, 0), later: later._sum.amount ?? 0 },
    drafts: { count: held.reduce((a, h) => a + h._count, 0), total: held.reduce((a, h) => a + (h._sum.total ?? 0), 0) },
  }
}
export type Dashboard = Awaited<ReturnType<typeof dashboard>>

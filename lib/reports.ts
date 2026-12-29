import type { DB } from './db'
import { getSettings } from './settings'
import { businessDate, formatWhen } from './time'
import type { TaxGroup } from './pricing'
import { PAYMENT_METHODS, type PaymentMethod, type PrintKind } from './types'

export type DayReport = {
  date: string
  bills: number
  itemsSold: number
  subtotal: number
  discount: number
  taxable: number
  cgst: number
  sgst: number
  roundOff: number
  total: number
  payments: { method: PaymentMethod; bills: number; total: number }[]
  taxGroups: TaxGroup[]
  cancelled: { id: number; orderNo: string; total: number; reason: string; when: string }[]
  topItems: { name: string; qty: number; total: number }[]
  reprints: { id: number; orderId: number; orderNo: string; kind: PrintKind; when: string; status: string }[]
  firstInvoice: string | null
  lastInvoice: string | null
}
export type Closing = { closedAt: string; countedCash: number | null; note: string; report: DayReport }

export const today = (db: DB, now = Date.now()) => businessDate(now, getSettings(db).numbering.dayStartHour)

export function dayReport(db: DB, date: string): DayReport {
  type R = Record<string, never>
  const sums = db
    .prepare(
      `SELECT COUNT(*) bills, COALESCE(SUM(subtotal),0) subtotal, COALESCE(SUM(discount),0) discount,
         COALESCE(SUM(taxable),0) taxable, COALESCE(SUM(cgst),0) cgst, COALESCE(SUM(sgst),0) sgst,
         COALESCE(SUM(round_off),0) roundOff, COALESCE(SUM(total),0) total
       FROM orders WHERE business_date = ? AND status = 'confirmed'`,
    )
    .get(date) as Omit<DayReport, 'date'>
  const pay = db
    .prepare(
      `SELECT payment_method method, COUNT(*) bills, SUM(total) total FROM orders
       WHERE business_date = ? AND status = 'confirmed' GROUP BY payment_method`,
    )
    .all(date) as DayReport['payments']
  const items = db
    .prepare(
      `SELECT i.name || COALESCE(' - ' || i.size, '') name, SUM(i.qty) qty, SUM(i.line_total) total
       FROM order_items i JOIN orders o ON o.id = i.order_id
       WHERE o.business_date = ? AND o.status = 'confirmed'
       GROUP BY i.product_id, i.name, i.size ORDER BY qty DESC, total DESC`,
    )
    .all(date) as DayReport['topItems']
  const groups = db
    .prepare(
      `SELECT g.value ->> 'bps' bps, SUM(g.value ->> 'taxable') taxable, SUM(g.value ->> 'cgst') cgst, SUM(g.value ->> 'sgst') sgst
       FROM orders o, json_each(o.tax_groups) g
       WHERE o.business_date = ? AND o.status = 'confirmed' GROUP BY 1 ORDER BY 1`,
    )
    .all(date) as TaxGroup[]
  const cancelled = db
    .prepare(
      `SELECT id, order_no, total, cancel_reason, cancelled_at FROM orders
       WHERE business_date = ? AND status = 'cancelled' ORDER BY id`,
    )
    .all(date) as R[]
  const reprints = db
    .prepare(
      `SELECT j.id, j.order_id, j.kind, j.status, j.created_at, o.order_no FROM print_jobs j
       JOIN orders o ON o.id = j.order_id WHERE o.business_date = ? AND j.is_reprint = 1 ORDER BY j.id`,
    )
    .all(date) as R[]
  const range = db
    .prepare(
      `SELECT (SELECT invoice_no FROM orders WHERE business_date = @d ORDER BY id LIMIT 1) first,
              (SELECT invoice_no FROM orders WHERE business_date = @d ORDER BY id DESC LIMIT 1) last`,
    )
    .get({ d: date }) as { first: string | null; last: string | null }
  return {
    ...sums,
    date,
    itemsSold: items.reduce((a, i) => a + i.qty, 0),
    payments: PAYMENT_METHODS.map((m) => pay.find((p) => p.method === m) ?? { method: m, bills: 0, total: 0 }),
    taxGroups: groups,
    topItems: items,
    cancelled: cancelled.map((c) => ({
      id: c.id, orderNo: c.order_no, total: c.total, reason: c.cancel_reason, when: formatWhen(c.cancelled_at),
    })),
    reprints: reprints.map((r) => ({
      id: r.id, orderId: r.order_id, orderNo: r.order_no, kind: r.kind, status: r.status, when: formatWhen(r.created_at),
    })),
    firstInvoice: range.first,
    lastInvoice: range.last,
  }
}

/** Closing keeps a snapshot. Closing again (a late bill) adds a new one; none are overwritten. */
export function closeDay(db: DB, date: string, countedCash: number | null, note: string, now = Date.now()) {
  db.prepare(
    'INSERT INTO day_closings (business_date, closed_at, counted_cash, note, report) VALUES (?, ?, ?, ?, ?)',
  ).run(date, now, countedCash, note, JSON.stringify(dayReport(db, date)))
}

export function lastClosing(db: DB, date: string): Closing | null {
  const r = db
    .prepare('SELECT * FROM day_closings WHERE business_date = ? ORDER BY id DESC LIMIT 1')
    .get(date) as Record<string, never> | undefined
  return r
    ? { closedAt: formatWhen(r.closed_at), countedCash: r.counted_cash, note: r.note, report: JSON.parse(r.report) }
    : null
}

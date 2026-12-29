import { createHash } from 'node:crypto'
import { z } from 'zod'
import { resolveLine } from './cart'
import type { DB } from './db'
import { AppError } from './errors'
import { getMenu } from './menu'
import { calcBill } from './pricing'
import { enqueue } from './print/jobs'
import { getSettings } from './settings'
import { businessDate, financialYear, formatWhen, localDate } from './time'
import { PAYMENT_METHODS, type Order, type OrderItem } from './types'

const id = z.number().int().positive()

export const newOrderSchema = z.object({
  /** Made once per cart. Sending the same one again can never bill twice. */
  clientRef: z.string().regex(/^[0-9a-f]{32}$/),
  lines: z
    .array(
      z.object({
        productId: id,
        sizeId: id.nullable(),
        crustId: id.nullable(),
        toppingIds: z.array(id).max(30),
        note: z.string().trim().max(140),
        qty: z.number().int().min(1).max(99),
      }),
    )
    .min(1, 'The cart is empty')
    .max(100),
  discount: z.discriminatedUnion('type', [
    z.object({ type: z.literal('flat'), value: z.number().int().min(0).max(100_000_00) }),
    z.object({ type: z.literal('percent'), value: z.number().int().min(0).max(10000) }),
  ]),
  note: z.string().trim().max(200),
  payment: z.object({ method: z.enum(PAYMENT_METHODS), note: z.string().trim().max(60) }),
  /** The total the cashier saw and collected. */
  expectedTotal: z.number().int().min(0),
})
export type NewOrder = z.infer<typeof newOrderSchema>

function nextNumber(db: DB, scope: string): number {
  const row = db
    .prepare(
      `INSERT INTO counters VALUES (?, 1)
       ON CONFLICT (scope) DO UPDATE SET value = value + 1 RETURNING value`,
    )
    .get(scope) as { value: number }
  return row.value
}

/**
 * Save a confirmed bill. The bill, its numbers and its print jobs are written in
 * one transaction: either all of them exist or none do. Nothing here waits for
 * a printer.
 */
export function createOrder(db: DB, input: unknown, now = Date.now()): { order: Order; duplicate: boolean } {
  const o = newOrderSchema.parse(input)
  const { clientRef, expectedTotal, ...content } = o
  const hash = createHash('sha256').update(JSON.stringify(content)).digest('hex')

  const result = db
    .transaction(() => {
      const existing = db
        .prepare('SELECT id, payload_hash FROM orders WHERE client_ref = ?')
        .get(clientRef) as { id: number; payload_hash: string } | undefined
      if (existing) {
        const order = getOrder(db, existing.id)
        if (existing.payload_hash !== hash)
          throw new AppError(
            409,
            'ALREADY_BILLED',
            `This cart was already billed as order ${order.orderNo}. The later changes were not saved.`,
            order,
          )
        return { id: existing.id, duplicate: true }
      }

      const s = getSettings(db)
      const menu = getMenu(db)
      const lines = o.lines.map((l) => {
        const r = resolveLine(menu, l, s.tax.defaultBps)
        if (!r)
          throw new AppError(409, 'MENU_CHANGED', 'An item in this cart is no longer on the menu. Remove it and try again.')
        return r
      })
      const t = calcBill(lines.map((r) => ({ unit: r.unit, qty: r.line.qty, gstBps: r.gstBps })), o.discount, s.tax)
      if (t.total !== expectedTotal)
        throw new AppError(409, 'MENU_CHANGED', 'Prices changed since this screen was opened. Check the new total before collecting payment.')

      const date = businessDate(now, s.numbering.dayStartHour)
      const seq = nextNumber(db, `order:${date}`)
      const fy = financialYear(localDate(now))
      const invoiceSeq = nextNumber(db, `invoice:${fy}`)
      const orderId = Number(
        db
          .prepare(
            `INSERT INTO orders (client_ref, payload_hash, order_no, order_seq, invoice_no, business_date,
               created_at, subtotal, discount_type, discount_value, discount, taxable, cgst, sgst, round_off,
               total, gst_inclusive, tax_groups, payment_method, payment_note, note, shop)
             VALUES (@clientRef, @hash, @orderNo, @seq, @invoiceNo, @date, @now, @subtotal, @dType, @dValue,
               @discount, @taxable, @cgst, @sgst, @roundOff, @total, @inclusive, @groups, @method, @payNote,
               @note, @shop)`,
          )
          .run({
            clientRef,
            hash,
            seq,
            date,
            now,
            orderNo: s.numbering.orderPrefix + String(seq).padStart(3, '0'),
            invoiceNo: `${s.numbering.invoicePrefix}/${fy}/${String(invoiceSeq).padStart(6, '0')}`,
            subtotal: t.subtotal,
            dType: o.discount.type,
            dValue: o.discount.value,
            discount: t.discount,
            taxable: t.taxable,
            cgst: t.cgst,
            sgst: t.sgst,
            roundOff: t.roundOff,
            total: t.total,
            inclusive: +s.tax.inclusive,
            groups: JSON.stringify(t.groups),
            method: o.payment.method,
            payNote: o.payment.note,
            note: o.note,
            shop: JSON.stringify(s.shop),
          }).lastInsertRowid,
      )
      const item = db.prepare(
        `INSERT INTO order_items (order_id, product_id, name, size, crust, toppings, note, qty,
           base_price, unit_price, line_total, gst_bps)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      for (const r of lines)
        item.run(
          orderId, r.line.productId, r.name, r.size, r.crust && JSON.stringify(r.crust),
          JSON.stringify(r.toppings), r.line.note, r.line.qty, r.base, r.unit, r.unit * r.line.qty,
          s.tax.enabled ? r.gstBps : 0,
        )

      enqueue(db, { orderId, kind: 'kot', dedupeKey: `kot:${orderId}` }, now)
      if (s.receipt.autoPrint && s.printers.customer.type !== 'none')
        enqueue(db, { orderId, kind: 'receipt', dedupeKey: `receipt:${orderId}` }, now)
      return { id: orderId, duplicate: false }
    })
    .immediate()

  return { order: getOrder(db, result.id), duplicate: result.duplicate }
}

type Row = Record<string, never>

function toOrder(r: Row, items: OrderItem[]): Order {
  return {
    id: r.id,
    orderNo: r.order_no,
    invoiceNo: r.invoice_no,
    businessDate: r.business_date,
    createdAt: r.created_at,
    when: formatWhen(r.created_at),
    status: r.status,
    subtotal: r.subtotal,
    discountRule: { type: r.discount_type, value: r.discount_value },
    discount: r.discount,
    taxable: r.taxable,
    cgst: r.cgst,
    sgst: r.sgst,
    roundOff: r.round_off,
    total: r.total,
    gstInclusive: !!r.gst_inclusive,
    taxGroups: JSON.parse(r.tax_groups),
    paymentMethod: r.payment_method,
    paymentNote: r.payment_note,
    note: r.note,
    shop: JSON.parse(r.shop),
    cancelledAt: r.cancelled_at ? formatWhen(r.cancelled_at) : null,
    cancelReason: r.cancel_reason,
    items,
  }
}

export function getOrder(db: DB, orderId: number): Order {
  const row = db.prepare('SELECT * FROM orders WHERE id = ?').get(orderId) as Row | undefined
  if (!row) throw new AppError(404, 'NOT_FOUND', 'Bill not found.')
  const items = (db.prepare('SELECT * FROM order_items WHERE order_id = ? ORDER BY id').all(orderId) as Row[]).map(
    (i): OrderItem => ({
      id: i.id,
      productId: i.product_id,
      name: i.name,
      size: i.size,
      crust: i.crust ? JSON.parse(i.crust) : null,
      toppings: JSON.parse(i.toppings),
      note: i.note,
      qty: i.qty,
      basePrice: i.base_price,
      unitPrice: i.unit_price,
      lineTotal: i.line_total,
      gstBps: i.gst_bps,
    }),
  )
  return toOrder(row, items)
}

export type OrderFilter = { q?: string; from?: string; to?: string; status?: string; before?: number }
export type OrderSummary = Pick<
  Order,
  'id' | 'orderNo' | 'invoiceNo' | 'when' | 'status' | 'total' | 'paymentMethod' | 'businessDate'
> & { itemCount: number; kotStatus: string | null }

export function listOrders(db: DB, f: OrderFilter, limit = 50): { orders: OrderSummary[]; more: boolean } {
  const where: string[] = []
  const args: Record<string, unknown> = { limit: limit + 1 }
  if (f.q) {
    // "12" finds order 012 exactly; anything longer or non-numeric matches part of a number.
    where.push(`(o.order_no LIKE @like ESCAPE '\\' OR o.invoice_no LIKE @like ESCAPE '\\' OR o.order_seq = @seq)`)
    args.like = `%${f.q.replace(/[\\%_]/g, '\\$&')}%`
    args.seq = /^\d{1,9}$/.test(f.q) ? Number(f.q) : -1
  }
  if (f.from) (where.push('o.business_date >= @from'), (args.from = f.from))
  if (f.to) (where.push('o.business_date <= @to'), (args.to = f.to))
  if (f.status) (where.push('o.status = @status'), (args.status = f.status))
  if (f.before) (where.push('o.id < @before'), (args.before = f.before))
  const rows = db
    .prepare(
      `SELECT o.*, (SELECT SUM(qty) FROM order_items WHERE order_id = o.id) AS item_count,
         (SELECT status FROM print_jobs WHERE order_id = o.id AND kind = 'kot' ORDER BY id DESC LIMIT 1) AS kot
       FROM orders o ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY o.id DESC LIMIT @limit`,
    )
    .all(args) as Row[]
  return {
    more: rows.length > limit,
    orders: rows.slice(0, limit).map((r) => {
      const { id, orderNo, invoiceNo, when, status, total, paymentMethod, businessDate } = toOrder(r, [])
      return { id, orderNo, invoiceNo, when, status, total, paymentMethod, businessDate, itemCount: r.item_count, kotStatus: r.kot }
    }),
  }
}

export function cancelOrder(db: DB, orderId: number, reason: string, now = Date.now()): Order {
  db.transaction(() => {
    const changed = db
      .prepare(
        `UPDATE orders SET status = 'cancelled', cancelled_at = ?, cancel_reason = ?
         WHERE id = ? AND status = 'confirmed'`,
      )
      .run(now, reason, orderId).changes
    if (!changed) {
      getOrder(db, orderId) // 404 when it does not exist
      throw new AppError(409, 'ALREADY_CANCELLED', 'This bill is already cancelled.')
    }
    // Tickets that never reached a printer must not come out now.
    db.prepare(
      `UPDATE print_jobs SET status = 'cancelled' WHERE order_id = ? AND status IN ('queued','failed')`,
    ).run(orderId)
    // If the kitchen has (or may have) the ticket, tell it to stop.
    const seen = db
      .prepare(
        `SELECT 1 FROM print_jobs WHERE order_id = ? AND kind = 'kot'
         AND status IN ('printing','printed','uncertain') LIMIT 1`,
      )
      .get(orderId)
    if (seen) enqueue(db, { orderId, kind: 'cancel_kot', dedupeKey: `cancel:${orderId}` }, now)
  }).immediate()
  return getOrder(db, orderId)
}

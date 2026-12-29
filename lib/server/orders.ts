import { createHash } from 'node:crypto'
import { z } from 'zod'
import { calcDiscount, configKey, needsDiscountApproval, resolveLine, type Resolved } from '../cart'
import { AppError } from '../errors'
import { calcBill, taxInside, type TaxGroup, rupees } from '../pricing'
import type { Settings } from '../settings'
import { businessDate, financialYear, formatWhen, localDate } from '../time'
import { PAY_METHODS, type CartLine, type KotLine, type Menu, type Mod, type OrderDTO, type Part } from '../types'
import { audit, getSettings, inTx, isUniqueError, nextNumber, type Actor, type DB, type Prisma, type Tx } from './db'
import { enqueue, enqueueKot, receiptPrinter } from './jobs'
import { getMenu } from './menu'
import { consume } from './stock'

/*
 * One order from first tap to paid bill:
 *
 *   held  --send to kitchen-->  open  --bill-->  confirmed  --(same shift)-->  cancelled
 *     '-----------------bill-------------------------^      --(any time)---->  refunds
 *
 * Each item remembers how many the kitchen already knows about (sentQty). Every
 * save compares the cart with that and sends only the difference, so the same
 * code covers a first KOT, added items, removed items and a plain counter sale.
 */

const id = z.number().int().positive()
const text = (n: number) => z.string().trim().max(n)
export const refSchema = z.string().regex(/^[0-9a-f]{32}$/)

export const saveSchema = z.object({
  /** Made once per cart. Sending the same one again can never bill twice. */
  clientRef: refSchema,
  /** The version this screen last saw; 0 for a new order. Stops two tills overwriting each other. */
  version: z.number().int().min(0),
  mode: z.enum(['hold', 'kitchen', 'bill']),
  type: z.enum(['dine_in', 'takeaway', 'pickup', 'delivery']),
  tableName: text(12),
  customerId: id.nullable(),
  customerName: text(60),
  mobile: text(15),
  address: text(200),
  note: text(200),
  lines: z
    .array(
      z.object({
        itemId: id.optional(), productId: id, sizeId: id.nullable(), halfId: id.nullable(),
        modIds: z.array(id).max(40), choices: z.array(id).max(20), note: text(140), qty: z.number().int().min(1).max(99),
      }),
    )
    .min(1, 'The cart is empty')
    .max(100),
  discount: z.object({
    kind: z.enum(['none', 'percent', 'flat', 'offer', 'customer']),
    value: z.number().int().min(0).max(100_000_00),
    offerId: id.nullable(),
  }).refine((d) => d.kind !== 'percent' || d.value <= 10000, 'Discount cannot be more than 100%'),
  points: z.number().int().min(0),
  payments: z.array(z.object({ method: z.enum(PAY_METHODS as ['cash', 'upi', 'card', 'other']), amount: id, ref: text(60) })).max(20),
  /** The total the cashier saw and collected. */
  expectedTotal: z.number().int().min(0),
})
export type SaveOrder = z.infer<typeof saveSchema>

type Item = Prisma.OrderItemModel
const itemInclude = { items: { orderBy: { id: 'asc' } } } satisfies Prisma.OrderInclude

/** Which kitchen printer makes a product: its own, its category's, the parent category's, or the default. */
async function router(tx: Tx, menu: Menu) {
  const printers = await tx.printer.findMany({ where: { use: 'kitchen', active: true }, orderBy: [{ isDefault: 'desc' }, { id: 'asc' }] })
  const live = new Set(printers.map((p) => p.id))
  const fallback = printers[0]?.id ?? null
  return (productId: number): number | null => {
    const p = menu.products.find((x) => x.id === productId)
    const c = menu.categories.find((x) => x.id === p?.categoryId)
    const parent = menu.categories.find((x) => x.id === c?.parentId)
    return [p?.printerId, c?.printerId, parent?.printerId].find((x) => x && live.has(x)) ?? fallback
  }
}

type KotSource = Pick<Item, 'productId' | 'name' | 'size' | 'note' | 'unitPrice'> & { mods: unknown; parts: unknown; config: unknown }

function kotLines(i: KotSource, qty: number, route: (productId: number) => number | null): KotLine[] {
  const base = { qty, size: i.size ?? '', mods: (i.mods as Mod[]).map((m) => m.name), note: i.note, amount: i.unitPrice * Math.abs(qty) }
  if (!(i.config as CartLine).choices.length) return [{ ...base, name: i.name, parts: [], printerId: route(i.productId) }]
  // A combo is split between the kitchens that make its parts.
  return [...Map.groupBy(i.parts as Part[], (p) => route(p.productId))].map(([printerId, parts]) => ({
    ...base, name: i.name, parts: parts.map((p) => p.name), printerId,
  }))
}

async function sendKot(tx: Tx, order: { id: number; note: string; businessDate: string }, lines: KotLine[], kind: 'new' | 'change' | 'cancel') {
  const kot = await tx.kot.create({
    data: { orderId: order.id, kind, note: order.note, lines, number: await nextNumber(tx, `kot:${order.businessDate}`) },
  })
  await enqueueKot(tx, kot, lines)
}

/** The open shift, kept from closing until this bill is saved. */
async function holdShift(tx: Tx): Promise<{ id: number } | undefined> {
  return (await tx.$queryRaw<{ id: number }[]>`SELECT id FROM "Shift" WHERE "closedAt" IS NULL FOR SHARE`)[0]
}

type Allow = { discount: boolean }

/** Create or update an order. Bill, KOT, payments, stock and print jobs are saved together or not at all. */
export async function saveOrder(db: DB, input: unknown, who: Actor, allow: Allow = { discount: true }, now = Date.now()) {
  const o = saveSchema.parse(input)
  const { version: _v, ...content } = o
  const hash = createHash('sha256').update(JSON.stringify(content)).digest('hex')
  const run = () => inTx(db, (tx) => saveInTx(tx, o, hash, who, allow, now))
  let result
  try {
    result = await run()
  } catch (e) {
    // The same new order arrived twice at the same moment; the second one now finds the first.
    if (!isUniqueError(e)) throw e
    result = await run()
  }
  return { order: await getOrder(db, result.id), duplicate: result.duplicate }
}

async function saveInTx(tx: Tx, o: SaveOrder, hash: string, who: Actor, allow: Allow, now: number) {
  await tx.$queryRaw`SELECT id FROM "Order" WHERE "clientRef" = ${o.clientRef} FOR UPDATE`
  const old = await tx.order.findUnique({ where: { clientRef: o.clientRef }, include: itemInclude })
  if (old) {
    if (old.payloadHash === hash) return { id: old.id, duplicate: true }
    if (old.status === 'confirmed' || old.status === 'cancelled')
      throw new AppError(409, 'ALREADY_BILLED', `This order was already ${old.status === 'confirmed' ? 'billed' : 'cancelled'} as ${old.orderNo}. The later changes were not saved.`, { id: old.id })
    if (old.version !== o.version)
      throw new AppError(409, 'CHANGED_ELSEWHERE', `Order ${old.orderNo} was changed on another screen. Open it again to see the latest version.`)
    if (o.mode === 'hold' && old.status === 'open')
      throw new AppError(409, 'ALREADY_SENT', 'The kitchen already has this order. Send the changes to the kitchen instead.')
  }

  const s = await getSettings(tx)
  const menu = await getMenu(tx)
  const date = businessDate(now, s.numbering.dayStartHour)
  const lines = matchItems(o.lines, old?.items ?? [], menu, s)
  const customer = o.customerId ? await tx.customer.findUnique({ where: { id: o.customerId } }) : null
  if (o.customerId && !customer) throw new AppError(404, 'NOT_FOUND', 'Customer not found.')

  const subtotal = lines.reduce((a, l) => a + l.r.unit * l.r.line.qty, 0)
  const d = calcDiscount(o.discount, o.points, { subtotal, date, offers: menu.offers, customer, loyalty: s.loyalty })
  if (d.problem) throw new AppError(409, 'DISCOUNT', `${d.problem}.`)
  if (!allow.discount && needsDiscountApproval(o.discount.kind, d.bill, subtotal, s.pos.cashierMaxDiscountBps))
    throw new AppError(403, 'APPROVAL_NEEDED', `Discounts above ${s.pos.cashierMaxDiscountBps / 100}% need a manager's PIN.`)
  const t = calcBill(lines.map((l) => ({ unit: l.r.unit, qty: l.r.line.qty, gstBps: l.r.gstBps })), d.bill + d.pointsDiscount, s.tax)
  if (t.total !== o.expectedTotal)
    throw new AppError(409, 'MENU_CHANGED', 'Prices changed since this screen was opened. Check the new total before collecting payment.')

  const bill = o.mode === 'bill'
  const shift = bill ? await holdShift(tx) : null
  if (bill && !shift) throw new AppError(409, 'NO_SHIFT', 'Open the cash register before billing.')
  if (bill && o.payments.reduce((a, p) => a + p.amount, 0) !== t.total)
    throw new AppError(400, 'PAYMENTS', 'The payments do not add up to the bill total.')
  if (o.type === 'delivery' && o.mode !== 'hold' && (!o.mobile || !o.address))
    throw new AppError(400, 'DELIVERY', 'A delivery needs a mobile number and an address.')

  // Becomes 'confirmed' at the very end, together with its invoice number.
  const status = bill ? (old?.status ?? ('held' as const)) : o.mode === 'kitchen' ? ('open' as const) : ('held' as const)
  const fields = {
    payloadHash: hash, status, type: o.type, tableName: o.type === 'dine_in' ? o.tableName : '',
    customerId: customer?.id ?? null, customerName: customer?.name ?? o.customerName, mobile: customer?.mobile ?? o.mobile, address: o.address, note: o.note,
    subtotal, discountKind: o.discount.kind, discountValue: o.discount.value, offerId: o.discount.offerId, discountLabel: d.label,
    billDiscount: d.bill, points: d.points, pointsDiscount: d.pointsDiscount, discount: t.discount,
    taxable: t.taxable, cgst: t.cgst, sgst: t.sgst, roundOff: t.roundOff, total: t.total, gstInclusive: s.tax.inclusive, taxGroups: t.groups,
  }
  const order = old
    ? await tx.order.update({ where: { id: old.id }, data: { ...fields, version: { increment: 1 } } })
    : await createNumbered(tx, { ...fields, clientRef: o.clientRef, userId: who.id!, userName: who.name }, date, s, now)

  // --- items and the difference for the kitchen ---
  const route = await router(tx, menu)
  const send = o.mode !== 'hold'
  const delta: KotLine[] = []
  const kept = new Set(lines.map((l) => l.old?.id))
  for (const gone of (old?.items ?? []).filter((i) => !kept.has(i.id))) {
    if (gone.sentQty) delta.push(...kotLines(gone, -gone.sentQty, route))
    await tx.orderItem.delete({ where: { id: gone.id } })
  }
  for (const [n, { r, old: was }] of lines.entries()) {
    const { itemId: _, ...config } = r.line
    const data = {
      productId: r.line.productId, categoryId: r.categoryId, categoryName: r.categoryName, name: r.name, config, size: r.size, mods: r.mods,
      parts: r.parts, note: r.line.note, qty: r.line.qty, basePrice: r.base, unitPrice: r.unit, lineTotal: r.unit * r.line.qty,
      gstBps: s.tax.enabled ? r.gstBps : 0, hsn: r.hsn, netTotal: t.nets[n], sentQty: send ? r.line.qty : (was?.sentQty ?? 0),
    }
    if (was) await tx.orderItem.update({ where: { id: was.id }, data })
    else await tx.orderItem.create({ data: { ...data, orderId: order.id } })
    const change = r.line.qty - (was?.sentQty ?? 0)
    if (send && change) delta.push(...kotLines({ ...data, name: r.name }, change, route))
  }
  if (send && delta.length) {
    const first = !(await tx.kot.count({ where: { orderId: order.id } }))
    await sendKot(tx, order, delta, first ? 'new' : 'change')
    await tx.order.update({ where: { id: order.id }, data: { kitchenStatus: 'queued' } })
    if (delta.some((l) => l.qty < 0))
      await audit(tx, who, 'kot.reduced', `Order ${order.orderNo}: ${delta.filter((l) => l.qty < 0).map((l) => `${-l.qty} x ${l.name}`).join(', ')} removed after KOT`, { orderId: order.id })
  }

  if (bill) await confirm(tx, order, { lines: lines.map((l) => l.r), s, o, shiftId: shift!.id, who, now, date })
  return { id: order.id, duplicate: false }
}

/** Pair cart lines with the stored items they came from. A line whose choices changed counts as a new item. */
function matchItems(cart: CartLine[], items: Item[], menu: Menu, s: Settings): { r: Resolved; old?: Item }[] {
  const used = new Set<number>()
  return cart.map((line) => {
    const r = resolveLine(menu, line, { halfRule: s.pos.halfRule, defaultBps: s.tax.defaultBps })
    if (typeof r === 'string') throw new AppError(409, 'MENU_CHANGED', `${r}. Change or remove it and try again.`)
    const key = configKey(line)
    const old = items.find((i) => i.id === line.itemId && !used.has(i.id) && configKey(i.config as CartLine) === key)
    if (old) used.add(old.id)
    if (r.soldOut.length && line.qty > (old?.sentQty ?? 0)) throw new AppError(409, 'SOLD_OUT', `${r.soldOut[0]} is sold out.`)
    return { r, old }
  })
}

type NewOrder = Omit<Prisma.OrderUncheckedCreateInput, 'orderNo' | 'orderSeq' | 'businessDate'>
async function createNumbered(tx: Tx, data: NewOrder, date: string, s: Settings, now: number) {
  const seq = await nextNumber(tx, `order:${date}`)
  return tx.order.create({
    data: { ...data, businessDate: date, orderSeq: seq, orderNo: s.numbering.orderPrefix + String(seq).padStart(3, '0'), createdAt: new Date(now) },
  })
}

type Confirm = { lines: Resolved[]; s: Settings; o: SaveOrder; shiftId: number; who: Actor; now: number; date: string }

async function confirm(tx: Tx, order: Prisma.OrderModel, c: Confirm) {
  const { s, o, now, date } = c
  const fy = financialYear(localDate(now), s.numbering.yearStartMonth)
  const invoiceNo = `${s.numbering.invoicePrefix}/${fy}/${String(await nextNumber(tx, `invoice:${fy}`)).padStart(6, '0')}`
  const cost = await consume(tx, c.lines.map((r) => ({ parts: r.parts, mods: r.mods, config: r.line, qty: r.line.qty })), 'sale', {
    businessDate: date, userName: c.who.name, orderId: order.id,
  })
  await tx.payment.createMany({ data: o.payments.map((p) => ({ ...p, orderId: order.id, shiftId: c.shiftId, at: new Date(now) })) })
  let pointsEarned = 0
  if (order.customerId && s.loyalty.enabled) {
    pointsEarned = Math.floor((order.total / 10000) * s.loyalty.earnPer100)
    await movePoints(tx, order.customerId, -order.points, `Used on ${invoiceNo}`, order.id)
    await movePoints(tx, order.customerId, pointsEarned, `Earned on ${invoiceNo}`, order.id)
  }
  await tx.order.update({
    where: { id: order.id },
    data: { status: 'confirmed', invoiceNo, invoiceDate: date, confirmedAt: new Date(now), shop: s.shop, shiftId: c.shiftId, cost, pointsEarned, userId: c.who.id!, userName: c.who.name },
  })
  if (order.billDiscount && (o.discount.kind === 'percent' || o.discount.kind === 'flat'))
    await audit(tx, c.who, 'bill.discount', `Order ${order.orderNo}: ${order.discountLabel} of ${rupees(order.billDiscount)}`, { orderId: order.id })
  const printer = s.receipt.autoPrint ? await receiptPrinter(tx) : null
  if (printer) await enqueue(tx, { kind: 'receipt', printerId: printer.id, orderId: order.id, dedupeKey: `receipt:${order.id}` })
}

async function movePoints(tx: Tx, customerId: number, points: number, reason: string, orderId: number) {
  if (!points) return
  const { count } = await tx.customer.updateMany({ where: { id: customerId, points: { gte: -points } }, data: { points: { increment: points } } })
  if (!count) throw new AppError(409, 'POINTS', 'The customer no longer has enough points.')
  await tx.pointEntry.create({ data: { customerId, points, reason, orderId } })
}
/** Take back earned points, but never below zero: some may have been spent since. */
async function takeBackPoints(tx: Tx, customerId: number, points: number, reason: string, orderId: number) {
  const c = await tx.customer.findUniqueOrThrow({ where: { id: customerId } })
  await movePoints(tx, customerId, -Math.min(points, c.points), reason, orderId)
}

export const cancelSchema = z.object({ orderId: id, reason: text(140).min(3, 'Give a reason'), restock: z.boolean() })

/**
 * Cancel a held or open order, or a bill from the shift that is still running.
 * Older bills are refunded instead, so closed shifts and past days never change.
 */
export async function cancelOrder(db: DB, input: unknown, who: Actor, approvedBy: string, mayCancelBill: boolean, now = Date.now()) {
  const c = cancelSchema.parse(input)
  await inTx(db, async (tx) => {
    await tx.$queryRaw`SELECT id FROM "Order" WHERE id = ${c.orderId} FOR UPDATE`
    const order = await tx.order.findUnique({ where: { id: c.orderId }, include: { ...itemInclude, shift: true } })
    if (!order) throw new AppError(404, 'NOT_FOUND', 'Order not found.')
    if (order.status === 'cancelled') throw new AppError(409, 'ALREADY_CANCELLED', 'This order is already cancelled.')
    if (order.status !== 'held' && !mayCancelBill) throw new AppError(403, 'APPROVAL_NEEDED', "Cancelling needs a manager's PIN.")
    if (order.status === 'confirmed') {
      if (order.shift?.closedAt) throw new AppError(409, 'USE_REFUND', 'The shift for this bill is closed. Refund it instead.')
      if (order.refunded) throw new AppError(409, 'USE_REFUND', 'Part of this bill is already refunded. Refund the rest instead.')
      if (c.restock)
        await consume(tx, order.items.map(toSold), 'sale_return', {
          businessDate: businessDate(now, (await getSettings(tx)).numbering.dayStartHour), userName: who.name, orderId: order.id, note: 'Bill cancelled',
        })
      if (order.customerId) {
        await takeBackPoints(tx, order.customerId, order.pointsEarned, `Cancelled ${order.invoiceNo}`, order.id)
        await movePoints(tx, order.customerId, order.points, `Returned from ${order.invoiceNo}`, order.id)
      }
    }
    if (order.status === 'open' && !c.restock) {
      // The kitchen made it but nobody pays: the ingredients are gone all the same.
      const made = order.items.filter((i) => i.sentQty).map((i) => ({ ...toSold(i), qty: i.sentQty }))
      await consume(tx, made, 'wastage', {
        businessDate: businessDate(now, (await getSettings(tx)).numbering.dayStartHour), userName: who.name, orderId: order.id, note: `Order ${order.orderNo} cancelled`,
      })
    }
    await tx.order.update({
      where: { id: order.id },
      data: { status: 'cancelled', cancelledAt: new Date(now), cancelReason: c.reason, cancelledBy: approvedBy, version: { increment: 1 } },
    })
    // Tickets that never reached a printer must not come out now; the others get a cancel ticket.
    const jobs = await tx.printJob.findMany({ where: { orderId: order.id, kind: 'kot' } })
    await tx.printJob.updateMany({ where: { orderId: order.id, kind: { in: ['kot', 'receipt'] }, status: { in: ['queued', 'failed'] } }, data: { status: 'cancelled' } })
    const told = new Set(
      (await tx.printJob.findMany({ where: { id: { in: jobs.map((j) => j.id) }, status: { in: ['printing', 'printed', 'uncertain'] } } })).map((j) => j.printerId),
    )
    const route = await router(tx, await getMenu(tx, true))
    const lines = order.items.filter((i) => i.sentQty).flatMap((i) => kotLines(i, -i.sentQty, route)).filter((l) => told.has(l.printerId))
    if (lines.length) await sendKot(tx, { ...order, note: c.reason }, lines, 'cancel')
    await audit(tx, who, order.invoiceNo ? 'bill.cancel' : 'order.cancel', `Order ${order.orderNo} (${rupees(order.total)}) cancelled: ${c.reason}`, {
      orderId: order.id, detail: { approvedBy, stockReturned: c.restock },
    })
  })
  return getOrder(db, c.orderId)
}

const toSold = (i: Item) => ({ parts: i.parts as Part[], mods: i.mods as Mod[], config: i.config as CartLine, qty: i.qty })

export const refundSchema = z.object({
  clientRef: refSchema,
  orderId: id,
  items: z.array(z.object({ itemId: id, qty: z.number().int().min(1).max(99) })).min(1, 'Choose what to refund'),
  method: z.enum(PAY_METHODS as ['cash', 'upi', 'card', 'other']),
  reason: text(140).min(3, 'Give a reason'),
  restock: z.boolean(),
})

/** Money given back for some or all items of a bill. Counts on the day it happens. */
export async function refundOrder(db: DB, input: unknown, who: Actor, approvedBy: string, now = Date.now()) {
  const r = refundSchema.parse(input)
  await inTx(db, async (tx) => {
    await tx.$queryRaw`SELECT id FROM "Order" WHERE id = ${r.orderId} FOR UPDATE`
    if (await tx.refund.findUnique({ where: { clientRef: r.clientRef } })) return
    const order = await tx.order.findUnique({ where: { id: r.orderId }, include: { ...itemInclude, refunds: true } })
    if (!order) throw new AppError(404, 'NOT_FOUND', 'Bill not found.')
    if (order.status !== 'confirmed') throw new AppError(409, 'NOT_BILLED', 'Only paid bills can be refunded.')
    const shift = await holdShift(tx)
    if (!shift) throw new AppError(409, 'NO_SHIFT', 'Open the cash register before refunding.')

    const back = new Map<number, number>()
    for (const x of r.items) back.set(x.itemId, (back.get(x.itemId) ?? 0) + x.qty)
    const picked = [...back].map(([itemId, qty]) => {
      const item = order.items.find((i) => i.id === itemId)
      if (!item || qty > item.qty - item.refundedQty) throw new AppError(409, 'REFUND_QTY', 'That quantity was already refunded.')
      // Shares of a running total, so refunding one by one adds up to exactly the line.
      const upTo = (n: number) => Math.round((item.netTotal * n) / item.qty)
      return { item, qty, amount: upTo(item.refundedQty + qty) - upTo(item.refundedQty) }
    })
    const amount = picked.reduce((a, p) => a + p.amount, 0)
    if (amount <= 0) throw new AppError(409, 'NOTHING', 'There is nothing to pay back for these items.')

    const everything = order.items.every((i) => i.refundedQty + (back.get(i.id) ?? 0) === i.qty)
    let groups: TaxGroup[]
    if (everything) {
      // The last refund takes whatever tax is left, so the bill nets to zero to the paisa.
      const before = order.refunds.flatMap((x) => x.taxGroups as TaxGroup[])
      groups = (order.taxGroups as TaxGroup[]).map((g) => {
        const b = before.filter((x) => x.bps === g.bps)
        const left = (k: 'taxable' | 'cgst' | 'sgst') => g[k] - b.reduce((a, x) => a + x[k], 0)
        return { bps: g.bps, taxable: left('taxable'), cgst: left('cgst'), sgst: left('sgst') }
      })
    } else {
      const byRate = Map.groupBy(picked.filter((p) => p.item.gstBps), (p) => p.item.gstBps)
      groups = [...byRate].map(([bps, ps]) => taxInside(ps.reduce((a, p) => a + p.amount, 0), bps))
    }
    const cgst = groups.reduce((a, g) => a + g.cgst, 0)
    const sgst = groups.reduce((a, g) => a + g.sgst, 0)

    const s = await getSettings(tx)
    const date = businessDate(now, s.numbering.dayStartHour)
    const fy = financialYear(localDate(now), s.numbering.yearStartMonth)
    const number = `${s.numbering.refundPrefix}/${fy}/${String(await nextNumber(tx, `refund:${fy}`)).padStart(6, '0')}`
    const cost = r.restock
      ? await consume(tx, picked.map((p) => ({ ...toSold(p.item), qty: p.qty })), 'sale_return', { businessDate: date, userName: who.name, orderId: order.id, note: number })
      : 0
    const refund = await tx.refund.create({
      data: {
        orderId: order.id, clientRef: r.clientRef, number, businessDate: date, amount, cgst, sgst, taxable: amount - cgst - sgst, taxGroups: groups,
        method: r.method, reason: r.reason, restocked: r.restock, cost, shiftId: shift.id, userName: who.name, approvedBy, at: new Date(now),
        items: picked.map((p) => ({ itemId: p.item.id, name: [p.item.name, p.item.size].filter(Boolean).join(' - '), qty: p.qty, amount: p.amount })),
      },
    })
    for (const p of picked) await tx.orderItem.update({ where: { id: p.item.id }, data: { refundedQty: { increment: p.qty } } })
    await tx.order.update({ where: { id: order.id }, data: { refunded: { increment: amount } } })
    if (order.customerId && order.pointsEarned)
      await takeBackPoints(tx, order.customerId, Math.floor((order.pointsEarned * amount) / order.total), `Refund ${number}`, order.id)
    await audit(tx, who, 'bill.refund', `Order ${order.orderNo}: ${rupees(amount)} refunded (${number}): ${r.reason}`, { orderId: order.id, detail: { approvedBy, stockReturned: r.restock } })
    const printer = await receiptPrinter(tx)
    if (printer) await enqueue(tx, { kind: 'refund', printerId: printer.id, orderId: order.id, payload: { refundId: refund.id }, dedupeKey: `refund:${refund.id}` })
  })
  return getOrder(db, r.orderId)
}

export const splitSchema = z.object({
  orderId: id,
  version: z.number().int(),
  clientRef: refSchema,
  items: z.array(z.object({ itemId: id, qty: z.number().int().min(1).max(99) })).min(1, 'Choose the items for the second bill'),
})

/** Move some items of an unpaid order to a new order, to be billed separately. The kitchen is not told again. */
export async function splitOrder(db: DB, input: unknown, who: Actor, now = Date.now()) {
  const x = splitSchema.parse(input)
  const newId = await inTx(db, async (tx) => {
    await tx.$queryRaw`SELECT id FROM "Order" WHERE id = ${x.orderId} FOR UPDATE`
    const done = await tx.order.findUnique({ where: { clientRef: x.clientRef } })
    if (done) return done.id
    const order = await tx.order.findUnique({ where: { id: x.orderId }, include: itemInclude })
    if (!order || (order.status !== 'held' && order.status !== 'open')) throw new AppError(409, 'NOT_OPEN', 'Only unpaid orders can be split.')
    if (order.version !== x.version) throw new AppError(409, 'CHANGED_ELSEWHERE', 'This order was changed on another screen. Open it again.')
    const s = await getSettings(tx)
    const move = new Map<number, number>()
    for (const i of x.items) move.set(i.itemId, (move.get(i.itemId) ?? 0) + i.qty)
    const stay: Item[] = []
    const go: Item[] = []
    for (const i of order.items) {
      const qty = move.get(i.id) ?? 0
      if (qty > i.qty) throw new AppError(409, 'SPLIT_QTY', 'There are not that many to move.')
      const sent = Math.min(qty, i.sentQty)
      if (qty < i.qty) stay.push({ ...i, qty: i.qty - qty, sentQty: i.sentQty - sent })
      if (qty) go.push({ ...i, qty, sentQty: sent })
    }
    if (!stay.length || !go.length) throw new AppError(409, 'SPLIT_ALL', 'Leave at least one item on each bill.')

    const { id: _, clientRef: __, orderNo: ___, orderSeq: ____, businessDate: _____, items: ______, taxGroups: _______, shop: ________, ...common } = order
    const clean = { discountKind: 'none', discountValue: 0, offerId: null, discountLabel: '', billDiscount: 0, points: 0, pointsDiscount: 0, payloadHash: '' }
    const totals = (items: Item[]) => {
      const t = calcBill(items.map((i) => ({ unit: i.unitPrice, qty: i.qty, gstBps: i.gstBps })), 0, s.tax)
      return { nets: t.nets, fields: { subtotal: t.subtotal, discount: 0, taxable: t.taxable, cgst: t.cgst, sgst: t.sgst, roundOff: t.roundOff, total: t.total, taxGroups: t.groups } }
    }
    const a = totals(stay)
    const b = totals(go)
    const created = await createNumbered(
      tx,
      { ...common, ...clean, ...b.fields, shop: undefined, clientRef: x.clientRef, version: 1, splitFromId: order.id, userId: who.id!, userName: who.name },
      businessDate(now, s.numbering.dayStartHour), s, now,
    )
    await tx.order.update({ where: { id: order.id }, data: { ...clean, ...a.fields, version: { increment: 1 } } })
    for (const i of order.items) if (!stay.some((k) => k.id === i.id)) await tx.orderItem.delete({ where: { id: i.id } })
    for (const [n, i] of stay.entries())
      await tx.orderItem.update({ where: { id: i.id }, data: { qty: i.qty, sentQty: i.sentQty, lineTotal: i.unitPrice * i.qty, netTotal: a.nets[n] } })
    await tx.orderItem.createMany({
      data: go.map(({ id: _, ...i }, n) => ({
        ...i, orderId: created.id, lineTotal: i.unitPrice * i.qty, netTotal: b.nets[n],
        config: i.config as Prisma.InputJsonValue, mods: i.mods as Prisma.InputJsonValue, parts: i.parts as Prisma.InputJsonValue,
      })),
    })
    await audit(tx, who, 'order.split', `Order ${order.orderNo} split, new order ${created.orderNo}`, { orderId: order.id })
    return created.id
  })
  return { first: await getOrder(db, x.orderId), second: await getOrder(db, newId) }
}

const full = { ...itemInclude, payments: { orderBy: { id: 'asc' } }, refunds: { orderBy: { id: 'asc' } }, customer: true, shift: true } satisfies Prisma.OrderInclude

export async function getOrder(db: Tx, orderId: number): Promise<OrderDTO> {
  const o = await db.order.findUnique({ where: { id: orderId }, include: full })
  if (!o) throw new AppError(404, 'NOT_FOUND', 'Bill not found.')
  const when = (d: Date | null) => (d ? formatWhen(d) : null)
  return {
    ...pick(o, ['id', 'clientRef', 'version', 'orderNo', 'businessDate', 'type', 'status', 'kitchenStatus', 'tableName', 'customerName', 'mobile', 'address', 'note',
      'subtotal', 'discountLabel', 'billDiscount', 'points', 'pointsDiscount', 'discount', 'taxable', 'cgst', 'sgst', 'roundOff', 'total', 'gstInclusive',
      'invoiceNo', 'pointsEarned', 'refunded', 'userName', 'cancelReason', 'cancelledBy']),
    discountChoice: { kind: o.discountKind as 'none', value: o.discountValue, offerId: o.offerId },
    taxGroups: o.taxGroups as TaxGroup[],
    shop: o.shop as OrderDTO['shop'],
    customer: o.customer && pick(o.customer, ['id', 'name', 'mobile', 'points', 'discountBps', 'gstin']),
    createdAt: o.createdAt.toISOString(),
    createdWhen: formatWhen(o.createdAt),
    confirmedWhen: when(o.confirmedAt),
    cancelledWhen: when(o.cancelledAt),
    shiftOpen: !!o.shift && !o.shift.closedAt,
    items: o.items.map((i) => ({
      ...pick(i, ['id', 'productId', 'name', 'size', 'note', 'qty', 'sentQty', 'unitPrice', 'lineTotal', 'gstBps', 'hsn', 'netTotal', 'refundedQty']),
      config: i.config as CartLine, mods: i.mods as Mod[], parts: i.parts as Part[],
    })),
    payments: o.payments.map((p) => pick(p, ['method', 'amount', 'ref'])),
    refunds: o.refunds.map((r) => ({
      ...pick(r, ['id', 'number', 'amount', 'taxable', 'cgst', 'sgst', 'method', 'reason', 'userName']),
      items: r.items as OrderDTO['refunds'][number]['items'], when: formatWhen(r.at),
    })),
  }
}

export function pick<T extends object, K extends keyof T>(o: T, keys: K[]): Pick<T, K> {
  return Object.fromEntries(keys.map((k) => [k, o[k]])) as Pick<T, K>
}

export const listSchema = z.object({
  q: text(40).optional(),
  from: z.string().regex(/^\d{4}-\d\d-\d\d$/).optional(),
  to: z.string().regex(/^\d{4}-\d\d-\d\d$/).optional(),
  status: z.enum(['held', 'open', 'confirmed', 'cancelled', 'unpaid', 'refunded']).optional(),
  type: z.enum(['dine_in', 'takeaway', 'pickup', 'delivery']).optional(),
  customerId: id.optional(),
  before: id.optional(),
})

export async function listOrders(db: DB, input: unknown, limit = 50) {
  const f = listSchema.parse(input)
  const seq = f.q && /^\d{1,9}$/.test(f.q) ? Number(f.q) : null
  const contains = { contains: f.q?.replace(/[\\%_]/g, '\\$&'), mode: 'insensitive' as const }
  const rows = await db.order.findMany({
    where: {
      ...(f.q && {
        OR: [{ orderNo: contains }, { invoiceNo: contains }, { mobile: contains }, { customerName: contains }, { tableName: contains }, ...(seq !== null ? [{ orderSeq: seq }] : [])],
      }),
      businessDate: { gte: f.from, lte: f.to },
      ...(f.status === 'unpaid' ? { status: { in: ['held', 'open'] } } : f.status === 'refunded' ? { refunded: { gt: 0 } } : { status: f.status }),
      type: f.type, customerId: f.customerId, id: f.before ? { lt: f.before } : undefined,
    },
    include: { payments: true, items: { select: { qty: true, name: true } } },
    orderBy: { id: 'desc' },
    take: limit + 1,
  })
  return {
    more: rows.length > limit,
    orders: rows.slice(0, limit).map((o) => ({
      ...pick(o, ['id', 'orderNo', 'invoiceNo', 'type', 'status', 'kitchenStatus', 'tableName', 'customerName', 'mobile', 'total', 'refunded', 'userName']),
      when: formatWhen(o.confirmedAt ?? o.createdAt),
      minutes: Math.floor((Date.now() - o.createdAt.getTime()) / 60000),
      paidBy: [...new Set(o.payments.map((p) => p.method))],
      itemCount: o.items.reduce((a, i) => a + i.qty, 0),
      summary: o.items.map((i) => `${i.qty} x ${i.name}`).join(', '),
    })),
  }
}
export type OrderRow = Awaited<ReturnType<typeof listOrders>>['orders'][number]

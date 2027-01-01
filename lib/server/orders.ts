import { createHash } from 'node:crypto'
import { z } from 'zod'
import { calcDiscount, configKey, needsDiscountApproval, resolveLine, type Resolved } from '../cart'
import { AppError } from '../errors'
import { calcBill, taxInside, type TaxGroup, rupees } from '../pricing'
import type { Settings } from '../settings'
import { businessDate, financialYear, formatWhen, localDate } from '../time'
import { payLabel, payStatus, type PayStatus, type CartLine, type KotLine, type Menu, type Mod, type OrderDTO, type Part } from '../types'
import { ON_ACCOUNT, post, postRefund, postGiven, postSale, reverse } from './books'
import { audit, getSettings, inTx, isUniqueError, nextNumber, type Actor, type DB, type Prisma, type Tx } from './db'
import { undoCollections } from './money'
import { enqueue, enqueueKot, receiptPrinter } from './jobs'
import { getMenu } from './menu'
import { newFeedbackToken } from './feedback'
import { chooseQuote } from './quotes'
import { packagingOf } from './costing'
import { consume, costShares, type Sold } from './stock'

/*
 * One order from first tap to closed bill:
 *
 *   held  --bill-->  confirmed  --(same shift)-->  cancelled
 *                              --(any time)---->  refunds
 *
 * Confirming makes the invoice and the KOT and closes the order, paid or not. What is
 * still to be paid lives on Order.due (see dues.ts) and never opens the order again.
 * 'open' is left from before that rule: the kitchen had a KOT and there was no bill yet.
 * Nothing becomes open any more; what still is can be billed or cancelled.
 *
 * Each item remembers how many the kitchen already knows about (sentQty). Every
 * save compares the cart with that and sends only the difference, so the same
 * code covers a first KOT, added items, removed items and a plain counter sale.
 */

const id = z.number().int().positive()
const text = (n: number) => z.string().trim().max(n)
export const refSchema = z.string().regex(/^[0-9a-f]{32}$/)

const method = z.string().regex(/^[a-z0-9_]{1,20}$/)

export const saveSchema = z.object({
  /** Made once per cart. Sending the same one again can never bill twice. */
  clientRef: refSchema,
  /** The version this screen last saw; 0 for a new order. Stops two tills overwriting each other. */
  version: z.number().int().min(0),
  mode: z.enum(['hold', 'kitchen', 'bill']),
  /** Give the whole bill away. Everything on it is free, whatever else this says about discounts. */
  comp: z.object({ reason: text(40).min(1, 'Choose a reason'), note: text(140).default('') }).optional(),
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
        itemId: id.optional(), productId: id, sizeId: id.nullable(), free: z.boolean().default(false),
        modIds: z.array(id).max(40), choices: z.array(id).max(20), note: text(140), qty: z.number().int().min(1).max(99),
      }),
    )
    .min(1, 'The cart is empty')
    .max(100),
  discount: z.object({
    kind: z.enum(['none', 'percent', 'flat', 'offer', 'customer']),
    value: z.number().int().min(0).max(100_000_00),
    offerId: id.nullable(),
    /** What was typed in, for offers that need a coupon code. */
    code: text(20).optional(),
  }).refine((d) => d.kind !== 'percent' || d.value <= 10000, 'Discount cannot be more than 100%'),
  points: z.number().int().min(0),
  payments: z.array(z.object({ method: method, amount: id, ref: text(60) })).max(20),
  /** The total the cashier saw and collected. */
  expectedTotal: z.number().int().min(0),
  /** A quote the cashier picked for the bill. Left out: a random one, or the default. */
  quoteId: id.optional(),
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

type Allow = { discount: boolean; free: boolean; /** Who allowed the free items, when that is not the cashier. */ freeBy?: string }

/** Create or update an order. Bill, KOT, payments, stock and print jobs are saved together or not at all. */
export async function saveOrder(db: DB, input: unknown, who: Actor, allow: Allow = { discount: true, free: true }, now = Date.now()) {
  const sent = saveSchema.parse(input)
  const { version: _v, ...content } = sent
  // Nothing on a complimentary bill has a price, so nothing else can be taken off or paid.
  const o: SaveOrder = sent.comp ? { ...sent, lines: sent.lines.map((l) => ({ ...l, free: true })), discount: { kind: 'none', value: 0, offerId: null }, points: 0 } : sent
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
      throw new AppError(409, 'CHANGED_ELSEWHERE', `Order ${old.orderNo} was changed on another screen. Open it again to see the latest version.`, { id: old.id })
    if (o.mode === 'hold' && old.status === 'open')
      throw new AppError(409, 'ALREADY_SENT', 'The kitchen already has this order. Send the changes to the kitchen instead.')
  }
  // The KOT comes with the bill. Only orders sent before that rule can still be changed without one.
  if (o.mode === 'kitchen' && old?.status !== 'open')
    throw new AppError(409, 'BILL_FIRST', 'The KOT now prints when the order is confirmed. Reload this page, then confirm with Pay now or Pay later.')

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
  if (o.comp) {
    if (o.mode !== 'bill') throw new AppError(400, 'INVALID', 'A complimentary order is confirmed right away.')
    if (o.payments.length) throw new AppError(400, 'PAYMENTS', 'Nothing is paid for a complimentary bill.')
    if (!s.comp.reasons.includes(o.comp.reason)) throw new AppError(409, 'REASON', 'This reason is not in the list any more. Choose another.')
    if (!allow.free) throw new AppError(403, 'APPROVAL_NEEDED', "A complimentary bill needs a manager's PIN.")
  }
  const wasFree = (i?: Item) => (i && (i.config as CartLine).free ? i.qty : 0)
  if (!allow.free && lines.some((l) => l.r.line.free && l.r.line.qty > wasFree(l.old)))
    throw new AppError(403, 'APPROVAL_NEEDED', "Complimentary items need a manager's PIN.")
  const coupon = o.discount.kind === 'offer' ? await checkOffer(tx, o.discount.offerId!, o.discount.code ?? '', customer?.id ?? null, o.mode === 'bill') : ''
  const t = calcBill(lines.map((l) => ({ unit: l.r.unit, qty: l.r.line.qty, gstBps: l.r.gstBps })), d.bill + d.pointsDiscount, s.tax)
  if (t.total !== o.expectedTotal)
    throw new AppError(409, 'MENU_CHANGED', 'Prices changed since this screen was opened. Check the new total before collecting payment.')

  const bill = o.mode === 'bill'
  const shift = bill ? await holdShift(tx) : null
  if (bill && !shift) throw new AppError(409, 'NO_SHIFT', 'Open the cash register before billing.')
  if (bill && o.payments.reduce((a, p) => a + p.amount, 0) !== t.total)
    throw new AppError(400, 'PAYMENTS', 'The payments do not add up to the bill total.')
  const off = bill && o.payments.find((p) => !s.payments.some((m) => m.id === p.method && (m.active || m.id === ON_ACCOUNT)))
  if (off) throw new AppError(400, 'PAYMENTS', `${payLabel(s.payments, off.method)} is not accepted as a payment method. See Settings.`)
  if (o.type === 'delivery' && o.mode !== 'hold' && (!o.mobile || !o.address))
    throw new AppError(400, 'DELIVERY', 'A delivery needs a mobile number and an address.')

  // Becomes 'confirmed' at the very end, together with its invoice number.
  const status = bill ? (old?.status ?? ('held' as const)) : o.mode === 'kitchen' ? ('open' as const) : ('held' as const)
  const fields = {
    payloadHash: hash, status, type: o.type, tableName: o.type === 'dine_in' ? o.tableName : '',
    customerId: customer?.id ?? null, customerName: customer?.name ?? o.customerName, mobile: customer?.mobile ?? o.mobile, address: o.address, note: o.note,
    subtotal, discountKind: o.discount.kind, discountValue: o.discount.value, offerId: o.discount.offerId, couponCode: coupon, discountLabel: d.label,
    billDiscount: d.bill, points: d.points, pointsDiscount: d.pointsDiscount, discount: t.discount,
    taxable: t.taxable, cgst: t.cgst, sgst: t.sgst, roundOff: t.roundOff, total: t.total, gstInclusive: s.tax.inclusive, taxGroups: t.groups,
    // Kept from when it was allowed, also while the order is on hold.
    ...(allow.free && lines.some((l) => l.r.line.free) && { freeBy: allow.freeBy ?? who.name, freeByPin: allow.freeBy !== undefined }),
  }
  const order = old
    ? await tx.order.update({ where: { id: old.id }, data: { ...fields, version: { increment: 1 } } })
    : await createNumbered(tx, { ...fields, clientRef: o.clientRef, userId: who.id!, userName: who.name }, date, s, now)

  // --- items and the difference for the kitchen ---
  const route = await router(tx, menu)
  const send = o.mode !== 'hold'
  const delta: KotLine[] = []
  // Ingredients leave the stock with the ticket or with the bill, as set. Either way only what has not left yet.
  const takeStock = bill || (send && s.pos.stockWhen === 'kitchen')
  const used: Sold[] = []
  const unused: Sold[] = []
  const kept = new Set(lines.map((l) => l.old?.id))
  for (const gone of (old?.items ?? []).filter((i) => !kept.has(i.id))) {
    if (gone.sentQty) delta.push(...kotLines(gone, -gone.sentQty, route))
    if (gone.stockQty) unused.push({ ...toSold(gone), qty: gone.stockQty })
    await tx.orderItem.delete({ where: { id: gone.id } })
  }
  for (const [n, { r, old: was }] of lines.entries()) {
    const { itemId: _, ...config } = r.line
    const data = {
      productId: r.line.productId, categoryId: r.categoryId, categoryName: r.categoryName, name: r.name, config, size: r.size, mods: r.mods,
      parts: r.parts, note: r.line.note, qty: r.line.qty, basePrice: r.base, unitPrice: r.unit, lineTotal: r.unit * r.line.qty,
      gstBps: s.tax.enabled ? r.gstBps : 0, hsn: r.hsn, netTotal: t.nets[n], sentQty: send ? r.line.qty : (was?.sentQty ?? 0),
      freeValue: r.freeValue, stockQty: takeStock ? r.line.qty : (was?.stockQty ?? 0),
    }
    const stock = data.stockQty - (was?.stockQty ?? 0)
    if (stock) (stock > 0 ? used : unused).push({ parts: r.parts, mods: r.mods, config: r.line, qty: Math.abs(stock) })
    if (was) await tx.orderItem.update({ where: { id: was.id }, data })
    else await tx.orderItem.create({ data: { ...data, orderId: order.id } })
    const change = r.line.qty - (was?.sentQty ?? 0)
    if (send && change) delta.push(...kotLines({ ...data, name: r.name }, change, route))
  }
  if (send && delta.length) {
    const first = !(await tx.kot.count({ where: { orderId: order.id } }))
    await sendKot(tx, order, delta, first ? 'new' : 'change')
    if (delta.some((l) => l.qty < 0))
      await audit(tx, who, 'kot.reduced', `Order ${order.orderNo}: ${delta.filter((l) => l.qty < 0).map((l) => `${-l.qty} x ${l.name}`).join(', ')} removed after KOT`, { orderId: order.id })
  }

  // Same food, but the kitchen's ticket has the wrong table or note on it.
  if (o.mode === 'kitchen' && old?.status === 'open' && !delta.length && (old.note !== order.note || old.tableName !== order.tableName || old.type !== order.type)) {
    const told = new Set(old.items.filter((i) => i.sentQty).flatMap((i) => kotLines(i, i.sentQty, route)).map((l) => l.printerId))
    await sendKot(tx, order, [...told].map((printerId) => ({ qty: 0, name: 'Same food. Only the table or note is new.', size: '', mods: [], parts: [], note: '', amount: 0, printerId })), 'change')
  }

  const info = { businessDate: date, userName: who.name, orderId: order.id }
  const cost = (await consume(tx, used, 'sale', info)) - (await consume(tx, unused, 'sale_return', info))
  if (cost) await tx.order.update({ where: { id: order.id }, data: { cost: { increment: cost } } })

  if (bill) await confirm(tx, order, { lines: lines.map((l) => l.r), s, o, shiftId: shift!.id, who, now, date })
  return { id: order.id, duplicate: false }
}

/** Pair cart lines with the stored items they came from. A line whose choices changed counts as a new item. */
function matchItems(cart: CartLine[], items: Item[], menu: Menu, s: Settings): { r: Resolved; old?: Item }[] {
  const used = new Set<number>()
  return cart.map((line) => {
    const r = resolveLine(menu, line, { defaultBps: s.tax.defaultBps })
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
  // Numbers of their own, so the tax invoices stay without gaps.
  const [prefix, counter] = o.comp ? ['COMP', `comp:${fy}`] : [s.numbering.invoicePrefix, `invoice:${fy}`]
  const invoiceNo = `${prefix}/${fy}/${String(await nextNumber(tx, counter)).padStart(6, '0')}`
  await tx.payment.createMany({ data: o.payments.map((p) => ({ ...p, orderId: order.id, shiftId: c.shiftId, at: new Date(now) })) })
  const given = await keepCosts(tx, order.id)
  let pointsEarned = 0
  if (order.customerId && s.loyalty.enabled) {
    pointsEarned = Math.floor((order.total / 10000) * s.loyalty.earnPer100)
    await movePoints(tx, order.customerId, -order.points, `Used on ${invoiceNo}`, order.id)
    await movePoints(tx, order.customerId, pointsEarned, `Earned on ${invoiceNo}`, order.id)
  }
  await tx.order.update({
    where: { id: order.id },
    data: { status: 'confirmed', compReason: o.comp?.reason, compNote: o.comp?.note, invoiceNo, invoiceDate: date, confirmedAt: new Date(now), shop: s.shop, shiftId: c.shiftId, pointsEarned, userId: c.who.id!, userName: c.who.name, quote: await chooseQuote(tx, s.quotes, o.quoteId), feedbackToken: newFeedbackToken(), due: o.payments.filter((p) => p.method === ON_ACCOUNT).reduce((a, p) => a + p.amount, 0) },
  })
  await postSale(tx, { ...order, invoiceNo }, o.payments, date, c.who.name, now)
  if (s.comp.ledger === 'expense') await postGiven(tx, { id: order.id, invoiceNo }, given, o.comp?.reason ?? 'single items', date, c.who.name, now)
  if (order.billDiscount && (o.discount.kind === 'percent' || o.discount.kind === 'flat'))
    await audit(tx, c.who, 'bill.discount', `Order ${order.orderNo}: ${order.discountLabel} of ${rupees(order.billDiscount)}`, { orderId: order.id })
  const free = c.lines.filter((l) => l.freeValue)
  if (free.length)
    await audit(tx, c.who, 'bill.free', `Order ${order.orderNo}: ${o.comp ? `complimentary bill (${[o.comp.reason, o.comp.note].filter(Boolean).join(': ')}), ` : 'complimentary '}${free.map((l) => `${l.line.qty} x ${l.name}`).join(', ')}, worth ${rupees(free.reduce((a, l) => a + l.freeValue * l.line.qty, 0))}, approved by ${order.freeBy || c.who.name}`, { orderId: order.id })
  const printer = s.receipt.autoPrint ? await receiptPrinter(tx) : null
  if (printer) await enqueue(tx, { kind: 'receipt', printerId: printer.id, orderId: order.id, dedupeKey: `receipt:${order.id}` })
}

/**
 * What each line cost, as it is now. Returns the part of it that is given away. Kept with the bill, so later prices, recipes and
 * purchases never change what an old bill earned.
 */
async function keepCosts(tx: Tx, orderId: number) {
  const { cost, items } = await tx.order.findUniqueOrThrow({ where: { id: orderId }, include: itemInclude })
  const shares = await costShares(tx, items.map(toSold), cost)
  const extra = await packagingOf(tx, items.map((i) => ({ productId: i.productId, sizeId: (i.config as CartLine).sizeId })))
  const given = { ingredients: 0, packaging: 0 }
  for (const [n, i] of items.entries()) {
    await tx.orderItem.update({ where: { id: i.id }, data: { cost: shares[n], packCost: extra[n].packaging * i.qty, otherCost: extra[n].other * i.qty } })
    if (i.freeValue) (given.ingredients += shares[n]), (given.packaging += (extra[n].packaging + extra[n].other) * i.qty)
  }
  return given
}

/** Usage limits and codes. A paid bill holds the offer until it is saved, so the last use cannot be given twice. */
async function checkOffer(tx: Tx, offerId: number, code: string, customerId: number | null, bill: boolean): Promise<string> {
  if (bill) await tx.$queryRaw`SELECT id FROM "Offer" WHERE id = ${offerId} FOR UPDATE`
  const o = await tx.offer.findUniqueOrThrow({ where: { id: offerId } })
  if (o.code && o.code !== code.toUpperCase()) throw new AppError(409, 'DISCOUNT', 'This coupon code is not right.')
  const problem = await offerUsedUp(tx, o, customerId)
  if (problem) throw new AppError(409, 'DISCOUNT', problem)
  return o.code ?? ''
}
export async function offerUsedUp(tx: Tx, o: { id: number; maxUses: number | null; maxPerCustomer: number | null }, customerId: number | null): Promise<string | null> {
  const uses = (customer?: number) => tx.order.count({ where: { offerId: o.id, status: 'confirmed', customerId: customer } })
  if (o.maxUses !== null && (await uses()) >= o.maxUses) return 'This offer has been used up.'
  if (o.maxPerCustomer !== null) {
    if (!customerId) return 'Add the customer first: this offer is limited per customer.'
    if ((await uses(customerId)) >= o.maxPerCustomer) return 'This customer has already used this offer.'
  }
  return null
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
  await inTx(db, (tx) => cancelIn(tx, c, who, approvedBy, mayCancelBill, now))
  return getOrder(db, c.orderId)
}

async function cancelIn(tx: Tx, c: z.infer<typeof cancelSchema>, who: Actor, approvedBy: string, mayCancelBill: boolean, now: number) {
  await tx.$queryRaw`SELECT id FROM "Order" WHERE id = ${c.orderId} FOR UPDATE`
  const order = await tx.order.findUnique({ where: { id: c.orderId }, include: { ...itemInclude, shift: true } })
  if (!order) throw new AppError(404, 'NOT_FOUND', 'Order not found.')
  if (order.status === 'cancelled') throw new AppError(409, 'ALREADY_CANCELLED', 'This order is already cancelled.')
  if (order.status !== 'held' && !mayCancelBill) throw new AppError(403, 'APPROVAL_NEEDED', "Cancelling needs a manager's PIN.")
  const s = await getSettings(tx)
  const info = { businessDate: businessDate(now, s.numbering.dayStartHour), userName: who.name, orderId: order.id }
  if (order.status === 'confirmed') {
    if (order.shift?.closedAt) throw new AppError(409, 'USE_REFUND', 'The shift for this bill is closed. Refund it instead.')
    if (order.refunded) throw new AppError(409, 'USE_REFUND', 'Part of this bill is already refunded. Refund the rest instead.')
    if (c.restock)
      await consume(tx, order.items.map(toSold), 'sale_return', { ...info, note: 'Bill cancelled' })
    if (order.customerId) {
      await takeBackPoints(tx, order.customerId, order.pointsEarned, `Cancelled ${order.invoiceNo}`, order.id)
      await movePoints(tx, order.customerId, order.points, `Returned from ${order.invoiceNo}`, order.id)
    }
    await undoCollections(tx, order.id, { date: info.businessDate, user: who.name, now })
    await reverse(tx, { source: `sale:${order.id}` }, { date: info.businessDate, memo: `Bill ${order.invoiceNo} cancelled: ${c.reason}`, user: who.name })
    await reverse(tx, { source: `given:${order.id}` }, { date: info.businessDate, memo: `Complimentary on ${order.invoiceNo} cancelled: ${c.reason}`, user: who.name })
  }
  if (order.status === 'open') {
    const note = `Order ${order.orderNo} cancelled`
    await consume(tx, order.items.map((i) => ({ ...toSold(i), qty: i.stockQty })), 'sale_return', { ...info, note })
    // The kitchen made it but nobody pays: the ingredients are gone all the same.
    if (!c.restock) await consume(tx, order.items.map((i) => ({ ...toSold(i), qty: i.sentQty })), 'wastage', { ...info, note })
  }
  await tx.order.update({
    where: { id: order.id },
    data: { status: 'cancelled', due: 0, cancelledAt: new Date(now), cancelReason: c.reason, cancelledBy: approvedBy, version: { increment: 1 } },
  })
  // Tickets that never reached a printer must not come out now; the others get a cancel ticket.
  const jobs = await tx.printJob.findMany({ where: { orderId: order.id, kind: 'kot' } })
  await tx.printJob.updateMany({ where: { orderId: order.id, kind: { in: ['kot', 'receipt', 'payment'] }, status: { in: ['queued', 'failed'] } }, data: { status: 'cancelled' } })
  const told = new Set(
    (await tx.printJob.findMany({ where: { id: { in: jobs.map((j) => j.id) }, status: { in: ['printing', 'printed', 'uncertain'] } } })).map((j) => j.printerId),
  )
  const route = await router(tx, await getMenu(tx, true))
  const lines = order.items.filter((i) => i.sentQty).flatMap((i) => kotLines(i, -i.sentQty, route)).filter((l) => told.has(l.printerId))
  if (lines.length) await sendKot(tx, { ...order, note: c.reason }, lines, 'cancel')
  if (order.status === 'confirmed' && s.cancelSlip.autoPrint) {
    const printer = await receiptPrinter(tx)
    if (printer) await enqueue(tx, { kind: 'cancel', printerId: printer.id, orderId: order.id, dedupeKey: `cancel:${order.id}` })
  }
  await audit(tx, who, order.invoiceNo ? 'bill.cancel' : 'order.cancel', `Order ${order.orderNo} (${rupees(order.total)}) cancelled: ${c.reason}`, {
    orderId: order.id, detail: { approvedBy, stockReturned: c.restock },
  })
}

/**
 * Take a bill out of the lists. It is cancelled first, by the same rules, so stock, points,
 * accounts and the drawer are right. The row stays, because every bill number must be explained.
 */
export async function deleteOrder(db: DB, input: unknown, who: Actor, now = Date.now()) {
  const c = cancelSchema.parse(input)
  await inTx(db, async (tx) => {
    await tx.$queryRaw`SELECT id FROM "Order" WHERE id = ${c.orderId} FOR UPDATE`
    const o = await tx.order.findUnique({ where: { id: c.orderId }, include: { shift: true } })
    if (!o) throw new AppError(404, 'NOT_FOUND', 'Order not found.')
    if (o.deletedAt) throw new AppError(409, 'ALREADY_DELETED', 'This bill is already deleted.')
    // A free bill has nothing to refund, so once its register is closed it is only hidden.
    const paidBack = o.status === 'confirmed' && o.refunded === o.total && (o.total > 0 || !!o.shift?.closedAt)
    if (o.status !== 'cancelled' && !paidBack) {
      if (o.status === 'confirmed' && (o.shift?.closedAt || o.refunded))
        throw new AppError(409, 'REFUND_FIRST', `${o.refunded ? 'Part of this bill is refunded already' : 'The cash register was closed after this bill'}. Refund all of it first, then delete it.`)
      await cancelIn(tx, c, who, who.name, true, now)
    }
    await tx.order.update({ where: { id: o.id }, data: { deletedAt: new Date(now), deletedBy: who.name, version: { increment: 1 } } })
    await tx.invoiceLink.updateMany({ where: { orderId: o.id, revokedAt: null }, data: { revokedAt: new Date(now) } })
    await audit(tx, who, 'bill.delete', `${o.invoiceNo ? `Bill ${o.invoiceNo}` : `Order ${o.orderNo}`} (${rupees(o.total)}) deleted: ${c.reason}`, { orderId: o.id })
  })
}

const toSold = (i: Item): Sold => ({ parts: i.parts as Part[], mods: i.mods as Mod[], config: i.config as CartLine, qty: i.qty })

export const refundSchema = z.object({
  clientRef: refSchema,
  orderId: id,
  items: z.array(z.object({ itemId: id, qty: z.number().int().min(1).max(99) })).min(1, 'Choose what to refund'),
  method: method,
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
    if (order.status !== 'confirmed') throw new AppError(409, 'NOT_BILLED', 'Only finished bills can be refunded.')
    if (order.compReason) throw new AppError(409, 'NOTHING_PAID', 'Nothing was paid for this complimentary bill, so there is nothing to refund.')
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
    if (!s.payments.some((m) => m.id === r.method)) throw new AppError(400, 'PAYMENTS', 'Unknown payment method.')
    // What is still owed goes down first. Only money that came in can be paid back.
    const offDue = Math.min(amount, order.due)
    if (r.method === ON_ACCOUNT && amount > offDue && !order.customerId) throw new AppError(400, 'WHO_OWES', 'This bill has no customer whose account could be credited.')
    const fy = financialYear(localDate(now), s.numbering.yearStartMonth)
    const number = `${s.numbering.refundPrefix}/${fy}/${String(await nextNumber(tx, `refund:${fy}`)).padStart(6, '0')}`
    const cost = r.restock
      ? await consume(tx, picked.map((p) => ({ ...toSold(p.item), qty: p.qty })), 'sale_return', { businessDate: date, userName: who.name, orderId: order.id, note: number })
      : 0
    const refund = await tx.refund.create({
      data: {
        orderId: order.id, clientRef: r.clientRef, number, businessDate: date, amount, cgst, sgst, taxable: amount - cgst - sgst, taxGroups: groups,
        method: r.method, offDue, reason: r.reason, restocked: r.restock, cost, shiftId: shift.id, userName: who.name, approvedBy, at: new Date(now),
        items: picked.map((p) => ({ itemId: p.item.id, name: [p.item.name, p.item.size].filter(Boolean).join(' - '), qty: p.qty, amount: p.amount })),
      },
    })
    await postRefund(tx, refund, order.customerId, now)
    for (const p of picked) await tx.orderItem.update({ where: { id: p.item.id }, data: { refundedQty: { increment: p.qty } } })
    await tx.order.update({ where: { id: order.id }, data: { refunded: { increment: amount }, due: { decrement: offDue } } })
    if (order.customerId && order.pointsEarned)
      await takeBackPoints(tx, order.customerId, Math.floor((order.pointsEarned * amount) / order.total), `Refund ${number}`, order.id)
    await audit(tx, who, 'bill.refund', `Order ${order.orderNo}: ${rupees(amount)} refunded (${number}): ${r.reason}`, { orderId: order.id, detail: { approvedBy, stockReturned: r.restock } })
    const printer = s.refundSlip.autoPrint ? await receiptPrinter(tx) : null
    if (printer) await enqueue(tx, { kind: 'refund', printerId: printer.id, orderId: order.id, payload: { refundId: refund.id }, dedupeKey: `refund:${refund.id}` })
  })
  return getOrder(db, r.orderId)
}

export const attachSchema = z.object({ orderId: id, customerId: id })

/**
 * Say whose bill it was after it is paid. The bill, its amounts and its payments stay
 * as they are; it only joins the customer's history (and earns points if those are on).
 */
export async function attachCustomer(db: DB, input: unknown, who: Actor) {
  const x = attachSchema.parse(input)
  await inTx(db, async (tx) => {
    await tx.$queryRaw`SELECT id FROM "Order" WHERE id = ${x.orderId} FOR UPDATE`
    const order = await tx.order.findUnique({ where: { id: x.orderId }, include: { payments: true } })
    if (!order || order.status !== 'confirmed') throw new AppError(409, 'NOT_BILLED', 'Only finished bills can be linked to a customer here.')
    // Who it was given to is part of what was approved.
    if (order.compReason) throw new AppError(409, 'FIXED', 'A complimentary bill cannot be changed after it was made.')
    const customer = await tx.customer.findUnique({ where: { id: x.customerId } })
    if (!customer?.active) throw new AppError(404, 'NOT_FOUND', 'Customer not found.')
    if (order.customerId === customer.id) return
    if (order.customerId) {
      // The wrong person was picked. Points used and money owed belong to them, so those bills stay.
      if (order.points || order.refunded || order.payments.some((p) => p.method === ON_ACCOUNT)) throw new AppError(409, 'FIXED', 'This bill used the customer\'s points or account, so it cannot move to someone else.')
      if (order.pointsEarned) await takeBackPoints(tx, order.customerId, order.pointsEarned, `${order.invoiceNo} belongs to someone else`, order.id)
    }
    const s = await getSettings(tx)
    const pointsEarned = s.loyalty.enabled && !order.refunded ? Math.floor((order.total / 10000) * s.loyalty.earnPer100) : 0
    await tx.order.update({ where: { id: order.id }, data: { customerId: customer.id, customerName: customer.name, mobile: customer.mobile, pointsEarned } })
    await movePoints(tx, customer.id, pointsEarned, `Earned on ${order.invoiceNo}`, order.id)
    // What nobody in particular owed is now owed by this customer.
    if (order.due)
      await post(tx, {
        date: businessDate(Date.now(), s.numbering.dayStartHour), kind: 'sale', source: `owner:${order.id}`, memo: `Bill ${order.invoiceNo} belongs to ${customer.name}`, user: who.name,
        sides: [{ account: 'receivable', amount: order.due, customerId: customer.id }, { account: 'receivable', amount: -order.due }],
      })
    await audit(tx, who, 'bill.customer', `Order ${order.orderNo} linked to ${customer.name}`, { orderId: order.id })
  })
  return getOrder(db, x.orderId)
}

const NO_DISCOUNT = { discountKind: 'none', discountValue: 0, offerId: null, couponCode: '', discountLabel: '', billDiscount: 0, points: 0, pointsDiscount: 0, payloadHash: '' }
/** Totals of an unpaid order whose items were moved around. */
function totals(items: Item[], s: Settings) {
  const t = calcBill(items.map((i) => ({ unit: i.unitPrice, qty: i.qty, gstBps: i.gstBps })), 0, s.tax)
  return { nets: t.nets, fields: { subtotal: t.subtotal, discount: 0, taxable: t.taxable, cgst: t.cgst, sgst: t.sgst, roundOff: t.roundOff, total: t.total, taxGroups: t.groups } }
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
      if (qty < i.qty) stay.push({ ...i, qty: i.qty - qty, sentQty: i.sentQty - sent, stockQty: i.stockQty - Math.min(qty, i.stockQty) })
      if (qty) go.push({ ...i, qty, sentQty: sent, stockQty: Math.min(qty, i.stockQty) })
    }
    if (!stay.length || !go.length) throw new AppError(409, 'SPLIT_ALL', 'Leave at least one item on each bill.')

    const { id: _, clientRef: __, orderNo: ___, orderSeq: ____, businessDate: _____, items: ______, taxGroups: _______, shop: ________, ...common } = order
    const a = totals(stay, s)
    const b = totals(go, s)
    const created = await createNumbered(
      tx,
      { ...common, ...NO_DISCOUNT, ...b.fields, cost: 0, shop: undefined, clientRef: x.clientRef, version: 1, splitFromId: order.id, userId: who.id!, userName: who.name },
      businessDate(now, s.numbering.dayStartHour), s, now,
    )
    await tx.order.update({ where: { id: order.id }, data: { ...NO_DISCOUNT, ...a.fields, version: { increment: 1 } } })
    for (const i of order.items) if (!stay.some((k) => k.id === i.id)) await tx.orderItem.delete({ where: { id: i.id } })
    for (const [n, i] of stay.entries())
      await tx.orderItem.update({ where: { id: i.id }, data: { qty: i.qty, sentQty: i.sentQty, stockQty: i.stockQty, lineTotal: i.unitPrice * i.qty, netTotal: a.nets[n] } })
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

export const mergeSchema = z.object({ orderId: id, version: z.number().int(), otherId: id }).refine((m) => m.orderId !== m.otherId, 'Choose another order')

/** Move everything from one unpaid order to another, so they are paid as one bill. The emptied order is closed. */
export async function mergeOrders(db: DB, input: unknown, who: Actor, now = Date.now()) {
  const m = mergeSchema.parse(input)
  await inTx(db, async (tx) => {
    // Always the lower number first, so two people joining the same orders cannot block each other.
    await tx.$queryRaw`SELECT id FROM "Order" WHERE id IN (${m.orderId}, ${m.otherId}) ORDER BY id FOR UPDATE`
    const both = await tx.order.findMany({ where: { id: { in: [m.orderId, m.otherId] } }, include: itemInclude })
    const order = both.find((o) => o.id === m.orderId)
    const other = both.find((o) => o.id === m.otherId)
    if (order && other?.mergedIntoId === order.id) return // the button was pressed twice
    if (!order || !other || both.some((o) => o.status !== 'held' && o.status !== 'open')) throw new AppError(409, 'NOT_OPEN', 'Only unpaid orders can be joined.')
    if (order.version !== m.version) throw new AppError(409, 'CHANGED_ELSEWHERE', 'This order was changed on another screen. Open it again.')
    const s = await getSettings(tx)
    const items = [...order.items, ...other.items]
    const t = totals(items, s)
    const sent = other.items.filter((i) => i.sentQty)
    await tx.orderItem.updateMany({ where: { orderId: other.id }, data: { orderId: order.id } })
    for (const [n, i] of items.entries()) if (i.netTotal !== t.nets[n]) await tx.orderItem.update({ where: { id: i.id }, data: { netTotal: t.nets[n] } })
    await tx.order.update({
      where: { id: order.id },
      data: {
        ...NO_DISCOUNT, ...t.fields, version: { increment: 1 }, cost: { increment: other.cost },
        status: both.some((o) => o.status === 'open') ? 'open' : 'held',
        ...(!order.freeBy && { freeBy: other.freeBy, freeByPin: other.freeByPin }),
        note: [order.note, other.note].filter(Boolean).join('; ').slice(0, 200),
        ...(!order.customerId && other.customerId && { customerId: other.customerId, customerName: other.customerName, mobile: other.mobile, address: order.address || other.address }),
      },
    })
    await tx.order.update({
      where: { id: other.id },
      data: {
        ...NO_DISCOUNT, ...totals([], s).fields, cost: 0, status: 'cancelled', mergedIntoId: order.id, version: { increment: 1 },
        cancelledAt: new Date(now), cancelReason: `Joined with order ${order.orderNo}`, cancelledBy: who.name,
      },
    })
    if (sent.length) {
      // The kitchen holds tickets with the old number.
      const route = await router(tx, await getMenu(tx, true))
      const told = new Set(sent.flatMap((i) => kotLines(i, i.sentQty, route)).map((l) => l.printerId))
      const name = `Order ${other.orderNo} is now part of order ${order.orderNo}`
      await sendKot(tx, order, [...told].map((printerId) => ({ qty: 0, name, size: '', mods: [], parts: [], note: '', amount: 0, printerId })), 'change')
    }
    await audit(tx, who, 'order.merge', `Order ${other.orderNo} joined with order ${order.orderNo}`, { orderId: order.id })
  })
  return getOrder(db, m.orderId)
}

const full = { ...itemInclude, payments: { orderBy: { id: 'asc' } }, refunds: { orderBy: { id: 'asc' } }, customer: true, shift: true, duePaid: { include: { payment: true }, orderBy: { id: 'asc' } } } satisfies Prisma.OrderInclude

export async function getOrder(db: Tx, orderId: number): Promise<OrderDTO> {
  const o = await db.order.findUnique({ where: { id: orderId }, include: full })
  if (!o) throw new AppError(404, 'NOT_FOUND', 'Bill not found.')
  const when = (d: Date | null) => (d ? formatWhen(d) : null)
  return {
    ...pick(o, ['id', 'clientRef', 'version', 'orderNo', 'businessDate', 'type', 'status', 'tableName', 'customerName', 'mobile', 'address', 'note',
      'subtotal', 'discountLabel', 'billDiscount', 'points', 'pointsDiscount', 'discount', 'taxable', 'cgst', 'sgst', 'roundOff', 'total', 'gstInclusive',
      'invoiceNo', 'pointsEarned', 'refunded', 'due', 'compReason', 'compNote', 'freeBy', 'userName', 'cancelReason', 'cancelledBy', 'couponCode', 'mergedIntoId', 'quote']),
    discountChoice: { kind: o.discountKind as 'none', value: o.discountValue, offerId: o.offerId, ...(o.couponCode && { code: o.couponCode }) },
    taxGroups: o.taxGroups as TaxGroup[],
    shop: o.shop as OrderDTO['shop'],
    customer: o.customer && pick(o.customer, ['id', 'name', 'mobile', 'points', 'discountBps', 'gstin', 'birthday']),
    createdAt: o.createdAt.toISOString(),
    createdWhen: formatWhen(o.createdAt),
    confirmedWhen: when(o.confirmedAt),
    cancelledWhen: when(o.cancelledAt), deletedWhen: when(o.deletedAt), deletedBy: o.deletedBy,
    worth: o.items.reduce((a, i) => a + i.freeValue * i.qty, 0),
    shiftOpen: !!o.shift && !o.shift.closedAt,
    items: o.items.map((i) => ({
      ...pick(i, ['id', 'productId', 'name', 'size', 'note', 'qty', 'sentQty', 'unitPrice', 'freeValue', 'lineTotal', 'gstBps', 'hsn', 'netTotal', 'refundedQty']),
      config: i.config as CartLine, mods: i.mods as Mod[], parts: i.parts as Part[],
    })),
    payments: o.payments.map((p) => pick(p, ['method', 'amount', 'ref'])),
    // On a cancelled bill, what was given back together with it.
    collected: o.duePaid.filter((d) => !d.payment.voidedAt || d.payment.voidedAt.getTime() === o.cancelledAt?.getTime()).map((d) => ({ id: d.paymentId, ref: d.payment.clientRef.slice(0, 32), method: d.payment.method, amount: d.amount, when: formatWhen(d.payment.at), user: d.payment.userName, note: d.payment.note })),
    refunds: o.refunds.map((r) => ({
      ...pick(r, ['id', 'number', 'amount', 'taxable', 'cgst', 'sgst', 'method', 'offDue', 'reason', 'userName']),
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
  /** Whether the order is closed. */
  status: z.enum(['draft', 'closed', 'cancelled', 'deleted']).optional(),
  /** Whether its bill is paid. */
  pay: z.enum(['paid', 'partial', 'unpaid', 'refunded', 'free']).optional(),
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
      deletedAt: f.status === 'deleted' ? { not: null } : null,
      ...(f.q && {
        OR: [{ orderNo: contains }, { invoiceNo: contains }, { mobile: contains }, { customerName: contains }, { tableName: contains }, ...(seq !== null ? [{ orderSeq: seq }] : [])],
      }),
      businessDate: { gte: f.from, lte: f.to },
...(f.status && f.status !== 'deleted' && { status: f.status === 'draft' ? { in: ['held', 'open'] } : f.status === 'closed' ? 'confirmed' : 'cancelled' }),
      ...(f.pay && { AND: await paidAs(db, f.pay) }),
      type: f.type, customerId: f.customerId, id: f.before ? { lt: f.before } : undefined,
    },
    include: { payments: true, duePaid: { where: { payment: { voidedAt: null } }, include: { payment: { select: { method: true } } } }, items: { select: { qty: true, name: true, freeValue: true } } },
    orderBy: { id: 'desc' },
    take: limit + 1,
  })
  return {
    more: rows.length > limit,
    orders: rows.slice(0, limit).map((o) => ({
      ...pick(o, ['id', 'orderNo', 'invoiceNo', 'type', 'status', 'tableName', 'customerName', 'mobile', 'total', 'refunded', 'due', 'compReason', 'userName', 'mergedIntoId']),
      worth: o.items.reduce((a, i) => a + i.freeValue * i.qty, 0),
      deleted: !!o.deletedAt,
      when: formatWhen(o.confirmedAt ?? o.createdAt),
      minutes: Math.floor((Date.now() - o.createdAt.getTime()) / 60000),
      paidBy: [...new Set([...o.payments.filter((p) => p.method !== ON_ACCOUNT).map((p) => p.method), ...o.duePaid.map((d) => d.payment.method)])],
      itemCount: o.items.reduce((a, i) => a + i.qty, 0),
      summary: o.items.map((i) => `${i.qty} x ${i.name}`).join(', '),
    })),
  }
}
export type OrderRow = Awaited<ReturnType<typeof listOrders>>['orders'][number]

/** Bills by payment status, the same as payStatus says. Few are open at a time. */
async function paidAs(db: Tx, pay: PayStatus): Promise<Prisma.OrderWhereInput> {
  const back = { refunded: { gt: 0, equals: db.order.fields.total } }
  if (pay === 'refunded') return { status: 'confirmed', ...back }
  if (pay === 'paid') return { status: 'confirmed', due: 0, compReason: null, NOT: back }
  if (pay === 'free') return { status: 'confirmed', compReason: { not: null } }
  const open = await db.order.findMany({ where: { status: 'confirmed', due: { gt: 0 } }, select: { id: true, status: true, total: true, refunded: true, due: true } })
  return { id: { in: open.filter((o) => payStatus(o) === pay).map((o) => o.id) } }
}

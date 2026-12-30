import { AppError } from '../errors'
import { rupees } from '../pricing'
import { addDays, businessDate, formatWhen } from '../time'
import { checkOpen, ON_ACCOUNT, owed, paidFrom, post, receivedInto, reverse, type Side } from './books'
import { audit, getSettings, inTx, isUniqueError, type Actor, type DB, type Tx } from './db'
import { enough, lockShift, saveExpense } from './register'
import { applyMoves, recordPurchase, type PurchaseInput } from './stock'

/*
 * Money between the restaurant and its suppliers, customers and staff, and card or
 * UPI money arriving in the bank. Each payment posts to the books, and cash taken
 * from the drawer counts towards the cash expected at closing.
 */

export type PartyKind = 'supplier' | 'customer' | 'salary' | 'advance' | 'settlement'
export type PaymentInput = {
  clientRef: string
  kind: PartyKind
  date: string | null
  amount: number
  charges?: number
  method: string
  fromDrawer: boolean
  customerId?: number | null
  supplierId?: number | null
  employeeId?: number | null
  purchaseId?: number | null
  payslipId?: number | null
  /** The bill this money is for, already locked. Without it, a customer's oldest open bills are settled first. */
  bill?: { id: number; invoiceNo: string | null; due: number }
  note: string
}
const WHAT: Record<PartyKind, string> = { supplier: 'Paid to', customer: 'Received from', salary: 'Salary paid to', advance: 'Advance to', settlement: 'Bank received' }

export async function savePayment(tx: Tx, x: PaymentInput, who: Actor, now: number) {
  const s = await getSettings(tx)
  const today = businessDate(now, s.numbering.dayStartHour)
  if (x.method === ON_ACCOUNT || !s.payments.some((m) => m.id === x.method)) throw new AppError(400, 'PAYMENTS', 'Unknown payment method.')
  if (x.kind === 'settlement' && x.method === 'cash') throw new AppError(400, 'PAYMENTS', 'Cash is taken to the bank with a withdrawal on the cash register.')
  const shift = x.method === 'cash' && x.fromDrawer ? await lockShift(tx) : null
  const date = shift ? today : (x.date ?? today)
  if (date > today) throw new AppError(400, 'FUTURE', 'The date is in the future.')
  checkOpen(s, date)
  if (shift && x.kind !== 'customer') await enough(tx, shift, x.amount)

  const charges = x.charges ?? 0
  const ids = { customerId: x.customerId ?? null, supplierId: x.supplierId ?? null, employeeId: x.employeeId ?? null }
  const name =
    (x.bill && `bill ${x.bill.invoiceNo}`) ||
    (x.kind === 'customer' && (await tx.customer.findUnique({ where: { id: ids.customerId ?? 0 } }))?.name) ||
    (x.kind === 'supplier' && ((await tx.supplier.findUnique({ where: { id: ids.supplierId ?? 0 } }))?.name || (x.purchaseId && 'a supplier'))) ||
    ((x.kind === 'salary' || x.kind === 'advance') && (await tx.employee.findUnique({ where: { id: ids.employeeId ?? 0 } }))?.name) ||
    (x.kind === 'settlement' && s.payments.find((m) => m.id === x.method)!.label)
  if (!name) throw new AppError(400, 'WHO', 'Choose who the money is from or for.')

  // One at a time per person, so two screens cannot both collect the same debt.
  if (x.kind !== 'settlement' && !x.bill) await tx.$executeRaw`SELECT pg_advisory_xact_lock(740193, ${ids.customerId ?? ids.supplierId ?? ids.employeeId ?? 0}::int)`
  let bills: { id: number; due: number }[] = x.bill ? [x.bill] : []
  if (x.kind === 'customer') {
    // Locked, so the same bill cannot be paid on its own page at the same moment.
    if (!x.bill) bills = await tx.$queryRaw<{ id: number; due: number }[]>`SELECT id, due FROM "Order" WHERE "customerId" = ${ids.customerId} AND due > 0 ORDER BY id FOR UPDATE`
    const due = x.bill ? x.bill.due : await owed(tx, 'receivable', { customerId: ids.customerId })
    if (x.amount > due) throw new AppError(409, 'TOO_MUCH', x.bill ? (due > 0 ? `Only ${rupees(due)} of this bill is still open.` : 'This bill is already paid in full.') : due > 0 ? `${name} only owes ${rupees(due)}.` : `${name} does not owe anything.`)
  }
  if (x.kind === 'salary') {
    const slip = await tx.payslip.findUnique({ where: { id: x.payslipId ?? 0 }, include: { payments: { where: { voidedAt: null } } } })
    if (!slip || slip.cancelledAt || slip.employeeId !== ids.employeeId) throw new AppError(404, 'NOT_FOUND', 'Payslip not found.')
    const left = slip.net - slip.payments.reduce((a, p) => a + p.amount, 0)
    if (x.amount > left) throw new AppError(409, 'TOO_MUCH', left > 0 ? `Only ${rupees(left)} is left to pay.` : 'This payslip is already paid.')
  }

  const p = await tx.partyPayment.create({
    data: { ...ids, clientRef: x.clientRef, kind: x.kind, businessDate: date, amount: x.amount, charges, method: x.method, purchaseId: x.purchaseId, payslipId: x.payslipId, shiftId: shift?.id, note: x.note, userName: who.name, at: new Date(now) },
  })
  let left = x.amount
  for (const b of bills) {
    const amount = Math.min(left, b.due)
    if (!amount) break
    left -= amount
    await tx.duePaid.create({ data: { paymentId: p.id, orderId: b.id, amount } })
    await tx.order.update({ where: { id: b.id }, data: { due: { decrement: amount } } })
  }
  const out = { account: paidFrom(x.method), amount: -x.amount }
  const sides: Record<PartyKind, Side[]> = {
    supplier: [{ account: 'payable', amount: x.amount, supplierId: ids.supplierId }, out],
    advance: [{ account: 'advances', amount: x.amount, employeeId: ids.employeeId }, out],
    salary: [{ account: 'salaries_due', amount: x.amount, employeeId: ids.employeeId }, out],
    customer: [{ account: receivedInto(x.method), amount: x.amount }, { account: 'receivable', amount: -x.amount, customerId: ids.customerId }],
    settlement: [{ account: 'bank', amount: x.amount }, { account: 'charges', amount: charges }, { account: receivedInto(x.method), amount: -(x.amount + charges) }],
  }
  const memo = `${WHAT[x.kind]} ${name}${x.note && `: ${x.note}`}`
  await post(tx, { date, kind: 'payment', source: `pay:${p.id}`, memo, user: who.name, at: now, sides: sides[x.kind] })
  await audit(tx, who, `pay.${x.kind}`, `${memo} ${rupees(x.amount)}`, { orderId: x.bill?.id })
  return p
}

/** The same payment sent twice is saved once. */
export async function once<T>(run: () => Promise<T>): Promise<T | undefined> {
  try {
    return await run()
  } catch (e) {
    if (isUniqueError(e) && JSON.stringify(e).includes('clientRef')) return undefined
    throw e
  }
}
export const addPayment = (db: DB, x: PaymentInput, who: Actor, now = Date.now()) => once(() => inTx(db, async (tx) => (await savePayment(tx, x, who, now)).id))

export const voidPayment = (db: DB, id: number, who: Actor, now = Date.now()) =>
  inTx(db, async (tx) => {
    // Bills first and then the payment, in the same order as everywhere else.
    await tx.$queryRaw`SELECT id FROM "Order" WHERE id IN (SELECT "orderId" FROM "DuePaid" WHERE "paymentId" = ${id}) ORDER BY id FOR UPDATE`
    await tx.$queryRaw`SELECT id FROM "PartyPayment" WHERE id = ${id} FOR UPDATE`
    const p = await tx.partyPayment.findUnique({ where: { id }, include: { shift: true, bills: { include: { order: true } } } })
    if (!p || p.voidedAt) throw new AppError(404, 'NOT_FOUND', 'Payment not found.')
    if (p.shift?.closedAt) throw new AppError(409, 'SHIFT_CLOSED', 'This went through a shift that is closed. Record the money coming back instead.')
    const back = p.bills.find((b) => b.order.refunded)
    if (back) throw new AppError(409, 'REFUNDED', `Bill ${back.order.invoiceNo} was refunded, so this payment has to stay.`)
    await tx.partyPayment.update({ where: { id }, data: { voidedAt: new Date(now) } })
    for (const b of p.bills) await tx.order.update({ where: { id: b.orderId }, data: { due: { increment: b.amount } } })
    const s = await getSettings(tx)
    await reverse(tx, { source: `pay:${id}` }, { date: businessDate(now, s.numbering.dayStartHour), memo: `Payment ${id} removed`, user: who.name })
    await audit(tx, who, 'pay.void', `Payment of ${rupees(p.amount)} removed`, { orderId: p.bills[0]?.orderId })
  })

/** A bill is cancelled: what was collected for it later goes back too. */
export async function undoCollections(tx: Tx, orderId: number, x: { date: string; user: string; now: number }) {
  const paid = await tx.partyPayment.findMany({ where: { voidedAt: null, bills: { some: { orderId } } }, include: { bills: true, shift: true } })
  if (paid.some((p) => p.shift?.closedAt || p.amount !== p.bills.find((b) => b.orderId === orderId)!.amount))
    throw new AppError(409, 'USE_REFUND', 'This bill was paid together with others. Refund it instead.')
  for (const p of paid) {
    await tx.partyPayment.update({ where: { id: p.id }, data: { voidedAt: new Date(x.now) } })
    await reverse(tx, { source: `pay:${p.id}` }, { date: x.date, memo: `Payment ${p.id} given back, bill cancelled`, user: x.user })
  }
}

export type PurchaseWithPayment = PurchaseInput & { paid: number; method: string; fromDrawer: boolean }

/** A supplier's bill: stock up, debt up, and what is paid right away down again. */
export const addPurchase = (db: DB, x: PurchaseWithPayment, who: Actor, now = Date.now()) =>
  once(() => inTx(db, async (tx) => {
    const s = await getSettings(tx)
    if (x.date > businessDate(now, s.numbering.dayStartHour)) throw new AppError(400, 'FUTURE', 'The date is in the future.')
    checkOpen(s, x.date)
    const total = x.gst + x.lines.reduce((a, l) => a + l.amount, 0)
    if (x.paid > total) throw new AppError(400, 'TOO_MUCH', 'More was paid than the bill comes to.')
    if (x.paid < total && !x.supplierId) throw new AppError(400, 'WHO', 'Choose the supplier, or enter the full amount as paid.')
    const p = await recordPurchase(tx, x, who.name)
    const from = x.supplierId ? (await tx.supplier.findUniqueOrThrow({ where: { id: x.supplierId } })).name : ''
    await post(tx, {
      date: x.date, kind: 'purchase', source: `purchase:${p.id}`, memo: ['Purchase', from, x.billNo && `bill ${x.billNo}`].filter(Boolean).join(', '), user: who.name,
      sides: [{ account: 'stock', amount: total - x.gst }, { account: 'gst_in', amount: x.gst }, { account: 'payable', amount: -total, supplierId: x.supplierId }],
    })
    await audit(tx, who, 'stock.purchase', `Purchase of ${rupees(total)}${x.billNo && ` (bill ${x.billNo})`}`)
    if (x.paid) await savePayment(tx, { clientRef: `${x.clientRef}p`, kind: 'supplier', date: x.date, amount: x.paid, method: x.method, fromDrawer: x.fromDrawer, supplierId: x.supplierId, purchaseId: p.id, note: x.billNo && `bill ${x.billNo}` }, who, now)
    return p.id
  }))

export type ReturnInput = { clientRef: string; purchaseId: number; lines: { lineId: number; qty: number }[]; method: string | null; note: string }
type Returned = { lineId: number; ingredientId: number; name: string; unit: string; qty: number; amount: number }

/** Send goods back. Either less is owed, or the supplier gives the money back. */
export const returnPurchase = (db: DB, x: ReturnInput, who: Actor, now = Date.now()) =>
  once(() => inTx(db, async (tx) => {
    await tx.$queryRaw`SELECT id FROM "Purchase" WHERE id = ${x.purchaseId} FOR UPDATE`
    const p = await tx.purchase.findUnique({ where: { id: x.purchaseId }, include: { lines: { include: { ingredient: true } }, returns: true } })
    if (!p) throw new AppError(404, 'NOT_FOUND', 'Purchase not found.')
    if (!x.method && !p.supplierId) throw new AppError(400, 'WHO', 'This purchase has no supplier. Say how the money came back.')
    const s = await getSettings(tx)
    if (x.method && (x.method === ON_ACCOUNT || !s.payments.some((m) => m.id === x.method))) throw new AppError(400, 'PAYMENTS', 'Unknown payment method.')
    const date = businessDate(now, s.numbering.dayStartHour)
    const before = p.returns.flatMap((r) => r.items as Returned[])
    const items: Returned[] = x.lines.map(({ lineId, qty }) => {
      const l = p.lines.find((y) => y.id === lineId)
      const gone = before.filter((b) => b.lineId === lineId).reduce((a, b) => a + b.qty, 0)
      if (!l || qty > Number(l.qty) - gone + 1e-9) throw new AppError(409, 'RETURN_QTY', `Only ${l ? Number(l.qty) - gone : 0} ${l?.ingredient.unit ?? ''} of ${l?.ingredient.name ?? 'this'} can be returned.`)
      const upTo = (n: number) => Math.round((l.amount * n) / Number(l.qty))
      return { lineId, ingredientId: l.ingredientId, name: l.ingredient.name, unit: l.ingredient.unit, qty, amount: upTo(gone + qty) - upTo(gone) }
    })
    const goods = items.reduce((a, i) => a + i.amount, 0)
    const goodsTotal = p.total - p.gst
    const gst = goodsTotal ? Math.round((p.gst * goods) / goodsTotal) : 0
    const r = await tx.purchaseReturn.create({ data: { clientRef: x.clientRef, purchaseId: p.id, businessDate: date, amount: goods + gst, gst, items, method: x.method, note: x.note, userName: who.name, at: new Date(now) } })
    await applyMoves(tx, items.map((i) => ({ ingredientId: i.ingredientId, locationId: p.locationId, kind: 'purchase_return' as const, qty: -i.qty, value: -i.amount })), { businessDate: date, userName: who.name, purchaseId: p.id, note: x.note || `Returned from bill ${p.billNo}` })
    await post(tx, {
      date, kind: 'purchase', source: `preturn:${r.id}`, memo: `Goods returned${p.billNo && `, bill ${p.billNo}`}`, user: who.name,
      sides: [{ account: 'stock', amount: -goods }, { account: 'gst_in', amount: -gst }, x.method ? { account: paidFrom(x.method), amount: goods + gst } : { account: 'payable', amount: goods + gst, supplierId: p.supplierId }],
    })
    await audit(tx, who, 'stock.return', `Goods worth ${rupees(goods + gst)} returned to the supplier`)
    return r.id
  }))

// --- Expenses that come back every month ---

export const nextDue = (date: string, every: string, day: number): string => {
  if (every === 'week') return addDays(date, 7)
  const [y, m] = date.split('-').map(Number)
  const n = m - 1 + (every === 'year' ? 12 : 1)
  const [year, month] = [y + Math.floor(n / 12), n % 12]
  const last = new Date(Date.UTC(year, month + 1, 0)).getUTCDate()
  return `${year}-${String(month + 1).padStart(2, '0')}-${String(Math.min(day, last)).padStart(2, '0')}`
}

/** It was paid (or skipped this time): book it and move on to the next date. */
export const settleRecurring = (db: DB, x: { id: number; due: string; paid: boolean; amount: number; method: string; fromDrawer: boolean }, who: Actor, now = Date.now()) =>
  inTx(db, async (tx) => {
    await tx.$queryRaw`SELECT id FROM "RecurringExpense" WHERE id = ${x.id} FOR UPDATE`
    const r = await tx.recurringExpense.findUnique({ where: { id: x.id } })
    if (!r?.active) throw new AppError(404, 'NOT_FOUND', 'Not found.')
    if (r.nextDate !== x.due) return // already done on another screen, or pressed twice
    if (x.paid) await saveExpense(tx, { date: null, category: r.category, amount: x.amount, method: x.method, vendor: r.vendor, note: [r.note, `due ${r.nextDate}`].filter(Boolean).join(', '), fromDrawer: x.fromDrawer }, who, now)
    else await audit(tx, who, 'expense.skip', `${r.category} due ${r.nextDate} skipped`)
    await tx.recurringExpense.update({ where: { id: r.id }, data: { nextDate: nextDue(r.nextDate, r.every, r.day) } })
  })

export async function paymentsList(db: Tx, f: { kind?: PartyKind; customerId?: number; supplierId?: number; employeeId?: number }, take = 50) {
  const rows = await db.partyPayment.findMany({ where: { ...f, voidedAt: null }, include: { customer: true, supplier: true, employee: true, shift: true, bills: { include: { order: { select: { invoiceNo: true } } } } }, orderBy: { id: 'desc' }, take })
  return rows.map((p) => ({
    id: p.id, kind: p.kind as PartyKind, date: p.businessDate, name: p.customer?.name ?? p.supplier?.name ?? p.employee?.name ?? '', bills: p.bills.map((b) => b.order.invoiceNo).join(', '), amount: p.amount, charges: p.charges, method: p.method,
    fromDrawer: !!p.shiftId, note: p.note, user: p.userName, when: formatWhen(p.at), canVoid: !p.shift?.closedAt,
  }))
}

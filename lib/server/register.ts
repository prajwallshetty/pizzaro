import { rupees } from '../pricing'
import { AppError } from '../errors'
import { businessDate, formatWhen } from '../time'
import { checkOpen, expenseKey, ON_ACCOUNT, paidFrom, post, postCashMove, reverse } from './books'
import { audit, getSettings, inTx, isUniqueError, type Actor, type DB, type Prisma, type Tx } from './db'
import { enqueue, receiptPrinter } from './jobs'
import { notify } from './notify'

export type ShiftSummary = {
  bills: number
  sales: number
  payments: { method: string; amount: number }[]
  refunds: { method: string; amount: number }[]
  cancelled: { count: number; amount: number }
  cashIn: number
  cashOut: number
  /** Taken by the owner or to the bank. Missing in shifts from older versions, where it was part of cash out. */
  withdrawn?: number
  cashExpenses: number
  /** Customers paying what they owed, and suppliers and staff paid, in cash from the drawer. Missing in older shifts. */
  duesIn?: number
  partiesOut?: number
  expectedCash: number
}

/** Everything that happened in a shift. Cash expected = opening + cash sales + in - out - withdrawn - expenses - cash refunds + dues received - suppliers and staff paid. */
export async function shiftSummary(db: Tx, shift: { id: number; openingCash: number }): Promise<ShiftSummary> {
  const paid = { shiftId: shift.id, order: { status: 'confirmed' as const } }
  const bills = await db.order.aggregate({ where: { shiftId: shift.id, status: 'confirmed', compReason: null }, _count: true, _sum: { total: true } })
  const payments = await db.payment.groupBy({ by: ['method'], where: paid, _sum: { amount: true } })
  const refunds = await refundsBy(db, { shiftId: shift.id })
  const cancelled = await db.order.aggregate({ where: { shiftId: shift.id, status: 'cancelled' }, _count: true, _sum: { total: true } })
  const moves = await db.cashMove.findMany({ where: { shiftId: shift.id } })
  const expenses = await db.expense.aggregate({ where: { shiftId: shift.id, voidedAt: null }, _sum: { amount: true } })
  const parties = await db.partyPayment.groupBy({ by: ['kind'], where: { shiftId: shift.id, voidedAt: null }, _sum: { amount: true } })
  const duesIn = parties.find((p) => p.kind === 'customer')?._sum.amount ?? 0
  const partiesOut = parties.filter((p) => p.kind !== 'customer').reduce((a, p) => a + (p._sum.amount ?? 0), 0)
  const { payments: methods } = await getSettings(db)
  const by = (rows: { method: string; _sum: { amount: number | null } }[]) =>
    [...new Set([...methods.filter((m) => m.active).map((m) => m.id), ...rows.map((r) => r.method)])].map((method) => ({ method, amount: rows.find((r) => r.method === method)?._sum.amount ?? 0 }))
  const p = by(payments)
  const r = by(refunds.map((x) => ({ method: x.method, _sum: { amount: x.amount } })))
  const cash = (rows: { method: string; amount: number }[]) => rows.find((x) => x.method === 'cash')?.amount ?? 0
  const cashIn = moves.filter((m) => m.amount > 0).reduce((a, m) => a + m.amount, 0)
  const withdrawn = -moves.filter((m) => m.withdrawal).reduce((a, m) => a + m.amount, 0)
  const cashOut = -moves.filter((m) => m.amount < 0 && !m.withdrawal).reduce((a, m) => a + m.amount, 0)
  const cashExpenses = expenses._sum.amount ?? 0
  return {
    bills: bills._count, sales: bills._sum.total ?? 0, payments: p, refunds: r,
    cancelled: { count: cancelled._count, amount: cancelled._sum.total ?? 0 }, cashIn, cashOut, withdrawn, cashExpenses, duesIn, partiesOut,
    expectedCash: shift.openingCash + cash(p) + cashIn - cashOut - withdrawn - cashExpenses - cash(r) + duesIn - partiesOut,
  }
}

/** What went back to customers, by method. The part that only lowered what they owed counts as "pay later". */
export async function refundsBy(db: Tx, where: Prisma.RefundWhereInput): Promise<{ method: string; amount: number }[]> {
  const rows = await db.refund.groupBy({ by: ['method'], where, _sum: { amount: true, offDue: true } })
  const out = new Map<string, number>()
  const add = (method: string, amount: number) => amount && out.set(method, (out.get(method) ?? 0) + amount)
  for (const r of rows) (add(r.method, (r._sum.amount ?? 0) - (r._sum.offDue ?? 0)), add(ON_ACCOUNT, r._sum.offDue ?? 0))
  return [...out].map(([method, amount]) => ({ method, amount }))
}

export async function currentShift(db: Tx) {
  const shift = await db.shift.findFirst({ where: { closedAt: null }, include: { moves: { orderBy: { id: 'desc' } } } })
  if (!shift) return null
  return {
    id: shift.id, openedBy: shift.openedBy, openedWhen: formatWhen(shift.openedAt), openingCash: shift.openingCash, businessDate: shift.businessDate,
    moves: shift.moves.map((m) => ({ id: m.id, amount: m.amount, withdrawal: m.withdrawal, reason: m.reason, userName: m.userName, when: formatWhen(m.at) })),
    summary: await shiftSummary(db, shift),
  }
}
export type CurrentShift = NonNullable<Awaited<ReturnType<typeof currentShift>>>

export async function openShift(db: DB, openingCash: number, who: Actor, now = Date.now()) {
  try {
    await inTx(db, async (tx) => {
      const s = await getSettings(tx)
      await tx.shift.create({ data: { openingCash, openedBy: who.name, businessDate: businessDate(now, s.numbering.dayStartHour), openedAt: new Date(now) } })
      await audit(tx, who, 'shift.open', `Register opened with ${rupees(openingCash)}`)
    })
  } catch (e) {
    if (isUniqueError(e)) throw new AppError(409, 'SHIFT_OPEN', 'The register is already open.')
    throw e
  }
}

/** The open shift, locked against closing at the same moment. */
export async function lockShift(tx: Tx) {
  await tx.$queryRaw`SELECT id FROM "Shift" WHERE "closedAt" IS NULL FOR UPDATE`
  const shift = await tx.shift.findFirst({ where: { closedAt: null } })
  if (!shift) throw new AppError(409, 'NO_SHIFT', 'Open the cash register first.')
  return shift
}

export type CashParty = 'owner' | 'bank' | 'other'
export const moveCash = (db: DB, amount: number, reason: string, who: Actor, withdrawal = false, party: CashParty = withdrawal ? 'owner' : 'other') =>
  inTx(db, async (tx) => {
    const shift = await lockShift(tx)
    if (amount < 0) await enough(tx, shift, -amount)
    const m = await tx.cashMove.create({ data: { shiftId: shift.id, amount, withdrawal: withdrawal && amount < 0, party, reason, userName: who.name } })
    await postCashMove(tx, m, await today(tx))
    await audit(tx, who, 'cash.move', `${rupees(Math.abs(amount))} cash ${amount > 0 ? 'in' : withdrawal ? 'withdrawn' : 'out'}: ${reason}`)
  })

export async function enough(tx: Tx, shift: { id: number; openingCash: number }, amount: number) {
  if (amount > (await shiftSummary(tx, shift)).expectedCash) throw new AppError(409, 'NOT_ENOUGH', 'There is not that much cash in the drawer.')
}
const today = async (tx: Tx, now = Date.now()) => businessDate(now, (await getSettings(tx)).numbering.dayStartHour)

export const closeShift = (db: DB, countedCash: number, note: string, who: Actor) =>
  inTx(db, async (tx) => {
    const shift = await lockShift(tx)
    const summary = await shiftSummary(tx, shift)
    await tx.shift.update({
      where: { id: shift.id },
      data: { closedAt: new Date(), closedBy: who.name, countedCash, expectedCash: summary.expectedCash, note, summary: summary as unknown as Prisma.InputJsonValue },
    })
    const diff = countedCash - summary.expectedCash
    await post(tx, {
      date: await today(tx), kind: 'cash', source: `shift:${shift.id}`, memo: `Cash count ${diff < 0 ? 'short' : 'over'}`, user: who.name,
      sides: [{ account: 'cash', amount: diff }, { account: 'cash_diff', amount: -diff }],
    })
    await audit(tx, who, 'shift.close', `Register closed, counted ${rupees(countedCash)}, ${diff === 0 ? 'no difference' : `${rupees(Math.abs(diff))} ${diff < 0 ? 'short' : 'over'}`}`)
    if (diff)
      await notify(tx, { category: 'cash', important: true, key: `cash:${shift.id}`, href: '/register', title: `Cash is ${rupees(Math.abs(diff))} ${diff < 0 ? 'short' : 'over'}`, body: `${who.name} counted ${rupees(countedCash)}, ${rupees(summary.expectedCash)} was expected.${note && ` ${note}`}` })
    const printer = await receiptPrinter(tx)
    if (printer) await enqueue(tx, { kind: 'shift', printerId: printer.id, payload: { shiftId: shift.id }, dedupeKey: `shift:${shift.id}` })
    return shift.id
  })

export type ExpenseInput = { date: string | null; category: string; amount: number; method: string; vendor?: string; note: string; receipt?: string | null; fromDrawer: boolean }

export const addExpense = (db: DB, x: ExpenseInput, who: Actor, now = Date.now()) => inTx(db, (tx) => saveExpense(tx, x, who, now))

export async function saveExpense(tx: Tx, x: ExpenseInput, who: Actor, now: number) {
    const s = await getSettings(tx)
    const today = businessDate(now, s.numbering.dayStartHour)
    if (x.method === ON_ACCOUNT || !s.payments.some((m) => m.id === x.method)) throw new AppError(400, 'PAYMENTS', 'Unknown payment method.')
    // Cash from the drawer always belongs to the shift that is open now.
    const shift = x.method === 'cash' && x.fromDrawer ? await lockShift(tx) : null
    if (shift) await enough(tx, shift, x.amount)
    const date = shift ? today : (x.date ?? today)
    if (date > today) throw new AppError(400, 'FUTURE', 'The date is in the future.')
    checkOpen(s, date)
    const e = await tx.expense.create({
      data: { businessDate: date, vendor: x.vendor ?? '', category: x.category, amount: x.amount, method: x.method, note: x.note, receipt: x.receipt, shiftId: shift?.id, userName: who.name },
    })
    await post(tx, {
      date, kind: 'expense', source: `expense:${e.id}`, memo: [x.category, x.vendor, x.note].filter(Boolean).join(', '), user: who.name,
      sides: [{ account: expenseKey(x.category), amount: x.amount }, { account: paidFrom(x.method), amount: -x.amount }],
    })
    await audit(tx, who, 'expense.add', `${x.category} ${rupees(x.amount)}${x.note && `: ${x.note}`}`)
}

export const voidExpense = (db: DB, expenseId: number, who: Actor) =>
  inTx(db, async (tx) => {
    const e = await tx.expense.findUnique({ where: { id: expenseId }, include: { shift: true } })
    if (!e || e.voidedAt) throw new AppError(404, 'NOT_FOUND', 'Expense not found.')
    if (e.shift?.closedAt) throw new AppError(409, 'SHIFT_CLOSED', 'This was paid from a shift that is closed. Record a cash-in instead.')
    await tx.expense.update({ where: { id: e.id }, data: { voidedAt: new Date() } })
    await reverse(tx, { source: `expense:${e.id}` }, { date: await today(tx), memo: `Expense removed: ${e.category}`, user: who.name })
    await audit(tx, who, 'expense.void', `${e.category} ${rupees(e.amount)} removed`)
  })

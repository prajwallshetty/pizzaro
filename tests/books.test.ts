import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { balances, ledger, manualEntry, openBalances, owed, undoEntry } from '@/lib/server/books'
import { balanceSheet, cashFlow, profitAndLoss } from '@/lib/server/book-reports'
import { saveSettings } from '@/lib/server/db'
import { collect } from '@/lib/server/dues'
import { addPayment, addPurchase, nextDue, returnPurchase, settleRecurring, voidPayment, type PaymentInput } from '@/lib/server/money'
import { attachCustomer, cancelOrder, refundOrder } from '@/lib/server/orders'
import { addExpense, closeShift, currentShift, moveCash, openShift, voidExpense } from '@/lib/server/register'
import { draft, newShop, NOON, ref, sell, type Shop } from './helpers'

const DAY = '2026-12-30'
let shop: Shop
let flour: number
let kitchen: number
let supplier: number
let asha: number
const pay = (x: Partial<PaymentInput> & Pick<PaymentInput, 'kind' | 'amount'>) => addPayment(shop.db, { clientRef: ref(), date: null, method: 'cash', fromDrawer: true, note: '', ...x }, shop.who, NOON)
const bal = async (key: string) => (await balances(shop.db, '2099-01-01')).find((b) => b.key === key)?.balance ?? 0
const entries = (source: string) => shop.db.journalEntry.findMany({ where: { source: { startsWith: source } }, include: { lines: { include: { account: true } } }, orderBy: { id: 'asc' } })
const sellBy = async (method: string, lines: Parameters<typeof sell>[1], x: Parameters<typeof sell>[2] = {}) => {
  const { expectedTotal } = await draft(shop, lines, x)
  return sell(shop, lines, { ...x, payments: [{ method, amount: expectedTotal, ref: '' }] })
}
/** "sales": -100 for a credit of 100. */
const posted = async (source: string) => Object.fromEntries((await entries(source))[0].lines.map((l) => [l.account.key, l.debit - l.credit]))

beforeAll(async () => {
  shop = await newShop((s) => {
    Object.assign(s.tax, { enabled: true, defaultBps: 500, inclusive: false })
    s.payments.find((m) => m.id === 'credit')!.active = true
  })
  kitchen = (await shop.db.location.create({ data: { name: 'Kitchen', isDefault: true } })).id
  flour = (await shop.db.ingredient.create({ data: { name: 'Flour', unit: 'kg' } })).id
  supplier = (await shop.db.supplier.create({ data: { name: 'Mill' } })).id
  asha = (await shop.db.customer.create({ data: { name: 'Meera', mobile: '9845012345' } })).id
  await shop.db.recipeLine.create({ data: { productId: shop.id('Cola'), ingredientId: flour, qty: 0.5 } })
})
afterAll(() => shop.close())
// Whatever a test did: both sides are equal in every entry and overall.
afterEach(async () => {
  const uneven = await shop.db.$queryRaw<unknown[]>`SELECT "entryId" FROM "JournalLine" GROUP BY 1 HAVING sum(debit) <> sum(credit)`
  expect(uneven).toEqual([])
  const b = await balanceSheet(shop.db, '2099-01-01')
  expect(b.assets).toBe(b.claims)
})

describe('purchases', () => {
  it('raises stock and the debt to the supplier, once', async () => {
    const x = { clientRef: ref(), supplierId: supplier, billNo: 'M-7', date: DAY, locationId: kitchen, note: '', gst: 50_00, lines: [{ ingredientId: flour, qty: 20, amount: 1000_00 }], paid: 300_00, method: 'cash', fromDrawer: true }
    await addPurchase(shop.db, x, shop.who, NOON)
    await addPurchase(shop.db, x, shop.who, NOON)
    expect(await shop.db.purchase.count()).toBe(1)
    expect(await posted('purchase:')).toEqual({ stock: 1000_00, gst_in: 50_00, payable: -1050_00 })
    expect(await owed(shop.db, 'payable', { supplierId: supplier })).toBe(750_00)
    expect((await currentShift(shop.db))!.summary.partiesOut).toBe(300_00)
  })
  it('takes goods back without returning more than was bought', async () => {
    const p = await shop.db.purchase.findFirstOrThrow({ include: { lines: true } })
    const back = (qty: number) => returnPurchase(shop.db, { clientRef: ref(), purchaseId: p.id, lines: [{ lineId: p.lines[0].id, qty }], method: null, note: 'wet' }, shop.who, NOON)
    await back(4)
    expect(await posted('preturn:')).toEqual({ stock: -200_00, gst_in: -10_00, payable: 210_00 })
    expect(Number((await shop.db.stock.findFirstOrThrow({ where: { ingredientId: flour } })).qty)).toBe(16)
    await expect(back(17)).rejects.toThrow('Only 16')
    expect(await owed(shop.db, 'payable', { supplierId: supplier })).toBe(540_00)
  })
  it('needs a supplier when something stays open', async () => {
    const x = { clientRef: ref(), supplierId: null, billNo: '', date: DAY, locationId: kitchen, note: '', gst: 0, lines: [{ ingredientId: flour, qty: 1, amount: 50_00 }], paid: 0, method: 'cash', fromDrawer: false }
    await expect(addPurchase(shop.db, x, shop.who, NOON)).rejects.toThrow('Choose the supplier')
    await addPurchase(shop.db, { ...x, paid: 50_00 }, shop.who, NOON)
    expect(await bal('payable')).toBe(-540_00)
  })
  it('pays the supplier and undoes a wrong payment with an opposite entry', async () => {
    await pay({ kind: 'supplier', supplierId: supplier, amount: 540_00, method: 'upi' })
    expect(await bal('payable')).toBe(0)
    const p = await shop.db.partyPayment.findFirstOrThrow({ orderBy: { id: 'desc' } })
    await voidPayment(shop.db, p.id, shop.who, NOON)
    await expect(voidPayment(shop.db, p.id, shop.who, NOON)).rejects.toThrow('not found')
    expect(await bal('payable')).toBe(-540_00)
    expect(await entries(`pay:${p.id}`)).toHaveLength(2)
    expect((await ledger(shop.db, { accountId: (await balances(shop.db, DAY)).find((a) => a.key === 'payable')!.id, supplierId: supplier, from: DAY, to: DAY })).closing).toBe(-540_00)
  })
})

describe('bills', () => {
  it('posts a bill once, with GST and the cost of ingredients', async () => {
    const o = await sell(shop, [shop.line('Cola', { qty: 2 })]) // uses 1 kg at 50 a kg
    const p = await posted(`sale:${o.id}`)
    expect(p).toMatchObject({ cash: o.total, sales: -o.taxable, cgst: -o.cgst, sgst: -o.sgst })
    expect(o.cgst).toBeGreaterThan(0)
    expect(await entries(`sale:${o.id}`)).toHaveLength(1)
    expect(await bal('cogs')).toBe(50_00)
  })
  it('reverses a refund and a cancellation, and keeps the original entries', async () => {
    const before = { cash: await bal('cash'), sales: await bal('sales'), returns: await bal('returns'), gst: await bal('cgst') }
    const a = await sell(shop, [shop.line('Margherita', { s: 'M' })])
    await refundOrder(shop.db, { clientRef: ref(), orderId: a.id, items: [{ itemId: a.items[0].id, qty: 1 }], method: 'cash', reason: 'cold', restock: false }, shop.who, 'Boss', NOON)
    expect(await bal('cash')).toBe(before.cash)
    expect(await bal('cgst')).toBe(before.gst)
    // The refund gives back the rounded total, so its value can differ from the bill by the rounding.
    expect(Math.abs((await bal('returns')) - before.returns - a.taxable)).toBeLessThanOrEqual(50)
    const b = await sell(shop, [shop.line('Margherita', { s: 'M' })])
    await cancelOrder(shop.db, { orderId: b.id, reason: 'mistake', restock: false }, shop.who, 'Boss', true, NOON)
    expect(await entries(`sale:${b.id}`)).toHaveLength(2)
    expect(await bal('cash')).toBe(before.cash)
    expect(before.sales - (await bal('sales'))).toBe(a.taxable)
  })
  it('refuses to change or unbalance what was posted', async () => {
    const e = await shop.db.journalEntry.findFirstOrThrow()
    await expect(shop.db.journalEntry.update({ where: { id: e.id }, data: { memo: 'x' } })).rejects.toThrow()
    await expect(shop.db.journalLine.deleteMany({ where: { entryId: e.id } })).rejects.toThrow()
    const cash = await shop.db.account.findUniqueOrThrow({ where: { key: 'cash' } })
    await expect(shop.db.journalEntry.create({ data: { businessDate: DAY, kind: 'manual', memo: 'one side', userName: 'x', lines: { create: { accountId: cash.id, debit: 100 } } } })).rejects.toThrow()
  })
})

describe('customers who pay later', () => {
  it('collects no more than is owed', async () => {
    const line = [shop.line('Margherita', { s: 'M' })]

    // Nobody has to be named for a bill to be paid later. This one is settled again so that only Asha owes below.
    const nobody = await sellBy('credit', line)
    expect(nobody).toMatchObject({ due: nobody.total, customer: null })
    expect(await owed(shop.db, 'receivable', { customerId: asha })).toBe(0)
    await collect(shop.db, { clientRef: ref(), orderId: nobody.id, payments: [{ method: 'upi', amount: nobody.total }] }, shop.who, NOON)
    const o = await sellBy('credit', line, { customerId: asha })
    expect(await owed(shop.db, 'receivable', { customerId: asha })).toBe(o.total)
    await expect(pay({ kind: 'customer', customerId: asha, amount: o.total + 1 })).rejects.toThrow('only owes')
    await expect(attachCustomer(shop.db, { orderId: o.id, customerId: (await shop.db.customer.create({ data: { name: 'Ravi', mobile: '9845099999' } })).id }, shop.who)).rejects.toThrow('cannot move')
    const half = Math.floor(o.total / 2)
    await pay({ kind: 'customer', customerId: asha, amount: half })
    expect((await openBalances(shop.db)).find((p) => p.key === 'receivable')).toMatchObject({ id: asha, amount: o.total - half })
    await pay({ kind: 'customer', customerId: asha, amount: o.total - half, method: 'upi' })
    expect(await bal('receivable')).toBe(0)
  })
})

describe('money', () => {
  it('matches UPI money with the bank, less charges', async () => {
    const o = await sellBy('upi', [shop.line('Cola', { qty: 5 })])
    const [waiting, bank] = [await bal('pay:upi'), await bal('bank')]
    expect(waiting).toBeGreaterThanOrEqual(o.total)
    await pay({ kind: 'settlement', method: 'upi', amount: waiting - 200, charges: 200 })
    expect(await bal('pay:upi')).toBe(0)
    expect(await bal('bank')).toBe(bank + waiting - 200)
    expect(await bal('charges')).toBe(200)
  })
  it('posts expenses, once per tap for regular ones', async () => {
    await addExpense(shop.db, { date: null, category: 'Gas', amount: 90_00, method: 'cash', vendor: 'HP', note: '', receipt: null, fromDrawer: true }, shop.who, NOON)
    const e = await shop.db.expense.findFirstOrThrow({ orderBy: { id: 'desc' } })
    expect(await posted(`expense:${e.id}`)).toEqual({ 'expense:gas': 90_00, cash: -90_00 })
    await voidExpense(shop.db, e.id, shop.who)
    expect(await bal('expense:gas')).toBe(0)
    const r = await shop.db.recurringExpense.create({ data: { category: 'Rent', amount: 500_00, method: 'upi', every: 'month', day: 31, nextDate: '2026-12-30' } })
    const settle = () => settleRecurring(shop.db, { id: r.id, due: '2026-12-30', paid: true, amount: 500_00, method: 'upi', fromDrawer: false }, shop.who, NOON)
    await settle()
    await settle()
    expect(await bal('expense:rent')).toBe(500_00)
    expect((await shop.db.recurringExpense.findUniqueOrThrow({ where: { id: r.id } })).nextDate).toBe('2027-01-31')
    expect(nextDue('2027-01-31', 'month', 31)).toBe('2027-02-28')
    expect(nextDue('2027-02-28', 'month', 31)).toBe('2027-03-31')
  })
  it('takes hand-made entries only when both sides are equal, and closes past months', async () => {
    const all = await balances(shop.db, DAY)
    const id = (key: string) => all.find((a) => a.key === key)!.id
    const line = (key: string, debit: number, credit = 0) => ({ accountId: id(key), debit, credit, customerId: null, supplierId: null })
    const entry = (lines: ReturnType<typeof line>[], opening = false, date = DAY) => manualEntry(shop.db, { date, memo: 'by hand', opening, lines }, shop.who, NOON)
    await expect(entry([line('bank', 100), line('capital', 0, 99)])).rejects.toThrow('must be equal')
    await expect(entry([line('payable', 0, 100), line('bank', 100)])).rejects.toThrow('Choose the supplier')
    const bank = await bal('bank')
    const e = await entry([line('bank', 5000_00)], true)
    expect(await bal('opening')).toBe(-5000_00)
    await undoEntry(shop.db, e, 'wrong amount', shop.who, NOON)
    await expect(undoEntry(shop.db, e, 'again', shop.who, NOON)).rejects.toThrow('already undone')
    expect(await bal('bank')).toBe(bank)
    await expect(undoEntry(shop.db, (await entries('sale:'))[0].id, 'no', shop.who, NOON)).rejects.toThrow('automatically')
    await saveSettings(shop.db, { accounts: { lockedUntil: '2026-11-30' } })
    await expect(entry([line('bank', 100), line('capital', 0, 100)], false, '2026-11-30')).rejects.toThrow('closed up to')
  })
  it('counts drawer payments at closing and posts the difference', async () => {
    await moveCash(shop.db, -100_00, 'to the bank', shop.who, true, 'bank')
    const s = (await currentShift(shop.db))!.summary
    const cash = await bal('cash')
    // The opening float is not income, and 50 were paid in cash that was not from the drawer.
    expect(s.expectedCash).toBe(1000_00 + cash + 50_00)
    await closeShift(shop.db, s.expectedCash - 5_00, 'short', shop.who)
    expect(await bal('cash_diff')).toBe(5_00)
    expect(await bal('cash')).toBe(cash - 5_00)
    await openShift(shop.db, 1000_00, shop.who, NOON)
  })
  it('agrees between the statements', async () => {
    const r = { from: DAY, to: '2099-01-01' }
    const p = await profitAndLoss(shop.db, { from: '', to: r.to })
    expect(p.profit).toBe(p.gross - p.expenses)
    const flow = await cashFlow(shop.db, { from: '', to: r.to })
    const money = (await balances(shop.db, r.to)).filter((b) => b.key === 'cash' || b.key === 'bank' || b.key?.startsWith('pay:')).reduce((a, b) => a + b.balance, 0)
    expect(flow.closing).toBe(money)
    const sheet = await balanceSheet(shop.db, r.to)
    expect(sheet.rows.find((x) => x.line === 'Profit so far')!.amount).toBe(p.profit)
    const orders = await shop.db.order.aggregate({ where: { status: 'confirmed' }, _sum: { taxable: true } })
    const refunds = await shop.db.refund.aggregate({ _sum: { taxable: true } })
    expect(-(await bal('sales')) - (await bal('returns')) - (await bal('discounts'))).toBe(orders._sum.taxable! - refunds._sum.taxable!)
  })
})

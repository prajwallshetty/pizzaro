import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { PERM_IDS, permsOf } from '@/lib/perms'
import { docText } from '@/lib/print/layout'
import { actions } from '@/lib/server/actions'
import { hashPin, type SessionUser } from '@/lib/server/auth'
import { balances } from '@/lib/server/books'
import { profitability } from '@/lib/server/costing'
import { dayReport } from '@/lib/server/day'
import { getSettings } from '@/lib/server/db'
import { collect, pending } from '@/lib/server/dues'
import { byPeriod, complimentary, givenRows, startOf } from '@/lib/server/given'
import { attachCustomer, cancelOrder, getOrder, listOrders, refundOrder, saveOrder } from '@/lib/server/orders'
import { invoicePdf } from '@/lib/server/pdf'
import { shiftSummary } from '@/lib/server/register'
import { renderJob } from '@/lib/server/render'
import { dashboard, runReport } from '@/lib/server/reports'
import { payStatus, type CartLine } from '@/lib/types'
import { draft, newShop, NOON, ref, sell, type Shop } from './helpers'

const TODAY = '2026-12-30'
const DAY = { from: TODAY, to: TODAY }
let shop: Shop
let boss: SessionUser
let cashier: SessionUser
let manager: number
let cheese: number
beforeAll(async () => {
  shop = await newShop()
  boss = { ...shop.who, role: 'owner', perms: ['any', ...PERM_IDS] } as SessionUser
  cashier = { ...shop.who, role: 'cashier', perms: ['any', ...permsOf('cashier', {})] } as SessionUser
  manager = (await shop.db.user.create({ data: { name: 'Meera', role: 'manager', pinHash: await hashPin('7788') } })).id
  const place = (await shop.db.location.create({ data: { name: 'Kitchen', isDefault: true } })).id
  cheese = (await act('inventory.saveItem', { id: null, name: 'Mozzarella', unit: 'kg', lowLevel: 1, active: true, buyUnit: 'block', buySize: 2 })).id
  const dairy = (await shop.db.supplier.create({ data: { name: 'Dairy' } })).id
  await act('inventory.purchase', { clientRef: ref(), supplierId: dairy, billNo: '', date: TODAY, locationId: place, note: '', paid: 0, method: 'cash', lines: [{ ingredientId: cheese, qty: 10, amount: 4000_00 }] })
  // 110 g at 400 rupees a kilogram: 44 rupees. Packaging 12, other 3.
  await act('recipes.save', { productId: shop.id('Farmhouse'), modifierId: null, lines: [{ ingredientId: cheese, sizeId: shop.size('M'), qty: 100, unit: 'g', wasteBps: 1000 }] })
  await act('costs.save', { productId: shop.id('Farmhouse'), rows: [{ sizeId: null, originalPrice: null, packaging: 12_00, other: 3_00 }] })
})
afterAll(() => shop.close())

const act = <K extends keyof typeof actions>(name: K, input: unknown, user = boss, now = NOON) => actions[name].run({ db: shop.db, input: actions[name].schema.parse(input), user, now } as never) as ReturnType<(typeof actions)[K]['run']>
const farm = (x = {}) => shop.line('Farmhouse', { s: 'M', ...x })
const give = (lines: CartLine[] = [farm()], x = {}, now = NOON) => sell(shop, lines, { comp: { reason: 'Family', note: '' }, payments: [], expectedTotal: 0, ...x }, now)
const bal = async (key: string) => (await balances(shop.db, '9999-12-31')).find((b) => b.key === key)?.balance ?? 0
const books = async () => Object.fromEntries(await Promise.all(['sales', 'cash', 'receivable', 'cgst', 'sgst', 'cogs', 'given', 'given_pack', 'stock'].map(async (k) => [k, await bal(k)])))
const have = async () => Number((await shop.db.stock.findFirstOrThrow({ where: { ingredientId: cheese } })).qty)
const printed = async (orderId: number, kind: 'receipt' | 'kot', columns = 48) => docText(await renderJob(shop.db, await shop.db.printJob.findFirstOrThrow({ where: { orderId, kind }, orderBy: { id: 'desc' } }), { name: 'P', columns }), columns)

describe('a complimentary bill', () => {
  it('is free, closed at once, with a reason, a recipient and its own number', async () => {
    const o = await give([farm({ qty: 2 }), shop.line('Cola')], { comp: { reason: 'Guest / VIP', note: 'Food critic' }, customerName: 'Ravi', mobile: '9876543210' })
    expect(o).toMatchObject({ status: 'confirmed', total: 0, due: 0, subtotal: 0, cgst: 0, sgst: 0, roundOff: 0, payments: [], compReason: 'Guest / VIP', compNote: 'Food critic', customerName: 'Ravi', mobile: '9876543210', freeBy: 'Asha', pointsEarned: 0 })
    expect(o.worth).toBe(2 * 379_00 + o.items[1].freeValue)
    expect(o.invoiceNo).toMatch(/^COMP\/26-27\/\d{6}$/)
    expect(payStatus(o)).toBe('free')
    expect(await shop.db.payment.count({ where: { orderId: o.id } })).toBe(0)
    // The tax invoices keep their own row of numbers.
    const [a, b] = [await sell(shop, [shop.line('Cola')]), (await give(), await sell(shop, [shop.line('Cola')]))]
    expect(Number(b.invoiceNo!.slice(-6)) - Number(a.invoiceNo!.slice(-6))).toBe(1)
  })
  it('needs neither a name nor a number, but a reason from the list', async () => {
    expect((await give()).customerName).toBe('')
    await expect(give([farm()], { comp: { reason: 'Because', note: '' } })).rejects.toThrow('not in the list')
    await expect(give([farm()], { comp: { reason: '', note: '' } })).rejects.toThrow('reason')
    const s = structuredClone(await getSettings(shop.db))
    s.comp.reasons.push('Food festival')
    await act('settings.save', s, { ...boss, role: 'super_admin' } as SessionUser)
    expect((await give([farm()], { comp: { reason: 'Food festival', note: '' } })).compReason).toBe('Food festival')
  })
  it('takes no payment and no discount with it', async () => {
    await expect(give([farm()], { payments: [{ method: 'cash', amount: 100, ref: '' }] })).rejects.toThrow('Nothing is paid')
    await expect(give([farm()], { mode: 'hold' })).rejects.toThrow('confirmed right away')
    expect(await give([farm()], { discount: { kind: 'flat', value: 50_00, offerId: null }, expectedTotal: 0 })).toMatchObject({ total: 0, discount: 0, worth: 379_00 })
  })
  it('works for an order that was on hold', async () => {
    const d = await draft(shop, [farm()], { mode: 'hold' })
    const held = (await saveOrder(shop.db, d, shop.who, undefined, NOON)).order
    const o = (await saveOrder(shop.db, { ...d, mode: 'bill', version: held.version, lines: held.items.map((i) => ({ ...i.config, itemId: i.id, qty: i.qty })), comp: { reason: 'Owner', note: '' }, expectedTotal: 0 }, shop.who, { discount: false, free: true }, NOON)).order
    expect(o).toMatchObject({ id: held.id, status: 'confirmed', total: 0, worth: 379_00, compReason: 'Owner' })
  })
  it('is made once, however often the button is pressed', async () => {
    const was = await have()
    const d = await draft(shop, [farm()], { comp: { reason: 'Friends', note: '' }, payments: [], expectedTotal: 0 })
    const all = await Promise.all([1, 2, 3].map(() => saveOrder(shop.db, d, shop.who, { discount: false, free: true }, NOON)))
    const id = all[0].order.id
    expect(new Set(all.map((x) => x.order.id)).size).toBe(1)
    expect(await have()).toBeCloseTo(was - 0.11, 3)
    expect(await shop.db.journalEntry.count({ where: { source: `given:${id}` } })).toBe(1)
    expect((await shop.db.printJob.findMany({ where: { orderId: id } })).map((j) => j.kind).sort()).toEqual(['kot', 'receipt'])
  })
  it('cannot be changed, refunded, collected or moved to someone else afterwards', async () => {
    const o = await give()
    for (const data of [{ compReason: 'Owner' }, { compReason: null }, { freeBy: 'Somebody' }, { compNote: 'x' }]) await expect(shop.db.order.update({ where: { id: o.id }, data })).rejects.toThrow()
    await expect(shop.db.orderItem.updateMany({ where: { orderId: o.id }, data: { freeValue: 1 } })).rejects.toThrow()
    await expect(refundOrder(shop.db, { clientRef: ref(), orderId: o.id, items: [{ itemId: o.items[0].id, qty: 1 }], method: 'cash', reason: 'mistake', restock: false }, shop.who, 'Boss', NOON)).rejects.toThrow('nothing to refund')
    await expect(collect(shop.db, { clientRef: ref(), orderId: o.id, payments: [{ method: 'cash', amount: 100 }] }, shop.who, NOON)).rejects.toThrow()
    const c = await shop.db.customer.create({ data: { name: 'Zoya', mobile: '9000000077' } })
    await expect(attachCustomer(shop.db, { orderId: o.id, customerId: c.id }, shop.who)).rejects.toThrow('cannot be changed')
  })
})

describe('approval', () => {
  const ask = async (pin?: string, x = {}) => ({ ...(await draft(shop, [farm()], { comp: { reason: 'Promotional', note: '' }, payments: [], expectedTotal: 0 })), pin, ...x })
  it('asks a cashier for a manager PIN and records both people', async () => {
    await expect(act('orders.save', await ask(), cashier)).rejects.toThrow("manager's PIN")
    await expect(act('orders.save', await ask('0000'), cashier)).rejects.toThrow('Wrong PIN')
    const { order } = await act('orders.save', await ask('7788'), cashier)
    expect(order).toMatchObject({ userName: 'Asha', freeBy: 'Meera', compReason: 'Promotional' })
    expect(await shop.db.order.findUniqueOrThrow({ where: { id: order.id } })).toMatchObject({ freeByPin: true })
    const log = (await act('orders.detail', { id: order.id })).log.map((l) => l.text).join('\n')
    expect(log).toContain('complimentary bill (Promotional)')
    expect(log).toContain('approved by Meera')
    expect((await complimentary(shop.db, { ...DAY, approval: 'pin' })).bills.map((b) => b.id)).toEqual([order.id])
  })
  it('lets someone with the permission do it alone', async () => {
    const meera = { id: manager, name: 'Meera', role: 'manager', perms: ['any', ...permsOf('manager', {})] } as SessionUser
    expect((await act('orders.save', await ask(), meera)).order.freeBy).toBe('Meera')
    const allowed = { ...cashier, perms: [...cashier.perms, 'bill.free'] } as SessionUser
    expect((await act('orders.save', await ask(), allowed)).order.freeBy).toBe('Asha')
  })
  it('shows the cost only to people who see reports', async () => {
    const o = await give()
    expect((await act('orders.detail', { id: o.id }, cashier)).given).toBeNull()
    expect((await act('orders.detail', { id: o.id })).given).toEqual({ ingredients: 44_00, packaging: 15_00, uncosted: false })
  })
})

describe('stock and accounts', () => {
  it('takes ingredients out of stock and books them as complimentary expense', async () => {
    const [was, a] = [await have(), await books()]
    const o = await give([farm({ qty: 2 })])
    const b = await books()
    expect(await have()).toBeCloseTo(was - 0.22, 3)
    const moved = Object.fromEntries(Object.keys(a).map((k) => [k, b[k] - a[k]]).filter(([, v]) => v))
    expect(moved).toEqual({ stock: -88_00, given: 118_00, given_pack: -30_00 })
    expect(await shop.db.journalEntry.count({ where: { source: { endsWith: `:${o.id}` }, kind: 'sale' } })).toBe(0)

    await cancelOrder(shop.db, { orderId: o.id, reason: 'mistake', restock: true }, shop.who, 'Meera', true, NOON)
    expect(await books()).toEqual(a)
    expect(await have()).toBeCloseTo(was, 3)
  })
  it('keeps the food as waste when a cancelled one was already made', async () => {
    const a = await books()
    const o = await give()
    await cancelOrder(shop.db, { orderId: o.id, reason: 'mistake', restock: false }, shop.who, 'Meera', true, NOON)
    const b = await books()
    expect([b.given - a.given, b.given_pack - a.given_pack, b.stock - a.stock]).toEqual([0, 0, -44_00])
  })
  it('moves only the free part of a bill that is otherwise paid', async () => {
    const a = await books()
    await sell(shop, [farm(), farm({ free: true })])
    const b = await books()
    expect([b.cogs - a.cogs, b.given - a.given]).toEqual([44_00, 59_00])
  })
  it('leaves the cost with the ingredients when the shop wants that', async () => {
    const s = structuredClone(await getSettings(shop.db))
    await shop.db.setting.update({ where: { id: 'settings' }, data: { value: { ...s, comp: { ...s.comp, ledger: 'cogs' } } } })
    const a = await books()
    await give()
    const b = await books()
    expect([b.cogs - a.cogs, b.given - a.given]).toEqual([44_00, 0])
    await shop.db.setting.update({ where: { id: 'settings' }, data: { value: s } })
  })
})

describe('printing', () => {
  it('prints a KOT like any other and a bill nobody can take for an open one', async () => {
    const o = await give([farm({ note: 'Well done' })], { customerName: 'Ravi' })
    for (const columns of [48, 32]) {
      const bill = await printed(o.id, 'receipt', columns)
      expect(bill).toContain('COMPLIMENTARY')
      expect(bill).toContain('NOT FOR PAYMENT')
      expect(bill).toMatch(/Original menu value\s+379\.00/)
      expect(bill).toMatch(/Complimentary discount\s+-379\.00/)
      expect(bill).toMatch(/AMOUNT PAYABLE\s+Rs\.0\.00/)
      expect(bill).not.toMatch(/PAYMENT PENDING|TO BE PAID|TAX INVOICE|\bPAID\b|Paid by/)
    }
    const kot = await printed(o.id, 'kot')
    for (const t of ['Farmhouse', 'Well done', o.orderNo]) expect(kot).toContain(t)
    expect((await invoicePdf(o, await getSettings(shop.db))).subarray(0, 5).toString()).toBe('%PDF-')
  })
})

describe('sales, collections and reports', () => {
  it('changes none of the sales figures and is not owed by anyone', async () => {
    const look = async () => {
      const [dash, day, shift, paid, owed] = [await dashboard(shop.db, TODAY), await dayReport(shop.db, TODAY), await shiftSummary(shop.db, (await shop.db.shift.findFirstOrThrow())), await act('reports.run', { id: 'payments', ...DAY }), await pending(shop.db, { show: 'open', ...DAY }, NOON)]
      const earned = await profitability(shop.db, DAY)
      return { now: dash.now, bills: dash.bills, collected: dash.collected, types: dash.types, top: dash.top, cashiers: dash.cashiers, due: dash.due, day: [day.bills, day.sales, day.average, day.payments, day.outstanding], shift: [shift.bills, shift.sales, shift.expectedCash], paid, owed: owed.totals, earned: [earned.totals, earned.products] }
    }
    await sell(shop, [farm()])
    const a = await look()
    await give([farm({ qty: 3 })])
    expect(await look()).toEqual(a)
  })
  it('shows what it sells for and what it cost, by reason, product, person and period', async () => {
    const from = '2027-02-01'
    const at = (d: string) => Date.parse(`${d}T12:00:00+05:30`)
    await give([farm({ qty: 2 })], { comp: { reason: 'Staff meal', note: '' } }, at('2027-02-02'))
    await give([farm(), shop.line('Cola')], { comp: { reason: 'Marketing', note: 'Launch' }, customerName: 'Ravi' }, at('2027-02-03'))
    await sell(shop, [farm(), farm({ free: true })], {}, at('2027-03-01'))
    const all = await complimentary(shop.db, { from, to: '2027-03-31' })
    const cola = all.products.find((p) => p.name === 'Cola')!.worth
    expect(all.totals).toMatchObject({ orders: 2, bills: 3, qty: 5, worth: 4 * 379_00 + cola, ingredients: 176_00, packaging: 48_00, other: 12_00, cost: 236_00 })
    expect(all.reasons.map((r) => [r.name, r.cost])).toEqual([['Staff meal', 118_00], ['Marketing', 59_00], ['Single items on paid bills', 59_00]])
    expect(all.products[0]).toMatchObject({ qty: 4, cost: 236_00 })
    expect(all.staff).toMatchObject([{ name: 'Asha', bills: 3 }])
    expect(all.periods.month.map((m) => [m.name, m.bills])).toEqual([['2027-02-01', 2], ['2027-03-01', 1]])
    expect(all.periods.week.map((m) => m.name)).toEqual(['2027-02-01', '2027-03-01'])
    expect(all.uncosted).toEqual({ qty: 1, worth: cola })
    expect((await complimentary(shop.db, { from, to: '2027-03-31', reason: 'Marketing', productId: shop.id('Cola') })).totals).toMatchObject({ orders: 1, qty: 1, worth: cola })
    expect((await complimentary(shop.db, { from, to: '2027-03-31', user: 'Nobody' })).totals.bills).toBe(0)
    expect(byPeriod(await givenRows(shop.db, { from, to: '2027-02-28' }), 'day').map((x) => x.name)).toEqual(['2027-02-02', '2027-02-03'])

    for (const id of ['free', 'free-reasons', 'free-products', 'free-staff', 'free-daily', 'free-weekly', 'free-monthly']) {
      const r = await runReport(shop.db, id, { from, to: '2027-03-31' }, PERM_IDS)
      expect(r.totals).toMatchObject({ worth: 4 * 379_00 + cola, cost: 236_00 })
    }
  })
  it('puts today on the dashboard, and splits food cost in the profit estimate', async () => {
    const a = await dashboard(shop.db, TODAY)
    await give([farm({ qty: 2 })], { comp: { reason: 'Management', note: '' } })
    const b = await dashboard(shop.db, TODAY)
    expect([b.given.orders - a.given.orders, b.given.worth - a.given.worth, b.given.cost - a.given.cost]).toEqual([1, 758_00, 118_00])
    expect(b.given.top[0].name).toContain('Farmhouse')
    expect(b.given.reasons.find((r) => r.name === 'Management')).toMatchObject({ cost: 118_00, worth: 758_00 })
    expect([b.profit.food - a.profit.food, b.profit.given - a.profit.given, b.profit.profit - a.profit.profit]).toEqual([0, 88_00, -88_00])
  })
  it('is found by its payment status, and never among paid or unpaid bills', async () => {
    const o = await give()
    const ids = async (pay: 'free' | 'paid' | 'unpaid' | 'partial') => (await listOrders(shop.db, { pay })).orders.map((x) => x.id)
    expect(await ids('free')).toContain(o.id)
    for (const p of ['paid', 'unpaid', 'partial'] as const) expect(await ids(p)).not.toContain(o.id)
    expect((await getOrder(shop.db, o.id)).due).toBe(0)
  })
  it('starts weeks on Monday', () => {
    expect([startOf('2027-01-03', 'week'), startOf('2027-01-04', 'week'), startOf('2027-01-31', 'month')]).toEqual(['2026-12-28', '2027-01-04', '2027-01-01'])
  })
})

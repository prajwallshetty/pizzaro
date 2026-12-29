import { PERM_IDS } from '@/lib/perms'
import { afterAll, beforeAll, expect, it } from 'vitest'
import writeExcel from 'write-excel-file/node'
import readExcel from 'read-excel-file/node'
import { actions } from '@/lib/server/actions'
import { can, permsOf } from '@/lib/perms'
import type { Role } from '@/lib/types'
import { closeDays } from '@/lib/server/day'
import { hashPin, pinMatches } from '@/lib/server/auth'
import { getSettings, inTx } from '@/lib/server/db'
import { importMenu, menuToExcel, reportToExcel } from '@/lib/server/excel'
import { getMenu } from '@/lib/server/menu'
import { cancelOrder, refundOrder } from '@/lib/server/orders'
import { addExpense, closeShift } from '@/lib/server/register'
import { allReports, runReport } from '@/lib/server/reports'
import { recordPurchase } from '@/lib/server/stock'
import { newShop, NOON, ref, sell, type Shop } from './helpers'

let shop: Shop
const day = { from: '2026-12-30', to: '2026-12-30' }
const as = (role: Role) => ({ id: shop.who.id, name: 'Asha', role, perms: permsOf(role, {}) })
const act = <K extends keyof typeof actions>(name: K, input: unknown, role: Role = 'super_admin') => {
  const a = actions[name] as { schema: { parse: (x: unknown) => unknown }; run: (c: unknown) => Promise<any> }
  return a.run({ db: shop.db, input: a.schema.parse(input), user: as(role), now: NOON })
}

beforeAll(async () => {
  shop = await newShop()
  const { db } = shop
  const kitchen = await db.location.create({ data: { name: 'Kitchen', isDefault: true } })
  const cheese = await db.ingredient.create({ data: { name: 'Mozzarella', unit: 'g' } })
  await inTx(db, (tx) => recordPurchase(tx, { clientRef: ref(), gst: 0, supplierId: null, billNo: '7', date: day.from, locationId: kitchen.id, note: '', lines: [{ ingredientId: cheese.id, qty: 10000, amount: 4000_00 }] }, 'Asha'))
  await db.recipeLine.create({ data: { productId: shop.id('Margherita'), sizeId: null, ingredientId: cheese.id, qty: 100 } })

  const a = await sell(shop, [shop.line('Margherita', { s: 'M', qty: 2 })], { type: 'dine_in' }) // 558 + 5% = 585.90 -> 586
  await sell(shop, [shop.line('Cola', { qty: 5 })], { payments: [{ method: 'upi', amount: 200_00, ref: '' }, { method: 'cash', amount: 84_00, ref: '' }], discount: { kind: 'percent', value: 1000, offerId: null } }) // 300-30 = 270 -> 283.50 -> 284
  const c = await sell(shop, [shop.line('Margherita', { s: 'M' })])
  await cancelOrder(db, { orderId: c.id, reason: 'dropped', restock: false }, shop.who, 'Boss', true, NOON)
  await refundOrder(db, { clientRef: ref(), orderId: a.id, items: [{ itemId: a.items[0].id, qty: 1 }], method: 'cash', reason: 'late', restock: false }, shop.who, 'Boss', NOON) // 293
  await addExpense(db, { date: day.from, category: 'Gas', amount: 50_00, method: 'upi', note: '', fromDrawer: false }, shop.who, NOON)
  await closeShift(db, 1000_00, '', shop.who)
})
afterAll(() => shop.close())

const totals = async (id: string) => (await runReport(shop.db, id, day, PERM_IDS)).totals!

it('agrees with itself across reports', async () => {
  expect(await totals('daily')).toMatchObject({ bills: 2, gross: 858_00, discount: 30_00, taxable: 828_00, total: 870_00, refunds: 293_00, net: 577_00 })
  expect(await totals('weekly')).toMatchObject({ total: 870_00 })
  expect(await totals('slow')).toMatchObject({ qty: 7, net: 870_00 })
  expect(await totals('expenses-daily')).toMatchObject({ total: 50_00, 'c:Gas': 50_00 })
  expect(await totals('monthly')).toMatchObject({ total: 870_00 })
  expect(await totals('products')).toMatchObject({ qty: 7, net: 870_00, refunded: 1 })
  expect(await totals('categories')).toMatchObject({ net: 870_00 })
  expect(await totals('types')).toMatchObject({ bills: 2, total: 870_00 })
  expect(await totals('hours')).toMatchObject({ total: 870_00 })
  expect(await totals('payments')).toMatchObject({ amount: 870_00, refunds: 293_00, net: 577_00 })
  expect(await totals('cashiers')).toMatchObject({ bills: 2, cancelled: 1, total: 870_00 })
  expect(await totals('discounts')).toMatchObject({ bill: 30_00 })
  expect(await totals('cancelled')).toMatchObject({ total: 293_00 })
  expect(await totals('refunds')).toMatchObject({ amount: 293_00 })
  const gst = await totals('gst')
  const inv = await totals('invoices')
  expect(gst).toMatchObject({ taxable: inv.taxable, cgst: inv.cgst, sgst: inv.sgst })
  // 3 pizzas' cheese left the shelf: 2 sold, 1 cancelled after making. The refund brought none back.
  expect(await totals('consumption')).toMatchObject({ usedValue: 3 * 40_00 })
})

it('estimates profit from sales without GST, food used and expenses', async () => {
  const p = await totals('profit')
  const refund = (await shop.db.refund.findFirstOrThrow()).taxable
  expect(p.amount).toBe(828_00 - refund - 120_00 - 50_00)
})

it('runs every report and exports it to Excel', async () => {
  for (const r of allReports()) {
    const report = await runReport(shop.db, r.id, day, PERM_IDS)
    const sheet = (await readExcel(await reportToExcel(report))) as unknown as { data: unknown[][] }[]
    expect(sheet[0].data[0]).toEqual(report.columns.map((c) => c.label || null))
    expect(sheet[0].data).toHaveLength(1 + report.rows.length + (report.totals ? 1 : 0))
  }
})

it('builds the dashboard', async () => {
  const d = await act('dashboard.get', { span: 'day' })
  expect(d).toMatchObject({ today: '2026-12-30', now: { bills: 2, sales: 870_00, net: 577_00, average: 435_00 }, shift: null })
  expect(d.top[0]).toMatchObject({ name: 'Cola', qty: 5 })
  expect(d.trend.at(-1).total).toBe(870_00)
  expect(d.now.discount).toBe(30_00)
  expect(d.cancelled).toEqual({ count: 1, total: 293_00 })
  expect(d.categories.reduce((a: number, c: { total: number }) => a + c.total, 0)).toBe(870_00)
  for (const span of ['week', 'month']) expect(await act('dashboard.get', { span })).toMatchObject({ now: { sales: 870_00 } })
})

it('exports the menu, and importing it again changes nothing', async () => {
  const before = await getMenu(shop.db)
  const r = await inTx(shop.db, async (tx) => importMenu(tx, await menuToExcel(tx)))
  expect(r).toMatchObject({ added: 0, newCategories: [], newSizes: [] })
  const strip = (m: typeof before) => JSON.stringify({ p: m.products.map(({ slots: _, ...p }) => p), g: m.groups, c: m.categories })
  expect(strip(await getMenu(shop.db))).toBe(strip(before))
})

it('imports new items, and lists every problem without saving anything', async () => {
  const sheet = (rows: (string | number | null)[][]) => writeExcel([{ sheet: 'Products', data: [['Category', 'Subcategory', 'Product', 'Price', 'Small 7"'], ...rows] }]).toBuffer()
  const good = await sheet([['Pizza', 'Veg Pizza', 'Garden Fresh', null, 189], ['Soups', null, 'Tomato Soup', 99, null]])
  expect(await inTx(shop.db, (tx) => importMenu(tx, good))).toMatchObject({ added: 2, newCategories: ['Soups'] })
  const bad = await sheet([['Pizza', null, 'X', 'abc', null], ['Pizza', null, 'Y', 10, 20], ['Soups', null, 'Never saved', 5, null]])
  await expect(inTx(shop.db, (tx) => importMenu(tx, bad))).rejects.toMatchObject({ code: 'BAD_ROWS', data: expect.arrayContaining([expect.stringContaining('row 2'), expect.stringContaining('row 3')]) })
  expect(await shop.db.product.count({ where: { name: 'Never saved' } })).toBe(0)
})

it('hashes PINs and keeps cashiers away from standing discounts', async () => {
  const h = await hashPin('4821')
  expect(h).not.toContain('4821')
  expect([await pinMatches(h, '4821'), await pinMatches(h, '4822')]).toEqual([true, false])
  const c = { id: null, name: 'Ravi', mobile: '9876543210', address: '', gstin: '', note: '', birthday: null, discountBps: 9000 }
  await expect(act('customers.save', c, 'cashier')).rejects.toMatchObject({ code: 'FORBIDDEN' })
  await act('customers.save', { ...c, discountBps: 500 }, 'manager')
  await expect(act('customers.save', c, 'manager')).rejects.toMatchObject({ code: 'TAKEN' })
})

it('edits products and extras without touching old bills', async () => {
  const m = await getMenu(shop.db)
  const p = m.products.find((x) => x.name === 'Margherita')!
  const { slots: _s, ...rest } = p
  await act('menu.saveProduct', { ...rest, name: 'Margherita Classic', prices: { ...p.prices, [shop.size('M')]: 299_00 }, slots: [] })
  expect((await getMenu(shop.db)).products.find((x) => x.id === p.id)).toMatchObject({ name: 'Margherita Classic', groupIds: p.groupIds })
  expect(await shop.db.orderItem.count({ where: { name: 'Margherita', unitPrice: 279_00 } })).toBe(2)
  const g = m.groups.find((x) => x.name === 'Toppings')!
  await act('menu.saveGroup', { ...g, modifiers: g.modifiers.slice(1) })
  expect((await getMenu(shop.db)).groups.find((x) => x.id === g.id)!.modifiers).toHaveLength(g.modifiers.length - 1)
  expect((await act('audit.list', { q: 'price changed', before: null }))[0].summary).toContain('₹279')
})

it('writes the day report by itself once the day is over, and only once', async () => {
  await closeDays(shop.db, NOON)
  expect(await shop.db.dayReport.count()).toBe(0) // still open for business
  await closeDays(shop.db, NOON + 86_400_000)
  await closeDays(shop.db, NOON + 86_400_000)
  const [r] = await act('days.list', {})
  expect(r).toMatchObject({ date: day.from, bills: 2, sales: 870_00, net: 577_00 })
  expect(await shop.db.dayReport.count()).toBe(1)
  expect(await act('days.get', { date: day.from })).toMatchObject({ discount: 30_00, cancelled: { count: 1, amount: 293_00 }, expenses: [{ category: 'Gas', amount: 50_00 }] })
  expect(await shop.db.printJob.count({ where: { kind: 'day' } })).toBe(1)
})

it('lets a super admin change what a role may do, and nobody else', async () => {
  const s = await act('settings.get', {})
  const changed = { ...s, permissions: { cashier: ['pos', 'reports'] } }
  await expect(act('settings.save', changed, 'owner')).rejects.toMatchObject({ code: 'FORBIDDEN' })
  await act('settings.save', changed)
  const { permissions } = await getSettings(shop.db)
  const cashier = { perms: permsOf('cashier', permissions) }
  expect([can(cashier, 'reports'), can(cashier, 'expenses')]).toEqual([true, false])
  await expect(act('staff.save', { id: null, name: 'Boss', role: 'super_admin', pin: '7788', active: true }, 'owner')).rejects.toMatchObject({ code: 'FORBIDDEN' })
  await act('settings.save', s)
})

it('counts things sold as they are bought', async () => {
  await act('recipes.direct', { productId: shop.id('Cola') })
  const item = await shop.db.ingredient.findUniqueOrThrow({ where: { name: 'Cola' } })
  expect(item.unit).toBe('pcs')
  await expect(act('recipes.direct', { productId: shop.id('Cola') })).rejects.toMatchObject({ code: 'HAS_RECIPE' })
})

import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { cancelOrder, getOrder, mergeOrders, refundOrder, saveOrder, splitOrder } from '@/lib/server/orders'
import { closeShift, openShift } from '@/lib/server/register'
import type { KotLine } from '@/lib/types'
import { draft, newShop, NOON, ref, sell, type Shop, sentWithoutBill } from './helpers'

let shop: Shop
beforeAll(async () => {
  shop = await newShop((s) => {
    s.loyalty = { enabled: true, earnPer100: 5, pointValue: 25, minRedeem: 10 }
  })
})
afterAll(() => shop.close())

const kots = async (orderId: number) =>
  (await shop.db.kot.findMany({ where: { orderId }, orderBy: { id: 'asc' } })).map((k) => ({ kind: k.kind, lines: (k.lines as KotLine[]).map((l) => `${l.qty} ${l.name}`) }))
const save = (o: Parameters<typeof saveOrder>[1], allow = true) => saveOrder(shop.db, o, shop.who, { discount: allow, free: allow }, NOON)

describe('billing', () => {
  it('saves bill, payment, invoice number, KOT and print jobs together', async () => {
    const o = await sell(shop, [shop.line('Margherita', { s: 'M', modIds: [shop.mod('Extra Cheese')], qty: 2 }), shop.line('Cola')])
    // (279 + 60) x 2 + 60 = 738; GST 5% = 36.90; 774.90 -> 775
    expect(o).toMatchObject({ status: 'confirmed', subtotal: 738_00, cgst: 18_45, sgst: 18_45, roundOff: 10, total: 775_00, invoiceNo: 'INV/26-27/000001', orderNo: '001' })
    expect(o.payments).toEqual([{ method: 'cash', amount: 775_00, ref: '' }])
    const jobs = await shop.db.printJob.findMany({ where: { orderId: o.id }, include: { printer: true }, orderBy: { id: 'asc' } })
    expect(jobs.map((j) => [j.kind, j.printer?.name])).toEqual([['kot', 'Oven'], ['kot', 'Bar'], ['receipt', 'Till']])
  })

  it('prices a combo with its extras and sends each part to its own kitchen', async () => {
    const combo = shop.menu.products.find((p) => p.isCombo)!
    const choices = combo.slots.map((s) => s.options[1].id)
    const o = await sell(shop, [shop.line(combo.name, { choices })])
    expect(o.items[0].unitPrice).toBe(459_00) // 399 + 60 for Farmhouse
    const jobs = await shop.db.printJob.findMany({ where: { orderId: o.id, kind: 'kot' }, orderBy: { id: 'asc' } })
    expect(jobs.map((j) => (j.payload as { lines: KotLine[] }).lines[0].parts)).toEqual([['Farmhouse (Medium 10")', 'French Fries'], ['Lemon Soda']])
  })

  it('records several payment methods, and refuses ones that do not add up', async () => {
    const lines = [shop.line('Farmhouse', { s: 'S' })] // 199 + 5% = 208.95 -> 209
    const o = await sell(shop, lines, { payments: [{ method: 'cash', amount: 100_00, ref: '' }, { method: 'upi', amount: 109_00, ref: 'a1' }] })
    expect(o.payments.map((p) => p.method)).toEqual(['cash', 'upi'])
    await expect(sell(shop, lines, { payments: [{ method: 'cash', amount: 100_00, ref: '' }] })).rejects.toThrow('do not add up')
  })

  it('never bills one cart twice, even when sent ten times at once', async () => {
    const o = await draft(shop, [shop.line('Brownie')])
    const all = await Promise.all(Array.from({ length: 10 }, () => save(o)))
    expect(new Set(all.map((r) => r.order.id)).size).toBe(1)
    expect(all.filter((r) => !r.duplicate)).toHaveLength(1)
    expect(await shop.db.kot.count({ where: { orderId: all[0].order.id } })).toBe(1)
    await expect(save({ ...o, note: 'x' })).rejects.toMatchObject({ code: 'ALREADY_BILLED' })
  })

  it('gives different numbers to bills made at the same moment', async () => {
    const all = await Promise.all(Array.from({ length: 12 }, () => sell(shop, [shop.line('Cola')])))
    expect(new Set(all.map((o) => o.invoiceNo)).size).toBe(12)
    expect(new Set(all.map((o) => o.orderNo)).size).toBe(12)
  })

  it('refuses a stale price, a sold-out item and an unfinished combo', async () => {
    await expect(sell(shop, [shop.line('Cola')], { expectedTotal: 1 })).rejects.toMatchObject({ code: 'MENU_CHANGED' })
    await shop.db.product.update({ where: { id: shop.id('Brownie') }, data: { available: false } })
    await expect(sell(shop, [shop.line('Brownie')])).rejects.toMatchObject({ code: 'SOLD_OUT' })
    await shop.db.product.update({ where: { id: shop.id('Brownie') }, data: { available: true } })
    await expect(save({ ...(await draft(shop, [shop.line('Cola')])), lines: [shop.line('Meal for One')] })).rejects.toThrow('choose every part')
  })

  it('applies offers by their rules', async () => {
    const offer = await shop.db.offer.create({ data: { name: 'Pizza Wednesday', isPercent: true, value: 2000, minBill: 500_00, maxDiscount: 100_00, days: [3] } })
    const discount = { kind: 'offer' as const, value: 0, offerId: offer.id }
    const o = await sell(shop, [shop.line('Margherita', { s: 'L', qty: 2 })], { discount }) // 858, 20% = 171.60, limit 100
    expect(o).toMatchObject({ billDiscount: 100_00, discountLabel: 'Pizza Wednesday' })
    await expect(save({ ...(await draft(shop, [shop.line('Cola')])), discount })).rejects.toThrow('Needs a bill of ₹500')
    await expect(sell(shop, [shop.line('Margherita', { s: 'L', qty: 2 })], { discount, expectedTotal: 1 }, NOON + 86_400_000)).rejects.toThrow('Not valid today')
  })

  it('needs approval for a large manual discount', async () => {
    const o = await draft(shop, [shop.line('Cola')], { discount: { kind: 'percent', value: 2000, offerId: null } })
    await expect(save(o, false)).rejects.toMatchObject({ code: 'APPROVAL_NEEDED' })
    expect((await save(o, true)).order.billDiscount).toBe(12_00)
  })

  it('protects confirmed bills in the database itself', async () => {
    const o = await sell(shop, [shop.line('Cola')])
    await expect(shop.db.order.update({ where: { id: o.id }, data: { total: 1 } })).rejects.toThrow('cannot be changed')
    await expect(shop.db.orderItem.updateMany({ where: { orderId: o.id }, data: { qty: 9 } })).rejects.toThrow('cannot be changed')
    await expect(shop.db.payment.deleteMany({ where: { orderId: o.id } })).rejects.toThrow('cannot be changed')
  })
})

describe('hold, split and orders from before they closed with their KOT', () => {
  it('tells the kitchen nothing on hold, then only the differences', async () => {
    const a = await draft(shop, [shop.line('Margherita', { s: 'M', qty: 2 }), shop.line('Cola')], { mode: 'hold', type: 'dine_in', tableName: 'T1' })
    let o = (await save(a)).order
    expect(o).toMatchObject({ status: 'held', invoiceNo: null })
    expect(await kots(o.id)).toEqual([])

    const again = (lines: typeof o.items, x: object) => draft(shop, lines.map((i) => ({ ...i.config, itemId: i.id, qty: i.qty })), { clientRef: o.clientRef, version: o.version, type: 'dine_in', tableName: 'T1', ...x })
    // No KOT without a bill any more, except for orders the kitchen had already.
    await expect(save(await again(o.items, { mode: 'kitchen' }))).rejects.toMatchObject({ code: 'BILL_FIRST' })
    await shop.db.order.update({ where: { id: o.id }, data: { status: 'open' } })
    o = (await save(await again(o.items, { mode: 'kitchen' }))).order
    expect(o.status).toBe('open')
    expect(await kots(o.id)).toEqual([{ kind: 'new', lines: ['2 Margherita', '1 Cola'] }])

    // One pizza less, no cola, a brownie more.
    const next = await again([{ ...o.items[0], qty: 1 }], { mode: 'kitchen' })
    next.lines.push(shop.line('Brownie'))
    next.expectedTotal = (await draft(shop, next.lines)).expectedTotal
    o = (await save(next)).order
    expect((await kots(o.id))[1]).toEqual({ kind: 'change', lines: ['-1 Cola', '-1 Margherita', '1 Brownie'] })

    // Billing without changes prints no new ticket.
    o = (await save(await again(o.items, { mode: 'bill' }))).order
    expect(o.status).toBe('confirmed')
    expect(await kots(o.id)).toHaveLength(2)
  })

  it('tells the kitchen when only the table or note changes', async () => {
    let o = await sentWithoutBill(shop, [shop.line('Cola')], { type: 'dine_in' })
    const same = async (x: object) => draft(shop, o.items.map((i) => ({ ...i.config, itemId: i.id, qty: i.qty })), { clientRef: o.clientRef, version: o.version, mode: 'kitchen', type: 'dine_in', ...x })
    o = (await save(await same({ tableName: '5' }))).order
    expect(o).toMatchObject({ tableName: '5', status: 'open', items: [{ name: 'Cola', qty: 1, sentQty: 1 }] })
    expect(await kots(o.id)).toHaveLength(2)
    // Nothing new: no ticket.
    await save(await same({ tableName: '5', customerName: 'Ravi' }))
    expect(await kots(o.id)).toHaveLength(2)
  })

  it('stops two screens from overwriting each other', async () => {
    const a = await draft(shop, [shop.line('Cola')], { mode: 'hold' })
    await save(a)
    await save({ ...a, version: 1, note: 'first' })
    await expect(save({ ...a, version: 1, note: 'second' })).rejects.toMatchObject({ code: 'CHANGED_ELSEWHERE' })
  })

  it('splits an order into two bills without telling the kitchen twice', async () => {
    const o = await sentWithoutBill(shop, [shop.line('Farmhouse', { s: 'M', qty: 3 }), shop.line('Cola', { qty: 2 })])
    const x = { orderId: o.id, version: o.version, clientRef: ref(), items: [{ itemId: o.items[0].id, qty: 1 }, { itemId: o.items[1].id, qty: 2 }] }
    const { first, second } = await splitOrder(shop.db, x, shop.who, NOON)
    expect(first.items.map((i) => [i.name, i.qty, i.sentQty])).toEqual([['Farmhouse', 2, 2]])
    expect(second.items.map((i) => [i.name, i.qty, i.sentQty])).toEqual([['Farmhouse', 1, 1], ['Cola', 2, 2]])
    expect(first.subtotal + second.subtotal).toBe(o.subtotal)
    expect((await splitOrder(shop.db, x, shop.who, NOON)).second.id).toBe(second.id)
    const paid = (await save(await draft(shop, second.items.map((i) => ({ ...i.config, itemId: i.id, qty: i.qty })), { clientRef: second.clientRef, version: second.version }))).order
    expect(paid.status).toBe('confirmed')
    expect(await kots(second.id)).toEqual([])
  })
})

describe('cancel and refund', () => {
  it('sends cancel tickets only to kitchens that got the order', async () => {
    const o = await sell(shop, [shop.line('Farmhouse', { s: 'S' }), shop.line('Cola')])
    await shop.db.printJob.updateMany({ where: { orderId: o.id, printerId: shop.oven.id }, data: { status: 'printed' } })
    const c = await cancelOrder(shop.db, { orderId: o.id, reason: 'Wrong item entered', restock: true }, shop.who, 'Boss', true, NOON)
    expect(c).toMatchObject({ status: 'cancelled', cancelledBy: 'Boss' })
    expect((await kots(o.id))[1]).toEqual({ kind: 'cancel', lines: ['-1 Farmhouse'] })
    const bar = await shop.db.printJob.findMany({ where: { orderId: o.id, printerId: shop.bar.id } })
    expect(bar.map((j) => j.status)).toEqual(['cancelled'])
  })

  it('needs a manager once the kitchen knows', async () => {
    const o = await sentWithoutBill(shop, [shop.line('Cola')])
    await expect(cancelOrder(shop.db, { orderId: o.id, reason: 'none', restock: false }, shop.who, 'Asha', false, NOON)).rejects.toMatchObject({ code: 'APPROVAL_NEEDED' })
  })

  it('refunds item by item to exactly the bill total, tax included', async () => {
    const o = await sell(shop, [shop.line('Margherita', { s: 'S', qty: 3 }), shop.line('Cola')], { discount: { kind: 'flat', value: 77_77, offerId: null } })
    const back = (items: { itemId: number; qty: number }[]) =>
      refundOrder(shop.db, { clientRef: ref(), orderId: o.id, items, method: 'cash', reason: 'cold', restock: false }, shop.who, 'Boss', NOON)
    const [pizza, cola] = o.items
    await back([{ itemId: pizza.id, qty: 1 }])
    await back([{ itemId: pizza.id, qty: 1 }, { itemId: cola.id, qty: 1 }])
    await expect(back([{ itemId: cola.id, qty: 1 }])).rejects.toMatchObject({ code: 'REFUND_QTY' })
    const done = await back([{ itemId: pizza.id, qty: 1 }])
    expect(done.refunded).toBe(o.total)
    for (const k of ['cgst', 'sgst'] as const) expect(done.refunds.reduce((a, r) => a + r[k], 0)).toBe(o[k])
    expect(done.refunds.every((r) => r.taxable + r.cgst + r.sgst === r.amount)).toBe(true)
  })

  it('refunds once when the button is pressed twice', async () => {
    const o = await sell(shop, [shop.line('Cola', { qty: 2 })])
    const r = { clientRef: ref(), orderId: o.id, items: [{ itemId: o.items[0].id, qty: 1 }], method: 'upi', reason: 'spilled', restock: false }
    await Promise.all([refundOrder(shop.db, r, shop.who, 'Boss', NOON), refundOrder(shop.db, r, shop.who, 'Boss', NOON)])
    expect((await getOrder(shop.db, o.id)).refunds).toHaveLength(1)
  })

  it('refuses to cancel a bill from a closed shift', async () => {
    const o = await sell(shop, [shop.line('Cola')])
    await closeShift(shop.db, 0, '', shop.who)
    await expect(sell(shop, [shop.line('Cola')])).rejects.toMatchObject({ code: 'NO_SHIFT' })
    await openShift(shop.db, 5000_00, shop.who, NOON)
    await expect(cancelOrder(shop.db, { orderId: o.id, reason: 'late', restock: true }, shop.who, 'Boss', true, NOON)).rejects.toMatchObject({ code: 'USE_REFUND' })
  })
})

it('earns, spends and takes back loyalty points', async () => {
  const c = await shop.db.customer.create({ data: { name: 'Ravi', mobile: '9876543210' } })
  const points = async () => (await shop.db.customer.findUniqueOrThrow({ where: { id: c.id } })).points
  const a = await sell(shop, [shop.line('Farmhouse', { s: 'L' })], { customerId: c.id }) // 569 + 5% -> 597
  expect([a.total, a.pointsEarned, await points()]).toEqual([597_00, 29, 29])
  const b = await sell(shop, [shop.line('Cola')], { customerId: c.id, points: 20 }) // 60 - 5 = 55 + 5% -> 58, earns 2
  expect([b.pointsDiscount, b.total, await points()]).toEqual([5_00, 58_00, 11])
  await cancelOrder(shop.db, { orderId: b.id, reason: 'mistake', restock: true }, shop.who, 'Boss', true, NOON)
  expect(await points()).toBe(29)
  await expect(sell(shop, [shop.line('Cola')], { customerId: c.id, points: 500, expectedTotal: 1 })).rejects.toThrow('only 29 points')
})

describe('coupons, birthdays and complimentary items', () => {
  const customer = (mobile: string, birthday: string | null = null) => shop.db.customer.create({ data: { name: 'Meera', mobile, birthday } })

  it('takes a coupon only with its code, and only as often as allowed', async () => {
    const offer = await shop.db.offer.create({ data: { name: 'Welcome', code: 'HELLO50', isPercent: false, value: 50_00, minBill: 0, days: [], maxUses: 2, maxPerCustomer: 1 } })
    const use = (customerId: number | null, code?: string) => sell(shop, [shop.line('Cola', { qty: 2 })], { customerId, discount: { kind: 'offer', value: 0, offerId: offer.id, code } })
    const [a, b, c] = [await customer('9000000001'), await customer('9000000002'), await customer('9000000003')]
    await expect(use(a.id)).rejects.toThrow('code is not right')
    await expect(use(null, 'HELLO50')).rejects.toThrow('Add the customer first')
    expect(await use(a.id, 'hello50')).toMatchObject({ billDiscount: 50_00, couponCode: 'HELLO50' })
    await expect(use(a.id, 'HELLO50')).rejects.toThrow('already used')
    // Two tills at the same moment, with one use left.
    const both = await Promise.allSettled([use(b.id, 'HELLO50'), use(c.id, 'HELLO50')])
    expect(both.filter((x) => x.status === 'fulfilled')).toHaveLength(1)
  })

  it('gives a birthday offer only close to the birthday', async () => {
    const offer = await shop.db.offer.create({ data: { name: 'Birthday', isPercent: true, value: 1000, minBill: 0, days: [], birthdayDays: 3 } })
    const discount = { kind: 'offer' as const, value: 0, offerId: offer.id }
    const [near, far] = [await customer('9000000011', '01-01'), await customer('9000000012', '01-10')] // the bill is on 30 December
    expect((await sell(shop, [shop.line('Cola')], { customerId: near.id, discount })).billDiscount).toBe(6_00)
    await expect(save({ ...(await draft(shop, [shop.line('Cola')])), customerId: far.id, discount })).rejects.toThrow('birthday')
  })

  it('gives an item away for nothing, with approval, and still tells the kitchen', async () => {
    const lines = [shop.line('Cola'), shop.line('Brownie', { free: true })]
    await expect(save(await draft(shop, lines), false)).rejects.toMatchObject({ code: 'APPROVAL_NEEDED' })
    const o = (await save(await draft(shop, lines))).order
    expect(o.subtotal).toBe(60_00)
    expect(o.items[1]).toMatchObject({ name: 'Brownie', unitPrice: 0, netTotal: 0 })
    expect(o.items[1].freeValue).toBeGreaterThan(0)
    expect((await kots(o.id)).flatMap((k) => k.lines)).toContain('1 Brownie')
  })

  it('refuses a payment method that is not set up', async () => {
    await expect(sell(shop, [shop.line('Cola')], { payments: [{ method: 'crypto', amount: 63_00, ref: '' }] })).rejects.toThrow()
  })
})

it('joins two tables into one bill without cooking anything again', async () => {
  const a = await sentWithoutBill(shop, [shop.line('Farmhouse', { s: 'S' })], { type: 'dine_in', tableName: '1' })
  const b = await sentWithoutBill(shop, [shop.line('Brownie', { qty: 2 })], { type: 'dine_in', tableName: '2' })
  const m = { orderId: a.id, version: a.version, otherId: b.id }
  const all = await mergeOrders(shop.db, m, shop.who, NOON)
  expect(all.items.map((i) => [i.name, i.qty, i.sentQty])).toEqual([['Farmhouse', 1, 1], ['Brownie', 2, 2]])
  expect(all.subtotal).toBe(a.subtotal + b.subtotal)
  expect(await getOrder(shop.db, b.id)).toMatchObject({ status: 'cancelled', mergedIntoId: a.id, total: 0 })
  expect((await mergeOrders(shop.db, m, shop.who, NOON)).items).toHaveLength(2) // pressed twice
  expect((await kots(a.id))[1]).toEqual({ kind: 'change', lines: [`0 Order ${b.orderNo} is now part of order ${a.orderNo}`] })
  const paid = (await save(await draft(shop, all.items.map((i) => ({ ...i.config, itemId: i.id, qty: i.qty })), { clientRef: all.clientRef, version: all.version, type: 'dine_in', tableName: '1' }))).order
  expect(paid.status).toBe('confirmed')
  expect(await kots(a.id)).toHaveLength(2)
})

it('sells nothing from a part of the menu that is switched off', async () => {
  await shop.db.category.updateMany({ where: { name: 'Drinks' }, data: { available: false } })
  await expect(sell(shop, [shop.line('Cola')])).rejects.toMatchObject({ code: 'SOLD_OUT' })
  await shop.db.category.updateMany({ where: { name: 'Drinks' }, data: { available: true } })
})

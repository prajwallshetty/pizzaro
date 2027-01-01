import { afterAll, beforeAll, expect, it } from 'vitest'
import { cancelOrder, refundOrder, saveOrder } from '@/lib/server/orders'
import { addExpense, closeShift, currentShift, moveCash, voidExpense } from '@/lib/server/register'
import { applyMoves, recordPurchase, stockList } from '@/lib/server/stock'
import { inTx } from '@/lib/server/db'
import { draft, newShop, NOON, ref, sell, type Shop, sentWithoutBill } from './helpers'

let shop: Shop
let cheese: number
let dough: number
let kitchen: number
let store: number
const info = { businessDate: '2026-12-30', userName: 'Asha' }
const buy = (ingredientId: number, qty: number, amount: number) =>
  inTx(shop.db, (tx) => recordPurchase(tx, { clientRef: ref(), gst: 0, supplierId: null, billNo: 'B1', date: '2026-12-30', locationId: kitchen, note: '', lines: [{ ingredientId, qty, amount }] }, 'Asha'))
const stock = async (id: number) => (await stockList(shop.db)).find((s) => s.id === id)!

beforeAll(async () => {
  shop = await newShop()
  kitchen = (await shop.db.location.create({ data: { name: 'Kitchen', isDefault: true } })).id
  store = (await shop.db.location.create({ data: { name: 'Store' } })).id
  cheese = (await shop.db.ingredient.create({ data: { name: 'Mozzarella', unit: 'g', lowLevel: 500 } })).id
  dough = (await shop.db.ingredient.create({ data: { name: 'Dough ball', unit: 'pcs' } })).id
  const m = shop.id('Margherita')
  const f = shop.id('Farmhouse')
  await shop.db.recipeLine.createMany({
    data: [
      { productId: m, sizeId: shop.size('M'), ingredientId: cheese, qty: 120 },
      { productId: f, sizeId: shop.size('M'), ingredientId: cheese, qty: 100 },
      { productId: m, sizeId: null, ingredientId: dough, qty: 1 },
      { productId: f, sizeId: null, ingredientId: dough, qty: 1 },
      { modifierId: shop.mod('Extra Cheese'), sizeId: shop.size('M'), ingredientId: cheese, qty: 50 },
    ],
  })
})
afterAll(() => shop.close())

it('averages the cost over purchases', async () => {
  await buy(cheese, 1000, 400_00) // 40 paise per gram
  await buy(cheese, 1000, 500_00)
  await buy(dough, 100, 1000_00)
  expect(await stock(cheese)).toMatchObject({ total: 2000, avgCost: 45, value: 900_00, low: false })
})

it('uses recipes for variants and add-ons', async () => {
  const o = await sell(shop, [
    shop.line('Margherita', { s: 'M', modIds: [shop.mod('Extra Cheese')], qty: 2 }), // 340 g
    shop.line('Farmhouse', { s: 'M' }), // 100 g
    shop.line('Cola'),
  ])
  expect((await stock(cheese)).total).toBe(1560)
  expect((await stock(dough)).total).toBe(97)
  expect((await shop.db.order.findUniqueOrThrow({ where: { id: o.id } })).cost).toBe(440 * 45 + 3 * 1000)
})

it('puts stock back only when the food was not made', async () => {
  const [a, b] = [await sell(shop, [shop.line('Margherita', { s: 'M' })]), await sell(shop, [shop.line('Margherita', { s: 'M' })])]
  await cancelOrder(shop.db, { orderId: a.id, reason: 'not made', restock: true }, shop.who, 'Boss', true, NOON)
  await refundOrder(shop.db, { clientRef: ref(), orderId: b.id, items: [{ itemId: b.items[0].id, qty: 1 }], method: 'cash', reason: 'burnt', restock: false }, shop.who, 'Boss', NOON)
  expect((await stock(cheese)).total).toBe(1440)
})

it('counts an unpaid order that was already made as wastage', async () => {
  const o = await sentWithoutBill(shop, [shop.line('Margherita', { s: 'M' })])
  expect((await stock(cheese)).total).toBe(1440) // used only when billed
  await cancelOrder(shop.db, { orderId: o.id, reason: 'walked out', restock: false }, shop.who, 'Boss', true, NOON)
  expect((await stock(cheese)).total).toBe(1320)
})

it('moves stock between places, warns when low, and the ledger always matches', async () => {
  await inTx(shop.db, (tx) =>
    applyMoves(tx, [
      { ingredientId: cheese, locationId: kitchen, kind: 'transfer_out', qty: -300.5 },
      { ingredientId: cheese, locationId: store, kind: 'transfer_in', qty: 300.5 },
    ], info),
  )
  expect((await stock(cheese)).byLocation).toEqual({ [kitchen]: 1019.5, [store]: 300.5 })
  await inTx(shop.db, (tx) => applyMoves(tx, [{ ingredientId: cheese, locationId: kitchen, kind: 'wastage', qty: -900 }], info))
  expect(await stock(cheese)).toMatchObject({ total: 420, low: true })
  const ledger = await shop.db.stockMove.aggregate({ where: { ingredientId: cheese }, _sum: { qty: true } })
  expect(Number(ledger._sum.qty)).toBe(420)
})

it('keeps stock right when many tills sell at once', async () => {
  const before = (await stock(dough)).total
  await Promise.all(Array.from({ length: 10 }, () => sell(shop, [shop.line('Farmhouse', { s: 'S' }), shop.line('Margherita', { s: 'S' })])))
  expect((await stock(dough)).total).toBe(before - 20)
})

it('can take ingredients when the kitchen starts, and never twice', async () => {
  const other = await newShop((s) => void (s.pos.stockWhen = 'kitchen'))
  const { db } = other
  const place = (await db.location.create({ data: { name: 'Kitchen', isDefault: true } })).id
  const flour = (await db.ingredient.create({ data: { name: 'Flour', unit: 'g' } })).id
  await inTx(db, (tx) => applyMoves(tx, [{ ingredientId: flour, locationId: place, kind: 'opening', qty: 1000 }], info))
  await db.recipeLine.create({ data: { productId: other.id('Brownie'), ingredientId: flour, qty: 50 } })
  const left = async () => (await stockList(db))[0].total
  const save = async (qty: number, x: object) => (await saveOrder(db, await draft(other, [{ ...other.line('Brownie', { qty }), ...x }], { clientRef: key, version, mode }), other.who, undefined, NOON)).order
  const key = ref()
  let [version, mode] = [0, 'hold' as 'hold' | 'kitchen' | 'bill']
  let o = await save(2, {})
  expect(await left()).toBe(1000)
  await db.order.update({ where: { id: o.id }, data: { status: 'open' } })
  ;[version, mode] = [o.version, 'kitchen']
  o = await save(2, { itemId: o.items[0].id })
  expect(await left()).toBe(900)
  version = o.version
  o = await save(3, { itemId: o.items[0].id })
  expect(await left()).toBe(850)
  ;[version, mode] = [o.version, 'bill']
  o = await save(3, { itemId: o.items[0].id })
  expect([o.status, await left()]).toEqual(['confirmed', 850])
  await cancelOrder(db, { orderId: o.id, reason: 'not made', restock: true }, other.who, 'Boss', true, NOON)
  expect(await left()).toBe(1000)
  await other.close()
})

it('reconciles the cash drawer', async () => {
  const s = (await currentShift(shop.db))!
  const cash = s.summary.expectedCash
  await sell(shop, [shop.line('Cola')], { payments: [{ method: 'cash', amount: 13_00, ref: '' }, { method: 'upi', amount: 50_00, ref: '' }] })
  await moveCash(shop.db, 500_00, 'Change from bank', shop.who)
  await moveCash(shop.db, -200_00, 'To safe', shop.who)
  await moveCash(shop.db, -300_00, 'Owner', shop.who, true)
  await addExpense(shop.db, { date: null, category: 'Gas', amount: 150_00, method: 'cash', note: '', fromDrawer: true }, shop.who, NOON)
  await addExpense(shop.db, { date: null, category: 'Rent', amount: 999_00, method: 'upi', note: '', fromDrawer: false }, shop.who, NOON)
  await addExpense(shop.db, { date: null, category: 'Gas', amount: 70_00, method: 'cash', note: 'typo', fromDrawer: true }, shop.who, NOON)
  await voidExpense(shop.db, (await shop.db.expense.findFirstOrThrow({ where: { note: 'typo' } })).id, shop.who)
  await expect(moveCash(shop.db, -999_999_00, 'too much', shop.who)).rejects.toMatchObject({ code: 'NOT_ENOUGH' })
  const expected = cash + 13_00 + 500_00 - 200_00 - 300_00 - 150_00
  expect((await currentShift(shop.db))!.summary.expectedCash).toBe(expected)
  expect((await currentShift(shop.db))!.summary).toMatchObject({ cashIn: 500_00, cashOut: 200_00, withdrawn: 300_00, cashExpenses: 150_00 })
  const id = await closeShift(shop.db, expected - 20_00, 'short by 20', shop.who)
  expect(await shop.db.shift.findUnique({ where: { id } })).toMatchObject({ expectedCash: expected, countedCash: expected - 20_00 })
  expect(await shop.db.printJob.count({ where: { kind: 'shift' } })).toBe(1)
})

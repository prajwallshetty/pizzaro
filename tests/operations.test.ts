import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { PERM_IDS } from '@/lib/perms'
import { docText, receiptDoc } from '@/lib/print/layout'
import { actions } from '@/lib/server/actions'
import type { SessionUser } from '@/lib/server/auth'
import { balances } from '@/lib/server/books'
import { dayReport } from '@/lib/server/day'
import { getSettings } from '@/lib/server/db'
import { collect, outstandingAt, payHistory, pending } from '@/lib/server/dues'
import { feedbackList, followUp, giveFeedback } from '@/lib/server/feedback'
import { acknowledgeJob, claimNext, markFailed, markPrinted, requestPrint, retryJob, RETRY_DELAYS } from '@/lib/server/jobs'
import { voidPayment } from '@/lib/server/money'
import { listNotifications, markNotifications, savePrefs, sweepNotifications } from '@/lib/server/notifications'
import { attachCustomer, cancelOrder, getOrder, listOrders, refundOrder, saveOrder } from '@/lib/server/orders'
import { invoicePdf } from '@/lib/server/pdf'
import { closeShift, shiftSummary } from '@/lib/server/register'
import { renderJob } from '@/lib/server/render'
import { dashboard, runReport } from '@/lib/server/reports'
import { profitability } from '@/lib/server/costing'
import { orderState, payStatus } from '@/lib/types'
import { draft, newShop, NOON, ref, sell, type Shop } from './helpers'

const TODAY = '2026-12-30'
const HOUR = 3_600_000
let shop: Shop
let boss: SessionUser
beforeAll(async () => {
  shop = await newShop((s) => (s.whatsapp.publicUrl = 'https://bills.example.com'))
  boss = { ...shop.who, role: 'owner', perms: ['any', ...PERM_IDS] } as SessionUser
  // Notifications go to people who were there already; the tests live in the past or future.
  await shop.db.user.updateMany({ data: { createdAt: new Date('2020-01-01') } })
})
afterAll(() => shop.close())

const act = <K extends keyof typeof actions>(name: K, input: unknown, now = NOON) => actions[name].run({ db: shop.db, input: actions[name].schema.parse(input), user: boss, now } as never) as ReturnType<(typeof actions)[K]['run']>
const later = (lines = [shop.line('Margherita', { s: 'M' })], x = {}) => laterPart(0, lines, x)
/** Pay some now, in cash, and leave the rest open. */
async function laterPart(now: number, lines = [shop.line('Margherita', { s: 'M' })], x = {}) {
  const { expectedTotal } = await draft(shop, lines, x)
  return sell(shop, lines, { payments: [...(now ? [{ method: 'cash', amount: now, ref: '' }] : []), { method: 'credit', amount: expectedTotal - now, ref: '' }], ...x })
}
const take = (orderId: number, payments: { method: string; amount: number }[], clientRef = ref(), now = NOON) => collect(shop.db, { clientRef, orderId, payments }, shop.who, now)
const bal = async (key: string) => (await balances(shop.db, '9999-12-31')).find((b) => b.key === key)?.balance ?? 0
const printed = async (orderId: number, kind: 'receipt' | 'kot' | 'payment' | 'refund' | 'cancel') => {
  const job = await shop.db.printJob.findFirstOrThrow({ where: { orderId, kind }, orderBy: { id: 'desc' } })
  return docText(await renderJob(shop.db, job, { name: 'P', columns: 48 }), 48)
}

describe('one order, two tickets', () => {
  it('makes the invoice and the KOT together, for a paid bill', async () => {
    const o = await sell(shop, [shop.line('Margherita', { s: 'M', note: 'Well done', modIds: [shop.mod('Extra Cheese')] })], { payments: undefined, tableName: '7', type: 'dine_in' })
    const jobs = await shop.db.printJob.findMany({ where: { orderId: o.id }, orderBy: { id: 'asc' } })
    expect(jobs.map((j) => [j.kind, j.status]).sort()).toEqual([['kot', 'queued'], ['receipt', 'queued']])
    const [bill, kot] = [await printed(o.id, 'receipt'), await printed(o.id, 'kot')]
    expect(bill).toContain('[QR code]')
    expect(bill).toMatch(/\bPAID\b/)
    expect(bill).not.toContain('PAYMENT PENDING')
    for (const t of ['Margherita', 'MEDIUM', 'Extra Cheese', 'Well done', 'TABLE 7', o.orderNo]) expect(kot).toContain(t)
    expect(kot).not.toMatch(/GST|TOTAL|Rs\.|\d\.\d\d|PAID/)
  })
  it('keeps the invoice whatever happens to the printer, and reports the failure once', async () => {
    const o = await sell(shop, [shop.line('Cola')])
    const fail = async () => {
      const job = (await claimNext(shop.db, shop.till.id, new Date(Date.now() + HOUR)))!
      await markFailed(shop.db, job, 'No connection to the printer', false)
      return job
    }
    let job = await fail()
    while (job.orderId !== o.id) job = await fail()
    for (let i = job.attempts; i <= RETRY_DELAYS.length; i++) {
      expect(await shop.db.notification.count({ where: { jobId: job.id } })).toBe(0) // still trying
      await shop.db.printJob.updateMany({ where: { id: { not: job.id }, status: 'queued', printerId: shop.till.id }, data: { status: 'printed' } })
      job = await fail()
    }
    expect((await getOrder(shop.db, o.id)).invoiceNo).toBeTruthy()
    await sweepNotifications(shop.db, NOON)
    await sweepNotifications(shop.db, NOON)
    const notes = await shop.db.notification.findMany({ where: { jobId: job.id } })
    expect(notes).toMatchObject([{ category: 'print_failed', important: true, resolvedAt: null }])
    // The printer is back: printing again settles it.
    expect(await retryJob(shop.db, job.id)).toBe(true)
    expect(await retryJob(shop.db, job.id)).toBe(false)
    const again = (await claimNext(shop.db, shop.till.id, new Date(Date.now() + HOUR)))!
    expect(again.id).toBe(job.id)
    await markPrinted(shop.db, again.id)
    expect((await shop.db.notification.findMany({ where: { jobId: job.id } })).map((n) => !!n.resolvedAt)).toEqual([true])
    expect(await claimNext(shop.db, shop.till.id, new Date(Date.now() + HOUR))).toBeNull()
  })
  it('does not print the same thing twice for a double tap', async () => {
    const x = await draft(shop, [shop.line('Cola')])
    const [a, b] = await Promise.all([saveOrder(shop.db, x, shop.who, { discount: true, free: true }, NOON), saveOrder(shop.db, x, shop.who, { discount: true, free: true }, NOON)])
    expect(a.order.id).toBe(b.order.id)
    expect(await shop.db.printJob.count({ where: { orderId: a.order.id } })).toBe(2)
    expect(await requestPrint(shop.db, a.order.id, { kind: 'receipt' })).not.toBe('queued') // the first is still on its way
  })
})

describe('pay later', () => {
  it('makes a full bill without a customer and says what is open', async () => {
    const o = await later()
    expect(o).toMatchObject({ status: 'confirmed', due: o.total, customer: null })
    expect(payStatus(o)).toBe('unpaid')
    const bill = await printed(o.id, 'receipt')
    expect(bill).toContain('PAYMENT PENDING')
    expect(bill).not.toContain('Paid by')
    expect(await printed(o.id, 'kot')).not.toContain('PENDING')
    expect((await invoicePdf(o, await getSettings(shop.db))).length).toBeGreaterThan(1000)
  })
  it('takes parts, in several ways, and never the same one twice', async () => {
    const o = await later()
    const [cash, upi, due] = [await bal('cash'), await bal('pay:upi'), await bal('receivable')]
    const once = ref()
    const both = [{ method: 'cash', amount: 50_00 }, { method: 'upi', amount: 30_00 }]
    const r = await Promise.all([take(o.id, both, once), take(o.id, both, once), take(o.id, both, once)])
    expect(r.map((x) => x.duplicate).sort()).toEqual([false, true, true])
    const now = await getOrder(shop.db, o.id)
    expect(now.due).toBe(o.total - 80_00)
    expect(payStatus(now)).toBe('partial')
    expect(now.collected.map((c) => [c.method, c.amount, c.user])).toEqual([['cash', 50_00, 'Asha'], ['upi', 30_00, 'Asha']])
    expect([await bal('cash'), await bal('pay:upi'), await bal('receivable')]).toEqual([cash + 50_00, upi + 30_00, due - 80_00])
    expect(await shop.db.printJob.count({ where: { orderId: o.id, kind: 'payment' } })).toBe(1)
    const receipt = await printed(o.id, 'payment')
    for (const t of ['PAYMENT RECEIPT', o.invoiceNo!, 'Received by: Asha', 'Rs.80.00', 'STILL TO BE PAID']) expect(receipt).toContain(t)
    expect(docText(receiptDoc(now, await getSettings(shop.db), 48), 48)).toContain('PARTIALLY PAID')
    await expect(take(o.id, [{ method: 'cash', amount: now.due + 1 }])).rejects.toThrow('still open')
    await expect(take(o.id, [{ method: 'credit', amount: 1 }])).rejects.toThrow('not accepted')
    const { order } = await take(o.id, [{ method: 'card', amount: now.due }])
    expect(payStatus(order)).toBe('paid')
    expect(order.total).toBe(o.total)
    expect(await printed(o.id, 'payment')).toContain('PAID IN FULL')
    await expect(take(o.id, [{ method: 'cash', amount: 1 }])).rejects.toThrow('already paid')
  })
  it('takes a part at the counter and the rest later', async () => {
    const o = await laterPart(100_00)
    expect(payStatus(o)).toBe('partial')
    expect(o.due).toBe(o.total - 100_00)
  })
  it('two cashiers cannot collect more than is open', async () => {
    const o = await later()
    const r = await Promise.allSettled([take(o.id, [{ method: 'cash', amount: o.total }]), take(o.id, [{ method: 'upi', amount: o.total }])])
    expect(r.map((x) => x.status).sort()).toEqual(['fulfilled', 'rejected'])
    expect((await getOrder(shop.db, o.id)).due).toBe(0)
  })
  it('gives the debt to a customer named afterwards, whose payments settle the oldest bills', async () => {
    const c = await shop.db.customer.create({ data: { name: 'Ravi', mobile: '9845000011' } })
    const [a, b] = [await later(), await later()]
    const all = await bal('receivable')
    for (const o of [a, b]) await attachCustomer(shop.db, { orderId: o.id, customerId: c.id }, shop.who)
    expect(await bal('receivable')).toBe(all)
    await act('payments.add', { clientRef: ref(), kind: 'customer', date: null, amount: a.total + 10_00, method: 'upi', customerId: c.id })
    expect([(await getOrder(shop.db, a.id)).due, (await getOrder(shop.db, b.id)).due]).toEqual([0, b.total - 10_00])
    const p = await shop.db.partyPayment.findFirstOrThrow({ orderBy: { id: 'desc' } })
    await voidPayment(shop.db, p.id, shop.who, NOON)
    expect([(await getOrder(shop.db, a.id)).due, (await getOrder(shop.db, b.id)).due]).toEqual([a.total, b.total])
  })
  it('lowers what is open when food is refunded, and pays back only money that came in', async () => {
    const o = await later([shop.line('Cola', { qty: 4 })])
    await take(o.id, [{ method: 'cash', amount: o.total - 50_00 }])
    const cash = await bal('cash')
    const { cash: drawer } = await cashNow()
    await refundOrder(shop.db, { clientRef: ref(), orderId: o.id, items: [{ itemId: o.items[0].id, qty: 4 }], method: 'cash', reason: 'flat', restock: false }, shop.who, 'Boss', NOON)
    const now = await getOrder(shop.db, o.id)
    expect(now).toMatchObject({ due: 0, refunded: o.total, refunds: [{ offDue: 50_00 }] })
    expect(payStatus(now)).toBe('refunded')
    expect(await bal('cash')).toBe(cash - (o.total - 50_00))
    expect((await cashNow()).cash).toBe(drawer - (o.total - 50_00))
    expect(await printed(o.id, 'refund')).toContain('Taken off what was open')
  })
  it('gives collected money back when the bill is cancelled', async () => {
    const [cash, due] = [await bal('cash'), await bal('receivable')]
    const o = await later()
    await take(o.id, [{ method: 'cash', amount: 100_00 }])
    await cancelOrder(shop.db, { orderId: o.id, reason: 'mistake', restock: true }, shop.who, 'Boss', true, NOON)
    expect([await bal('cash'), await bal('receivable')]).toEqual([cash, due])
    const now = await getOrder(shop.db, o.id)
    expect(now.due).toBe(0)
    expect(payStatus(now)).toBeNull()
    expect(await printed(o.id, 'cancel')).toMatch(/Pay back, Cash\s+100\.00/)
  })
  it('closes the order at once, whatever is paid, and collecting never opens it again', async () => {
    const day = '2027-03-10'
    const at = Date.parse(`${day}T12:00:00+05:30`)
    const { expectedTotal: total } = await draft(shop, [shop.line('Cola')])
    const bill = (now: number) => sell(shop, [shop.line('Cola')], { payments: [...(now ? [{ method: 'cash', amount: now, ref: '' }] : []), ...(now < total ? [{ method: 'credit', amount: total - now, ref: '' }] : [])] }, at)
    const [paid, partial, unpaid] = [await bill(total), await bill(20_00), await bill(0)]
    const state = async (id: number) => { const o = await getOrder(shop.db, id); return [orderState(o), payStatus(o), o.due] }
    expect(await state(paid.id)).toEqual(['closed', 'paid', 0])
    expect(await state(partial.id)).toEqual(['closed', 'partial', total - 20_00])
    expect(await state(unpaid.id)).toEqual(['closed', 'unpaid', total])
    for (const o of [paid, partial, unpaid]) expect((await shop.db.printJob.findMany({ where: { orderId: o.id } })).map((j) => j.kind).sort()).toEqual(['kot', 'receipt'])
    expect(await shop.db.order.count({ where: { status: 'open' } })).toBe(0)

    const list = async (x: object) => (await listOrders(shop.db, { from: day, to: day, ...x })).orders.map((o) => o.id)
    expect(await list({ status: 'closed' })).toEqual([unpaid.id, partial.id, paid.id])
    expect([await list({ pay: 'paid' }), await list({ pay: 'partial' }), await list({ pay: 'unpaid' }), await list({ status: 'draft' })]).toEqual([[paid.id], [partial.id], [unpaid.id], []])
    const before = await dashboard(shop.db, day)
    expect(before.bills).toEqual({ closed: 3, paid: 1, partial: 1, unpaid: 1, refunded: 0 })
    expect(before.collected).toEqual({ total: total + 20_00, later: 0 })

    // Sales are posted once with the bill; the open part is owed, not cash or UPI.
    const posted = (id: number) => shop.db.journalEntry.count({ where: { source: `sale:${id}` } })
    const entries = () => shop.db.journalEntry.count()
    expect([await posted(paid.id), await posted(partial.id), await posted(unpaid.id)]).toEqual([1, 1, 1])
    const [owed, upi, orders, was] = [await bal('receivable'), await bal('pay:upi'), await shop.db.order.count(), await entries()]
    for (const kind of ['receipt', 'kot'] as const) {
      await shop.db.printJob.updateMany({ where: { orderId: unpaid.id }, data: { status: 'printed' } })
      await requestPrint(shop.db, unpaid.id, { kind })
    }
    expect([await shop.db.order.count(), await entries(), await bal('receivable')]).toEqual([orders, was, owed])

    await take(unpaid.id, [{ method: 'upi', amount: 10_00 }], ref(), at)
    expect(await state(unpaid.id)).toEqual(['closed', 'partial', total - 10_00])
    await take(unpaid.id, [{ method: 'upi', amount: total - 10_00 }], ref(), at)
    expect(await state(unpaid.id)).toEqual(['closed', 'paid', 0])
    expect([await bal('receivable'), await bal('pay:upi'), await posted(unpaid.id)]).toEqual([owed - total, upi + total, 1])
    expect(await payHistory(shop.db, unpaid.id)).toMatchObject({ pay: 'paid', due: 0, paid: total, rows: [{ kind: 'Collected', method: 'upi', amount: 10_00 }, { amount: total - 10_00 }] })
    expect(await payHistory(shop.db, partial.id)).toMatchObject({ pay: 'partial', rows: [{ kind: 'With the bill', method: 'cash', amount: 20_00 }] })
    expect((await dashboard(shop.db, day))).toMatchObject({ bills: { closed: 3, paid: 2, partial: 1, unpaid: 0 }, collected: { total: 2 * total + 20_00, later: total } })
    await take(partial.id, [{ method: 'cash', amount: total - 20_00 }], ref(), at)
  })
  it('counts money by method once, when it comes in', async () => {
    const day = '2027-02-10'
    const at = Date.parse(`${day}T12:00:00+05:30`)
    const a = await sell(shop, [shop.line('Cola')], { payments: [{ method: 'credit', amount: (await draft(shop, [shop.line('Cola')])).expectedTotal, ref: '' }] }, at)
    const b = await sell(shop, [shop.line('Cola')], { payments: [{ method: 'credit', amount: a.total, ref: '' }] }, at)
    await take(a.id, [{ method: 'upi', amount: a.total }], ref(), at)
    const r = await runReport(shop.db, 'payments', { from: day, to: day }, PERM_IDS)
    expect(r.columns.map((c) => c.label)).toEqual(['Method', 'Payments', 'Received', 'Refunded', 'Net'])
    expect(r.totals).toMatchObject({ count: 1, amount: a.total, net: a.total })
    expect(r.rows.map((x) => x.name)).not.toContain('Pay later')
    expect(r.note).toContain('1 bill of these days is still to be paid')
    expect((await dashboard(shop.db, day)).payments.reduce((x, p) => x + p.amount, 0)).toBe(a.total)
    await take(b.id, [{ method: 'cash', amount: b.total }], ref(), at)
  })
  it('lists, totals and reports what is open, and an old day stays as it was', async () => {
    const before = await outstandingAt(shop.db, TODAY)
    const o = await later([shop.line('Brownie')], { tableName: '9', type: 'dine_in' })
    const list = await pending(shop.db, { show: 'open', q: o.invoiceNo, from: TODAY, to: TODAY }, NOON)
    expect(list.rows).toMatchObject([{ id: o.id, table: '9', total: o.total, paid: 0, due: o.total, pay: 'unpaid', date: TODAY }])
    expect(list.totals.today.amount).toBe(before.today.amount + o.total)
    expect(list.cashiers).toMatchObject([{ name: 'Asha' }])
    expect(list.methods.map((m) => m.name).sort()).toEqual(['card', 'cash', 'upi'])
    // Paid a day later.
    await take(o.id, [{ method: 'upi', amount: o.total }], ref(), NOON + 24 * HOUR)
    expect((await outstandingAt(shop.db, TODAY)).all.amount).toBe(before.all.amount + o.total)
    expect((await outstandingAt(shop.db, '2026-12-31')).all.amount).toBe(before.all.amount)
    expect((await dayReport(shop.db, TODAY)).outstanding!.today.amount).toBe(before.today.amount + o.total)
    const sheet = await runReport(shop.db, 'outstanding', { from: TODAY, to: TODAY }, boss.perms)
    expect(sheet.rows.find((r) => r.invoice === o.invoiceNo)).toMatchObject({ due: o.total })
    expect(sheet.totals!.due).toBe(before.all.amount + o.total)
    expect((await runReport(shop.db, 'outstanding-customers', { from: TODAY, to: TODAY }, boss.perms)).totals!.due).toBe(before.all.amount + o.total)
    expect((await runReport(shop.db, 'collections', { from: '2026-12-31', to: '2026-12-31' }, boss.perms)).rows).toEqual([{ name: 'Asha', method: 'UPI', count: 1, amount: o.total }])
    // The dues in the list and in the books are the same money.
    const open = (await shop.db.order.aggregate({ where: { status: 'confirmed' }, _sum: { due: true } }))._sum.due
    expect(await bal('receivable')).toBe(open)
  })
})
const cashNow = async () => {
  const shift = await shop.db.shift.findFirstOrThrow({ where: { closedAt: null } })
  return { cash: (await shiftSummary(shop.db, shift)).expectedCash }
}

describe('costs and contribution', () => {
  let cheese: number
  let dairy: number
  const buy = (qty: number, amount: number) => act('inventory.purchase', { clientRef: ref(), supplierId: dairy, billNo: '', date: TODAY, locationId: place, note: '', paid: 0, method: 'cash', lines: [{ ingredientId: cheese, qty, amount }] })
  let place: number
  const find = async (o: { invoiceNo: string | null }) => (await shop.db.order.findFirstOrThrow({ where: { invoiceNo: o.invoiceNo }, include: { items: true } }))
  beforeAll(async () => {
    place = (await shop.db.location.create({ data: { name: 'Kitchen', isDefault: true } })).id
    cheese = (await act('inventory.saveItem', { id: null, name: 'Mozzarella', unit: 'kg', lowLevel: 1, active: true, buyUnit: 'block', buySize: 2 })).id
    dairy = (await shop.db.supplier.create({ data: { name: 'Dairy' } })).id
    await buy(10, 4000_00) // 400 rupees a kilogram
    // 100 g on the pizza, and a tenth of that again is lost.
    await act('recipes.save', { productId: shop.id('Farmhouse'), modifierId: null, lines: [{ ingredientId: cheese, sizeId: shop.size('M'), qty: 100, unit: 'g', wasteBps: 1000 }] })
    await act('costs.save', { productId: shop.id('Farmhouse'), rows: [{ sizeId: null, originalPrice: 499_00, packaging: 12_00, other: 3_00 }] })
  })
  const farm = (x = {}) => shop.line('Farmhouse', { s: 'M', ...x })

  it('works out a recipe across units, and shows it as it was written', async () => {
    expect(await act('recipes.get', { productId: shop.id('Farmhouse'), modifierId: null })).toEqual([{ ingredientId: cheese, sizeId: shop.size('M'), qty: 100, unit: 'g', wasteBps: 1000 }])
    const row = (await act('costs.sheet', {})).rows.find((r) => r.productId === shop.id('Farmhouse') && r.sizeId === shop.size('M'))!
    // 0.11 kg at 400 rupees; the price has no GST in it here.
    expect(row).toMatchObject({ price: 379_00, net: 379_00, ingredients: 44_00, packaging: 12_00, other: 3_00, contribution: 320_00, margin: 84.4, originalPrice: 499_00, costed: true })
    await expect(act('recipes.save', { productId: shop.id('Farmhouse'), modifierId: null, lines: [{ ingredientId: cheese, sizeId: null, qty: 1, unit: 'ml' }] })).rejects.toThrow('cannot be worked out')
    await act('recipes.save', { productId: shop.id('Margherita'), modifierId: null, lines: [{ ingredientId: cheese, sizeId: null, qty: 0.05, unit: 'block' }] })
    expect(Number((await shop.db.recipeLine.findFirstOrThrow({ where: { productId: shop.id('Margherita') } })).qty)).toBe(0.1)
    await act('recipes.save', { productId: shop.id('Margherita'), modifierId: null, lines: [] })
  })
  it('takes ingredients out of stock and keeps the costs of the day on the bill', async () => {
    const have = async () => Number((await shop.db.stock.findFirstOrThrow({ where: { ingredientId: cheese } })).qty)
    const was = await have()
    const o = await sell(shop, [farm({ qty: 2 }), shop.line('Cola')])
    expect(await have()).toBeCloseTo(was - 0.22, 3)
    const kept = await find(o)
    expect(kept.cost).toBe(88_00)
    expect(kept.items.map((i) => [i.name, i.cost, i.packCost, i.otherCost])).toEqual([['Farmhouse', 88_00, 24_00, 6_00], ['Cola', 0, 0, 0]])
    expect(await shop.db.stockMove.count({ where: { orderId: o.id, kind: 'sale' } })).toBe(1)
    const earned = await profitability(shop.db, { from: TODAY, to: TODAY })
    const line = earned.products.find((p) => p.name === 'Farmhouse')!
    expect(line).toMatchObject({ qty: 2, revenue: 758_00, ingredients: 88_00, packaging: 24_00, other: 6_00, contribution: 640_00, costed: true })
    expect(earned.products.find((p) => p.name === 'Cola')!.costed).toBe(false)
    expect(earned.totals.contribution).toBe(640_00)

    // Cheese gets dearer, packaging too. New bills follow, the old one does not.
    await act('inventory.saveItem', { id: cheese, name: 'Mozzarella', unit: 'kg', lowLevel: 1, active: true, buyPrice: 1200_00 }) // a block of 2 kg
    await act('costs.save', { productId: shop.id('Farmhouse'), rows: [{ sizeId: null, originalPrice: null, packaging: 20_00, other: 0 }] })
    expect((await act('costs.sheet', {})).rows.find((r) => r.name === 'Farmhouse' && r.size === 'Medium 10"')!.ingredients).toBe(66_00)
    const after = await profitability(shop.db, { from: TODAY, to: TODAY })
    expect(after.products.find((p) => p.name === 'Farmhouse')).toEqual(line)
    expect(after.ingredientChanges).toMatchObject([{ name: 'Mozzarella', before: 40000, after: 60000, percent: 50 }])
    expect(after.productChanges.find((p) => p.name === 'Farmhouse')).toMatchObject({ before: 44_00, after: 66_00 })
    await expect(shop.db.orderItem.updateMany({ where: { orderId: o.id }, data: { cost: 1 } })).rejects.toThrow()
    // What is on the shelf and what the books say stay together.
    const stock = await shop.db.stock.findFirstOrThrow({ where: { ingredientId: cheese } })
    expect(Math.abs((await bal('stock')) - Number(stock.qty) * 60000)).toBeLessThanOrEqual(2)
  })
  it('takes refunded sales off, and their cost only when the food went back', async () => {
    const one = async (restock: boolean) => {
      const a = (await profitability(shop.db, { from: TODAY, to: TODAY })).products.find((p) => p.name === 'Farmhouse')!
      const o = await sell(shop, [farm()])
      await refundOrder(shop.db, { clientRef: ref(), orderId: o.id, items: [{ itemId: o.items[0].id, qty: 1 }], method: 'cash', reason: 'late', restock }, shop.who, 'Boss', NOON)
      const b = (await profitability(shop.db, { from: TODAY, to: TODAY })).products.find((p) => p.name === 'Farmhouse')!
      return [b.revenue - a.revenue, b.ingredients - a.ingredients, b.packaging - a.packaging]
    }
    expect(await one(true)).toEqual([0, 0, 20_00])
    expect(await one(false)).toEqual([0, 66_00, 20_00])
  })
  it('counts waste and running costs apart from contribution', async () => {
    const a = await profitability(shop.db, { from: TODAY, to: TODAY })
    await act('inventory.change', { kind: 'wastage', ingredientId: cheese, locationId: place, qty: 0.5, note: 'Fell down' })
    await act('expenses.add', { date: null, category: 'Rent', amount: 100_00, method: 'upi', note: '', fromDrawer: false })
    const b = await profitability(shop.db, { from: TODAY, to: TODAY })
    expect([b.waste.total - a.waste.total, b.overheads.total - a.overheads.total]).toEqual([300_00, 100_00])
    expect(b.totals).toEqual(a.totals)
    expect((await runReport(shop.db, 'contribution', { from: TODAY, to: TODAY }, boss.perms)).totals!.contribution).toBe(b.totals.contribution)
  })
})

describe('feedback', () => {
  const rate = async (stars: number, x = {}) => {
    const o = await sell(shop, [shop.line('Cola')])
    const { feedbackToken } = await shop.db.order.findUniqueOrThrow({ where: { id: o.id } })
    const give = () => giveFeedback(shop.db, feedbackToken!, { overall: stars, food: stars, service: null, comment: 'Cold', ...x }, NOON)
    await give()
    return { o, give }
  }
  it('reports each one once, and a low one as important', async () => {
    const { o, give } = await rate(2, { name: 'Meera', mobile: '98450 12345' })
    await expect(give()).rejects.toThrow('rated already')
    await sweepNotifications(shop.db, NOON)
    const notes = await shop.db.notification.findMany({ where: { href: `/feedback?open=${o.id}` } })
    expect(notes).toMatchObject([{ category: 'feedback', important: true }])
    expect(JSON.stringify(notes)).not.toMatch(/Meera|98450/)
    const good = await rate(5)
    expect(await shop.db.notification.findFirst({ where: { href: `/feedback?open=${good.o.id}` } })).toMatchObject({ important: false })
  })
  it('can be found, followed up and closed', async () => {
    const all = { from: TODAY, to: TODAY, rating: 'all', state: 'all', q: '' } as const
    const list = await feedbackList(shop.db, all)
    expect(list.stats).toMatchObject({ count: 2, overall: 3.5, food: 3.5, service: null, satisfied: 50, low: 1 })
    const [bad] = (await feedbackList(shop.db, { ...all, rating: 'low' })).rows
    expect(bad).toMatchObject({ name: 'Meera', overall: 2, resolved: null })
    expect((await feedbackList(shop.db, { ...all, q: bad.invoiceNo })).rows).toHaveLength(1)
    await followUp(shop.db, { id: bad.id, note: 'Called back', assignedTo: 'Asha', resolved: false }, shop.who, NOON)
    expect((await feedbackList(shop.db, { ...all, state: 'open' })).rows).toHaveLength(2)
    await followUp(shop.db, { id: bad.id, note: 'Called back', assignedTo: 'Asha', resolved: true }, shop.who, NOON)
    expect((await feedbackList(shop.db, { ...all, state: 'resolved' })).rows).toMatchObject([{ id: bad.id, note: 'Called back', assignedTo: 'Asha', resolved: { by: 'Asha' } }])
    await sweepNotifications(shop.db, NOON)
    expect((await shop.db.notification.findMany({ where: { href: `/feedback?open=${bad.id}` } })).map((n) => !!n.resolvedAt)).toEqual([true])
  })
})

describe('notification centre', () => {
  const list = (view: 'all' | 'unread' | 'important' | 'history' = 'all', u = boss) => listNotifications(shop.db, u, view)
  it('adds what is new, does not repeat it, and settles what is over', async () => {
    const item = await shop.db.ingredient.create({ data: { name: 'Basil', unit: 'g', lowLevel: 100 } })
    const about = () => shop.db.notification.findMany({ where: { title: { startsWith: 'Basil' } } })
    for (let i = 0; i < 3; i++) await sweepNotifications(shop.db, NOON)
    expect(await about()).toMatchObject([{ category: 'stock', important: true }])
    await Promise.all([1, 2, 3].map(() => sweepNotifications(shop.db, NOON)))
    expect(await about()).toHaveLength(1)
    await shop.db.ingredient.update({ where: { id: item.id }, data: { lowLevel: 0 } })
    await sweepNotifications(shop.db, NOON)
    expect((await about())[0].resolvedAt).not.toBeNull()
    await shop.db.ingredient.update({ where: { id: item.id }, data: { lowLevel: 5 } })
    await sweepNotifications(shop.db, NOON)
    expect(await about()).toHaveLength(2)
  })
  it('sums up open bills of earlier days once a day', async () => {
    await later()
    await sweepNotifications(shop.db, NOON + 24 * HOUR)
    await sweepNotifications(shop.db, NOON + 25 * HOUR)
    const rows = await shop.db.notification.findMany({ where: { category: 'payment', resolvedAt: null } })
    expect(rows).toHaveLength(1)
    expect(rows[0].title).toContain('from earlier days')
  })
  it('is read, put away and chosen by each person on their own', async () => {
    const other = await shop.db.user.create({ data: { name: 'Bina', role: 'cashier', pinHash: '', createdAt: new Date('2020-01-01') } })
    const cashier = { ...boss, id: other.id, perms: ['any', 'pos', 'customers.due'] } as SessionUser
    const a = await list()
    expect(a.unread).toBeGreaterThan(2)
    expect((await list('all', cashier)).rows.every((r) => ['printer', 'print_failed', 'payment'].includes(r.category))).toBe(true)
    await markNotifications(shop.db, boss, 'read', [a.rows[0].id])
    expect((await list()).unread).toBe(a.unread - (a.rows[0].solved ? 0 : 1))
    await markNotifications(shop.db, boss, 'read', 'all')
    expect(await list('unread')).toMatchObject({ unread: 0, rows: [] })
    expect((await list('all', cashier)).unread).toBeGreaterThan(0)
    await markNotifications(shop.db, boss, 'archive', [a.rows[0].id])
    expect((await list()).rows.some((r) => r.id === a.rows[0].id)).toBe(false)
    expect((await list('history')).rows.find((r) => r.id === a.rows[0].id)).toMatchObject({ archived: true })
    await savePrefs(shop.db, boss, ['stock'])
    expect((await list('history')).rows.some((r) => r.category === 'stock')).toBe(false)
    // Someone else's list cannot be touched by guessing numbers.
    const stock = await shop.db.notification.findFirstOrThrow({ where: { category: 'stock' } })
    await markNotifications(shop.db, cashier, 'archive', [stock.id])
    expect(await shop.db.notificationState.count({ where: { userId: other.id, notificationId: stock.id } })).toBe(0)
  })
  it('reports a cash difference, and a ticket someone dismissed is settled', async () => {
    const { cash } = await cashNow()
    const id = await closeShift(shop.db, cash - 25_00, '', shop.who)
    expect(await shop.db.notification.findFirst({ where: { key: `cash:${id}` } })).toMatchObject({ important: true, title: 'Cash is ₹25 short' })
    const o = await shop.db.order.findFirstOrThrow({ where: { status: 'confirmed' } })
    const job = await shop.db.printJob.create({ data: { kind: 'receipt', orderId: o.id, printerId: shop.till.id, status: 'failed', error: 'Paper out', expiresAt: new Date(Date.now() + HOUR) } })
    await sweepNotifications(shop.db, NOON)
    await acknowledgeJob(shop.db, job.id, false)
    expect(await shop.db.notification.findFirst({ where: { jobId: job.id } })).toMatchObject({ key: null })
  })
})

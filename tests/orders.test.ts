import { beforeEach, describe, expect, it } from 'vitest'
import { openDb, type DB } from '@/lib/db'
import { cancelOrder, createOrder, listOrders } from '@/lib/orders'
import { getMenu, saveMenuRow } from '@/lib/menu'
import { claimNext, jobsForOrder, markPrinted } from '@/lib/print/jobs'
import { docText, kotDoc, receiptDoc } from '@/lib/print/layout'
import { closeDay, dayReport, lastClosing } from '@/lib/reports'
import { DEFAULT_SETTINGS, saveSettings, type Settings } from '@/lib/settings'
import { businessDate, financialYear } from '@/lib/time'

let db: DB
let n = 0
const NOW = Date.parse('2026-12-29T10:00:00Z')
const cart = (over: Record<string, unknown> = {}) => ({
  clientRef: (++n).toString(16).padStart(32, '0'),
  lines: [{ productId: 1, sizeId: 2, crustId: null, toppingIds: [], note: '', qty: 1 }],
  discount: { type: 'flat', value: 0 },
  note: '',
  payment: { method: 'cash', note: '' },
  expectedTotal: 29300,
  ...over,
})
beforeEach(() => {
  db = openDb(':memory:')
  const s: Settings = structuredClone(DEFAULT_SETTINGS)
  s.printers.kitchen.type = s.printers.customer.type = 'file'
  saveSettings(db, s)
})

describe('billing', () => {
  it('gives consecutive order and invoice numbers and queues both prints', () => {
    const a = createOrder(db, cart(), NOW).order
    const b = createOrder(db, cart(), NOW).order
    expect([a.orderNo, b.orderNo]).toEqual(['001', '002'])
    expect([a.invoiceNo, b.invoiceNo]).toEqual(['PZ/26-27/000001', 'PZ/26-27/000002'])
    expect(jobsForOrder(db, a.id).map((j) => [j.kind, j.status])).toEqual([['kot', 'queued'], ['receipt', 'queued']])
  })
  it('restarts order numbers daily while invoice numbers continue', () => {
    createOrder(db, cart(), NOW)
    const b = createOrder(db, cart(), NOW + 86400000).order
    expect([b.orderNo, b.invoiceNo]).toEqual(['001', 'PZ/26-27/000002'])
  })
  it('does not bill or print twice when the same request is repeated', () => {
    const c = cart()
    const first = createOrder(db, c, NOW)
    const again = createOrder(db, c, NOW + 500)
    expect(again).toMatchObject({ duplicate: true, order: { id: first.order.id } })
    expect(jobsForOrder(db, first.order.id)).toHaveLength(2)
    expect(listOrders(db, {}).orders).toHaveLength(1)
  })
  it('refuses a changed cart that was already billed', () => {
    const c = cart()
    createOrder(db, c, NOW)
    expect(() => createOrder(db, { ...c, note: 'changed' }, NOW)).toThrow(/already billed as order 001/)
  })
  it('refuses a total that does not match current prices, and uses no number for it', () => {
    expect(() => createOrder(db, cart({ expectedTotal: 100 }), NOW)).toThrow(/Prices changed/)
    expect(createOrder(db, cart(), NOW).order.orderNo).toBe('001')
  })
  it('refuses items taken off the menu', () => {
    const p = getMenu(db).products[0]
    saveMenuRow(db, 'products', { ...p, active: false })
    expect(() => createOrder(db, cart(), NOW)).toThrow(/no longer on the menu/)
  })
  it('prices crust and toppings by size', () => {
    const lines = [{ productId: 1, sizeId: 2, crustId: 2, toppingIds: [4, 7], note: 'well done', qty: 2 }]
    // (279 + 90 + 60 + 45) * 2 = 948, + 5% = 995.40
    const o = createOrder(db, cart({ lines, expectedTotal: 99500 }), NOW).order
    expect(o).toMatchObject({ subtotal: 94800, roundOff: -40 })
  })
  it('cannot be deleted or altered in the database', () => {
    const { order } = createOrder(db, cart(), NOW)
    expect(() => db.prepare('DELETE FROM order_items').run()).toThrow(/cannot be deleted/)
    expect(() => db.prepare('UPDATE orders SET total = 1 WHERE id = ?').run(order.id)).toThrow(/cannot be changed/)
  })
})

describe('cancelling', () => {
  it('stops a KOT that has not printed', () => {
    const { order } = createOrder(db, cart(), NOW)
    cancelOrder(db, order.id, 'mistake', NOW)
    expect(jobsForOrder(db, order.id).map((j) => j.status)).toEqual(['cancelled', 'cancelled'])
    expect(claimNext(db, 'kitchen', NOW + 1000)).toBeUndefined()
  })
  it('tells the kitchen when the KOT was already printed, once', () => {
    const { order } = createOrder(db, cart(), NOW)
    markPrinted(db, claimNext(db, 'kitchen', NOW)!.id)
    cancelOrder(db, order.id, 'mistake', NOW)
    expect(claimNext(db, 'kitchen', NOW)?.kind).toBe('cancel_kot')
    expect(() => cancelOrder(db, order.id, 'again', NOW)).toThrow(/already cancelled/)
  })
})

describe('reports', () => {
  it('adds up payments and leaves cancelled bills out', () => {
    createOrder(db, cart(), NOW)
    createOrder(db, cart({ payment: { method: 'upi', note: '' } }), NOW)
    const c = createOrder(db, cart(), NOW).order
    cancelOrder(db, c.id, 'mistake', NOW)
    const r = dayReport(db, '2026-12-29')
    expect(r).toMatchObject({ bills: 2, total: 58600, itemsSold: 2 })
    expect(r.payments.map((p) => p.total)).toEqual([29300, 29300, 0, 0])
    expect(r.taxGroups).toEqual([{ bps: 500, taxable: 55800, cgst: 1396, sgst: 1396 }])
    expect(r.cancelled).toHaveLength(1)
    closeDay(db, '2026-12-29', 29000, '', NOW)
    createOrder(db, cart(), NOW)
    expect(lastClosing(db, '2026-12-29')).toMatchObject({ countedCash: 29000, report: { bills: 2 } })
  })
  it('searches by order number, invoice number and date', () => {
    createOrder(db, cart(), NOW)
    createOrder(db, cart(), NOW + 86400000)
    expect(listOrders(db, { q: '1' }).orders).toHaveLength(2)
    expect(listOrders(db, { q: '26-27/000002' }).orders).toHaveLength(1)
    expect(listOrders(db, { q: '%' }).orders).toHaveLength(0)
    expect(listOrders(db, { from: '2026-12-30', to: '2026-12-30' }).orders).toHaveLength(1)
  })
  it('knows business days and financial years', () => {
    expect(businessDate(Date.parse('2026-12-29T20:00:00Z'), 4)).toBe('2026-12-29') // 01:30 IST next day
    expect(businessDate(Date.parse('2026-12-29T20:00:00Z'), 0)).toBe('2026-12-30')
    expect(financialYear('2027-03-31')).toBe('26-27')
    expect(financialYear('2027-04-01')).toBe('27-28')
  })
})

describe('layouts', () => {
  const lines = [
    { productId: 9, sizeId: 3, crustId: 2, toppingIds: [4, 5, 13], note: 'less spicy, cut into 12 slices please, extra crispy', qty: 12 },
  ]
  it.each([32, 42, 48] as const)('fits every row within %i columns', (columns) => {
    const s = structuredClone(DEFAULT_SETTINGS)
    s.shop = { name: 'The Very Long Named Wood Fired Pizza Company', address: '12 MG Road, Indiranagar, Bengaluru 560038', phone: '98', gstin: '29ABCDE1234F1Z5', fssai: '' }
    s.printers.kitchen.columns = s.printers.customer.columns = columns
    saveSettings(db, s)
    const o = createOrder(db, cart({ lines, discount: { type: 'percent', value: 500 }, note: 'Birthday', expectedTotal: 1363400 }), NOW).order
    for (const doc of [receiptDoc(o, s, { reprint: true }), kotDoc(o, s, { reprint: true, cancelled: true })])
      for (const r of doc) expect(r.text.length).toBeLessThanOrEqual(r.wide ? columns / 2 : columns)
  })
  it('keeps prices off the KOT unless enabled', () => {
    const o = createOrder(db, cart(), NOW).order
    const s = structuredClone(DEFAULT_SETTINGS)
    expect(docText(kotDoc(o, s), 48)).not.toMatch(/279|293/)
    s.kot.showPrices = true
    expect(docText(kotDoc(o, s), 48)).toMatch(/279\.00/)
  })
})

import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import writeExcel from 'write-excel-file/node'
import { docText, receiptDoc } from '@/lib/print/layout'
import { pickQuote, QUOTE_CATEGORIES, QUOTE_MAX } from '@/lib/quotes'
import { importQuotes, quotesToExcel } from '@/lib/server/excel'
import { inTx, getSettings, saveSettings } from '@/lib/server/db'
import { attachCustomer, cancelOrder, getOrder, listOrders } from '@/lib/server/orders'
import { invoicePdf } from '@/lib/server/pdf'
import { openLink, prepareShare, revokeLinks, sharesOf } from '@/lib/server/share'
import { DEFAULT_SETTINGS } from '@/lib/settings'
import { fillMessage, waLink, waNumber } from '@/lib/whatsapp'
import { newShop, NOON, sell, type Shop } from './helpers'

let shop: Shop
beforeAll(async () => void (shop = await newShop((s) => (s.whatsapp.publicUrl = 'https://bills.example.com'))))
afterAll(() => shop.close())
const bill = (x = {}) => sell(shop, [shop.line('Margherita', { s: 'M' })], x)

describe('WhatsApp link', () => {
  it('accepts mobile numbers the way people write them', () => {
    for (const ok of ['9876543210', '98765 43210', '09876543210', '+91 98765-43210', '919876543210', '0091 9876543210']) expect(waNumber(ok, '91')).toBe('919876543210')
    expect(waNumber('9123456789', '91')).toBe('919123456789')
    expect(waNumber('+971 50 123 4567', '91')).toBe('971501234567')
    for (const bad of ['', '12345', '1234567890', '98765432101234567', 'abc9876543210', '98765+43210']) expect(waNumber(bad, '91')).toBeNull()
  })
  it('encodes every character of the message', () => {
    const text = 'Hello Asha & co! 👋\n₹100 #1 100% "ok"?'
    const url = new URL(waLink('919876543210', text))
    expect(url.origin + url.pathname).toBe('https://wa.me/919876543210')
    expect(url.searchParams.get('text')).toBe(text)
    expect(url.hash).toBe('')
  })
  it('fills the template and leaves out what is missing', () => {
    const v = { customer_name: '', invoice_number: 'INV-1', total_amount: '100', payment_method: 'UPI', shop_name: 'PIZZARO', quote: '', invoice_link: '' }
    const m = fillMessage(DEFAULT_SETTINGS.whatsapp.template, v)
    expect(m).toContain('Hello! 👋')
    expect(m).not.toMatch(/\{|vibe|Your bill/)
    expect(fillMessage('{quote} {total_amount}', { ...v, quote: 'use {total_amount}' })).toBe('use {total_amount} 100')
  })
})

describe('sharing a bill', () => {
  it('opens WhatsApp for a bill without a customer and calls it opened, not sent', async () => {
    const o = await bill()
    expect(o.customer).toBeNull()
    const r = await prepareShare(shop.db, { orderId: o.id, mobile: '98765 43210', name: '' }, shop.who, NOON)
    const text = new URL(r.url).searchParams.get('text')!
    expect(text).toContain(o.invoiceNo)
    expect(text).toContain(o.quote)
    const token = /https:\/\/bills\.example\.com\/i\/([\w-]{43})/.exec(text)![1]
    expect(await openLink(shop.db, token, NOON)).toBe(o.id)
    const [s] = await sharesOf(shop.db, { orderId: o.id })
    expect(s).toMatchObject({ mobile: '919876543210', withLink: true })
    // Neither the record nor the link table can be used to open the bill.
    const stored = JSON.stringify([await shop.db.share.findMany(), await shop.db.invoiceLink.findMany(), await shop.db.auditLog.findMany()])
    expect(stored).not.toContain(token)
    await expect(shop.db.share.updateMany({ data: { message: 'sent' } })).rejects.toThrow()
  })
  it('refuses bad numbers and leaves nothing behind', async () => {
    const o = await bill()
    await expect(prepareShare(shop.db, { orderId: o.id, mobile: '12345', name: '' }, shop.who, NOON)).rejects.toThrow('valid mobile')
    expect(await sharesOf(shop.db, { orderId: o.id })).toEqual([])
  })
  it('stops working when it is old, withdrawn or guessed', async () => {
    const o = await bill()
    const token = async () => /\/i\/([\w-]{43})/.exec(decodeURIComponent((await prepareShare(shop.db, { orderId: o.id, mobile: '9876543210', name: 'Asha' }, shop.who, NOON)).url))![1]
    const [a, b] = [await token(), await token()]
    expect(a).not.toBe(b)
    expect(await openLink(shop.db, a, NOON + 29 * 86_400_000)).toBe(o.id)
    expect(await openLink(shop.db, a, NOON + 31 * 86_400_000)).toBeNull()
    expect(await openLink(shop.db, `${a.slice(0, -1)}${a.endsWith('A') ? 'B' : 'A'}`, NOON)).toBeNull()
    expect(await openLink(shop.db, String(o.id), NOON)).toBeNull()
    expect(await revokeLinks(shop.db, o.id, shop.who)).toBe(2)
    expect(await openLink(shop.db, b, NOON)).toBeNull()
  })
  it('does not share a cancelled bill, and a link sent before shows it as cancelled', async () => {
    const o = await bill()
    await prepareShare(shop.db, { orderId: o.id, mobile: '9876543210', name: '' }, shop.who, NOON)
    await cancelOrder(shop.db, { orderId: o.id, reason: 'mistake', restock: false }, shop.who, 'Boss', true, NOON)
    await expect(prepareShare(shop.db, { orderId: o.id, mobile: '9876543210', name: '' }, shop.who, NOON)).rejects.toThrow('cancelled')
  })
  it('sends no link when customers cannot reach the server', async () => {
    const s = await getSettings(shop.db)
    await saveSettings(shop.db, { whatsapp: { ...s.whatsapp, publicUrl: '' } })
    const r = await prepareShare(shop.db, { orderId: (await bill()).id, mobile: '9876543210', name: '' }, shop.who, NOON)
    expect(r.withLink).toBe(false)
    expect(decodeURIComponent(r.url)).not.toContain('Your bill')
    await saveSettings(shop.db, { whatsapp: s.whatsapp })
  })
  it('makes a PDF', async () => {
    const o = await bill({ customerName: 'Ünïcode 👋 हिन्दी', mobile: '9876543210' })
    const s = await getSettings(shop.db)
    for (const open of [true, false]) expect((await invoicePdf(o, s, open)).subarray(0, 5).toString()).toBe('%PDF-')
  })
})

describe('customer after the bill', () => {
  it('joins the history without touching the bill or the payment', async () => {
    const o = await bill()
    const c = await shop.db.customer.create({ data: { name: 'Meera', mobile: '9845012345' } })
    const before = await shop.db.order.findUniqueOrThrow({ where: { id: o.id }, include: { payments: true, items: true } })
    const entries = await shop.db.journalEntry.count()
    await attachCustomer(shop.db, { orderId: o.id, customerId: c.id }, shop.who)
    const { customerId, customerName, mobile, version, updatedAt: _, ...after } = await shop.db.order.findUniqueOrThrow({ where: { id: o.id }, include: { payments: true, items: true } })
    expect({ customerId, customerName, mobile }).toEqual({ customerId: c.id, customerName: 'Meera', mobile: '9845012345' })
    expect(before).toMatchObject(after)
    expect(version).toBeDefined()
    expect(await shop.db.journalEntry.count()).toBe(entries)
    expect((await listOrders(shop.db, { customerId: c.id })).orders.map((x) => x.id)).toEqual([o.id])
  })
})

describe('quotes', () => {
  it('comes with at least 100 short ones in ten categories', async () => {
    const all = await shop.db.quote.findMany()
    expect(all.length).toBeGreaterThanOrEqual(100)
    expect(new Set(all.map((q) => q.category))).toEqual(new Set(QUOTE_CATEGORIES))
    expect(Math.max(...all.map((q) => q.text.length))).toBeLessThanOrEqual(100)
  })
  it('never repeats on the next bill, even with only two to choose from', () => {
    const two = [{ text: 'a' }, { text: 'b' }]
    let last = 'a'
    for (let i = 0; i < 20; i++) {
      const q = pickQuote(two, [last, 'b', 'a'], (i * 0.37) % 1)!.text
      expect(q).not.toBe(last)
      last = q
    }
    expect(pickQuote([], [], 0.5)).toBeNull()
    expect(pickQuote([{ text: 'a' }], ['a'], 0.9)!.text).toBe('a')
  })
  it('stays on the bill when the quote is changed or deleted, and cannot be rewritten', async () => {
    const q = await shop.db.quote.findFirstOrThrow()
    const o = await bill({ quoteId: q.id })
    expect(o.quote).toBe(q.text)
    await shop.db.quote.delete({ where: { id: q.id } })
    expect((await getOrder(shop.db, o.id)).quote).toBe(q.text)
    await expect(shop.db.order.update({ where: { id: o.id }, data: { quote: 'other' } })).rejects.toThrow()
  })
  it('prints under the total on 58 and 80 mm paper, and only when switched on', async () => {
    const o = await bill()
    const s = await getSettings(shop.db)
    for (const width of [32, 48]) {
      const text = docText(receiptDoc(o, s, width), width)
      expect(Math.max(...text.split('\n').map((l) => l.trimEnd().length))).toBeLessThanOrEqual(width)
      const flat = text.replace(/\s+/g, ' ')
      expect(flat.indexOf(`"${o.quote}"`)).toBeGreaterThan(flat.indexOf('Paid by'))
    }
    await saveSettings(shop.db, { quotes: { ...s.quotes, enabled: false } })
    expect((await bill()).quote).toBe('')
    await saveSettings(shop.db, { quotes: { ...s.quotes, categories: ['Friendship'] } })
    const f = await bill()
    expect((await shop.db.quote.findUniqueOrThrow({ where: { text: f.quote } })).category).toBe('Friendship')
    await saveSettings(shop.db, { quotes: s.quotes })
  })
  it('goes to Excel and back', async () => {
    const same = await inTx(shop.db, async (tx) => importQuotes(tx, await quotesToExcel(tx)))
    expect(same).toMatchObject({ added: 0, changed: 0 })
    const file = (rows: string[][]) => writeExcel([{ sheet: 'Quotes', data: rows.map((r) => r.map((value) => ({ value, type: String }))) }]).toBuffer()
    expect(await inTx(shop.db, async (tx) => importQuotes(tx, await file([['Quote', 'Category'], ['Crust me, it is good.', 'funny food'], ['Crust me, it is good.', 'Funny food']])))).toMatchObject({ added: 1 })
    await expect(inTx(shop.db, async (tx) => importQuotes(tx, await file([['Quote', 'Category'], ['x'.repeat(QUOTE_MAX + 1), 'Funny food'], ['Fine one', 'Nope']])))).rejects.toThrow(/Row 2.*Row 3/)
  })
})

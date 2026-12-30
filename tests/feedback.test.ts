import jsQR from 'jsqr'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { docText, receiptDoc } from '@/lib/print/layout'
import { encodeDoc } from '@/lib/print/encode'
import { getSettings } from '@/lib/server/db'
import { feedbackUrl, findVisit, giveFeedback } from '@/lib/server/feedback'
import { cancelOrder, getOrder } from '@/lib/server/orders'
import { invoicePdf } from '@/lib/server/pdf'
import { renderJob } from '@/lib/server/render'
import { dashboard, runReport } from '@/lib/server/reports'
import { pullFeedback, pushChanges, setSync } from '@/lib/server/sync'
import { newDb, newShop, NOON, sell, type Shop } from './helpers'

const DAY = 86_400_000
let shop: Shop
beforeAll(async () => void (shop = await newShop((s) => (s.whatsapp.publicUrl = 'https://bills.example.com'))))
afterAll(() => shop.close())
const bill = () => sell(shop, [shop.line('Cola')])
const urlOf = async (id: number) => feedbackUrl(shop.db, id, await getSettings(shop.db))
const tokenOf = async (id: number) => (await urlOf(id)).split('/').at(-1)!

/** Every picture the printer gets, read back as a phone camera would. */
function scan(bytes: Buffer): string[] {
  const found: string[] = []
  for (let at = 0; (at = bytes.indexOf(Buffer.from([0x1d, 0x76, 0x30, 0]), at)) >= 0; ) {
    const row = bytes.readUInt16LE(at + 4)
    const h = bytes.readUInt16LE(at + 6)
    const pad = 24 // the white paper around it
    const w = row * 8 + 2 * pad
    const px = new Uint8ClampedArray(w * (h + 2 * pad) * 4).fill(255)
    for (let y = 0; y < h; y++) for (let x = 0; x < row * 8; x++) if (bytes[at + 8 + y * row + (x >> 3)] & (0x80 >> (x & 7))) px.fill(0, ((y + pad) * w + x + pad) * 4, ((y + pad) * w + x + pad) * 4 + 3)
    const code = jsQR(px, w, h + 2 * pad)
    if (code) found.push(code.data)
    at += 8 + row * h
  }
  return found
}

describe('QR code on the bill', () => {
  it.each([32, 48])('prints with the logo on %i columns and can be scanned', async (columns) => {
    const o = await bill()
    const job = await shop.db.printJob.findFirstOrThrow({ where: { orderId: o.id, kind: 'receipt' } })
    const doc = await renderJob(shop.db, job, { name: 'Till', columns })
    expect(scan(encodeDoc(doc, columns))).toEqual([await urlOf(o.id)])
    expect(doc[0].logo).toBe(true)
    const text = docText(doc, columns)
    expect(text.indexOf('[QR code]')).toBeGreaterThan(text.indexOf('TOTAL'))
    // The same code again on a reprint.
    expect(scan(encodeDoc(await renderJob(shop.db, { ...job, isReprint: true }, { name: 'Till', columns }), columns))).toEqual([await urlOf(o.id)])
  })
  it('is different for every bill and gives nothing away', async () => {
    const [a, b] = [await bill(), await bill()]
    expect(await urlOf(a.id)).not.toBe(await urlOf(b.id))
    expect(await urlOf(a.id)).toMatch(/^https:\/\/bills\.example\.com\/feedback\/[\w-]{16}$/)
  })
  it('is left out when it is off, has no address to go to, or the bill is cancelled', async () => {
    const o = await bill()
    const s = await getSettings(shop.db)
    expect(await feedbackUrl(shop.db, o.id, { ...s, feedback: { ...s.feedback, enabled: false } })).toBe('')
    expect(await feedbackUrl(shop.db, o.id, { ...s, whatsapp: { ...s.whatsapp, publicUrl: '' } })).toBe('')
    expect(docText(receiptDoc(await getOrder(shop.db, o.id), s, 48), 48)).not.toContain('QR')
    await cancelOrder(shop.db, { orderId: o.id, reason: 'test', restock: true }, shop.who, 'Boss', true, NOON)
    expect(await urlOf(o.id)).toBe('')
  })
  it('goes on the PDF as a code and a link', async () => {
    const o = await bill()
    const s = await getSettings(shop.db)
    const url = await urlOf(o.id)
    expect((await invoicePdf(o, s, true, url)).includes(url)).toBe(true)
    expect((await invoicePdf(o, s)).includes('/feedback/')).toBe(false)
  })
})

describe('ratings', () => {
  const good = { overall: 5, food: 4, service: null, comment: '  Lovely  ' }
  it('takes one per bill, even when two arrive together', async () => {
    const token = await tokenOf((await bill()).id)
    const both = await Promise.allSettled([giveFeedback(shop.db, token, good, NOON), giveFeedback(shop.db, token, { ...good, overall: 1 }, NOON)])
    expect(both.filter((x) => x.status === 'fulfilled')).toHaveLength(1)
    expect((await findVisit(shop.db, token, NOON)).state).toBe('done')
    await expect(giveFeedback(shop.db, token, good, NOON)).rejects.toThrow('already')
  })
  it('refuses wrong stars, long texts, old and made-up codes', async () => {
    const o = await bill()
    const token = await tokenOf(o.id)
    for (const bad of [{ overall: 0 }, { overall: 6 }, { overall: 2.5 }, { food: 9 }, { comment: 'x'.repeat(501) }]) await expect(giveFeedback(shop.db, token, { ...good, ...bad }, NOON)).rejects.toThrow()
    expect(await findVisit(shop.db, token, NOON + 29 * DAY)).toMatchObject({ state: 'open' })
    await expect(giveFeedback(shop.db, token, good, NOON + 31 * DAY)).rejects.toThrow('any more')
    for (const x of ['', String(o.id), 'AAAAAAAAAAAAAAAA', "' OR 1=1 --     "]) expect(await findVisit(shop.db, x, NOON)).toEqual({ state: 'unknown', id: null })
    expect(await shop.db.feedback.count({ where: { id: o.id } })).toBe(0)
  })
  it('cannot be changed or deleted by the restaurant', async () => {
    await expect(shop.db.feedback.updateMany({ data: { overall: 3 } })).rejects.toThrow()
    await expect(shop.db.feedback.deleteMany()).rejects.toThrow()
  })
  it('shows on the dashboard and in the report', async () => {
    const own = await newShop((s) => (s.whatsapp.publicUrl = 'https://bills.example.com'))
    const rate = async (x: object, at = NOON) => giveFeedback(own.db, (await own.db.order.findUniqueOrThrow({ where: { id: (await sell(own, [own.line('Cola')])).id } })).feedbackToken!, { ...good, ...x }, at)
    await rate({})
    await rate({ overall: 2, food: 1, service: 3, comment: 'Cold' }, NOON + 1000)
    await rate({ overall: 5, food: null, comment: '' }, NOON + 14 * 3_600_000) // 2 am: still the same business day
    await rate({ overall: 1 }, NOON + 17 * 3_600_000) // 5 am: the next one
    const f = (await dashboard(own.db, '2026-12-30')).feedback
    expect(f).toMatchObject({ count: 3, overall: 4, food: 2.5, service: 3 })
    expect(f.spread.map((s) => s.count)).toEqual([2, 0, 0, 1, 0])
    expect(f.latest.map((x) => x.comment)).toEqual(['Cold', 'Lovely'])
    const r = await runReport(own.db, 'feedback', { from: '2026-12-30', to: '2026-12-30' }, ['reports'])
    expect(r.rows).toHaveLength(3)
    expect(r.totals).toMatchObject({ overall: 4, food: 2.5 })
    await own.close()
  })
  it('comes back from the cloud copy to the shop, once', async () => {
    const cloud = await newDb()
    await setSync(shop.url, true)
    const [a, b] = [await bill(), await bill()]
    await pushChanges(shop.url, cloud.url)
    process.env.POS_CLOUD_VIEW = '1'
    try {
      for (const o of [a, b]) await giveFeedback(cloud.db, await tokenOf(o.id), good, NOON)
    } finally {
      delete process.env.POS_CLOUD_VIEW
    }
    // One of them was also given at the shop: the first one there stays.
    await giveFeedback(shop.db, await tokenOf(b.id), { ...good, overall: 3 }, NOON)
    expect(await pullFeedback(shop.url, cloud.url)).toBe(1)
    expect(await pullFeedback(shop.url, cloud.url)).toBe(0)
    await pushChanges(shop.url, cloud.url)
    const at = (db: typeof shop.db) => db.feedback.findMany({ where: { id: { in: [a.id, b.id] } }, orderBy: { id: 'asc' } })
    expect(await at(cloud.db)).toEqual(await at(shop.db))
    expect((await at(shop.db)).map((x) => [x.overall, x.comment, x.atShop])).toEqual([[5, 'Lovely', true], [3, 'Lovely', true]])
    await setSync(shop.url, false)
    await cloud.db.$disconnect()
  })
})

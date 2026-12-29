import net from 'node:net'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { encodeDoc } from '@/lib/print/encode'
import { cancelDoc, docText, receiptDoc } from '@/lib/print/layout'
import { claimNext, jobsForOrder, printStatus, requestPrint, retryJob, RETRY_DELAYS, STALE_CLAIM_MS, sweep } from '@/lib/server/jobs'
import { cancelOrder, saveOrder } from '@/lib/server/orders'
import { getSettings } from '@/lib/server/db'
import { startFakePrinter, type FakeMode } from '@/scripts/fake-printer-server'
import { printNext } from '@/service/worker'
import { draft, newShop, NOON, sell, type Shop } from './helpers'

let shop: Shop
let oven: Awaited<ReturnType<typeof startFakePrinter>>
let id: number
beforeAll(async () => {
  shop = await newShop()
})
afterAll(async () => {
  await oven.close()
  await shop.close()
})
beforeEach(async () => {
  await oven?.close()
  oven = await startFakePrinter()
  await shop.db.printJob.updateMany({ data: { status: 'printed' } })
  await point(oven.port)
  id = (await sell(shop, [shop.line('Margherita', { s: 'M', modIds: [shop.mod('Extra Cheese')], note: 'no onion' })])).id
})

const point = (port: number) => shop.db.printer.update({ where: { id: shop.oven.id }, data: { type: 'network', host: '127.0.0.1', port } })
const next = async (p = shop.oven) => printNext(shop.db, await shop.db.printer.findUniqueOrThrow({ where: { id: p.id } }))
const kot = async () => (await jobsForOrder(shop.db, id)).filter((j) => j.kind === 'kot')
const dueNow = () => shop.db.printJob.updateMany({ data: { dueAt: new Date(0) } })
const text = (b: Buffer) => b.toString('latin1')

describe('network printing', () => {
  it.each(['ok', 'silent'] as FakeMode[])('prints one ticket on a printer that is %s', async (mode) => {
    oven.mode = mode
    await next()
    expect(await next()).toBe(false)
    expect(await kot()).toMatchObject([{ status: 'printed', attempts: 1 }])
    expect(oven.tickets).toHaveLength(1)
    const t = text(oven.tickets[0])
    for (const part of ['ORDER 0', '1 x Margherita', 'MEDIUM 10"', '+ Extra Cheese', '>> no onion', 'TAKEAWAY']) expect(t).toContain(part)
    expect(t).not.toMatch(/339|Rs/) // no prices for the kitchen
    expect(t.startsWith('\x1b@')).toBe(true)
    expect(t).toContain('\x1dV') // paper cut
  })

  it('sends nothing when paper is out, retries, then prints exactly once', async () => {
    oven.mode = 'no-paper'
    await next()
    expect(await kot()).toMatchObject([{ status: 'queued', error: 'The printer is out of paper' }])
    expect((await printStatus(shop.db, null)).attention.filter((j) => j.kind === 'kot')).toHaveLength(1)
    oven.mode = 'ok'
    await dueNow()
    await next()
    expect(await kot()).toMatchObject([{ status: 'printed', isReprint: false, attempts: 2 }])
    expect(oven.tickets).toHaveLength(1)
  })

  it('gives up after its retries, warns, and prints on manual retry', async () => {
    const port = oven.port
    await oven.close()
    for (let i = 0; i <= RETRY_DELAYS.length; i++) (await dueNow(), await next())
    const [job] = await kot()
    expect(job).toMatchObject({ status: 'failed', error: expect.stringMatching(/refused/) })
    oven = await startFakePrinter({ port })
    expect(await retryJob(shop.db, job.id)).toBe(true)
    expect(await retryJob(shop.db, job.id)).toBe(false) // double click
    await next()
    expect(await kot()).toMatchObject([{ status: 'printed', isReprint: false }])
    expect(oven.tickets).toHaveLength(1)
  })

  it.each(['drops', 'paper-runs-out'] as FakeMode[])('never auto-retries when the outcome is unknown (%s)', async (mode) => {
    oven.mode = mode
    await next()
    expect(await kot()).toMatchObject([{ status: 'uncertain' }])
    await dueNow()
    expect(await next()).toBe(false)
    oven.mode = 'ok'
    await retryJob(shop.db, (await kot())[0].id)
    await next()
    expect(text(oven.tickets.at(-1)!)).toContain('REPRINT')
  })

  it('reports an address where nothing answers', async () => {
    const s = net.createServer().listen(0)
    const { port } = s.address() as net.AddressInfo
    await new Promise((r) => s.close(r))
    await point(port)
    await next()
    expect((await kot())[0]).toMatchObject({ status: 'queued', error: expect.stringMatching(/refused/) })
  })
})

describe('queue', () => {
  it('hands a job out only once, even to several workers', async () => {
    const got = await Promise.all(Array.from({ length: 5 }, () => claimNext(shop.db, shop.oven.id)))
    expect(got.filter(Boolean)).toHaveLength(1)
  })
  it('marks a job left by a crash as unknown instead of reprinting it', async () => {
    await claimNext(shop.db, shop.oven.id)
    await sweep(shop.db)
    expect((await kot())[0].status).toBe('printing')
    await sweep(shop.db, Date.now() + STALE_CLAIM_MS + 1000)
    expect((await kot())[0].status).toBe('uncertain')
  })
  it('does not print stale tickets after a long outage', async () => {
    await sweep(shop.db, Date.now() + 20 * 60_000)
    expect((await kot())[0].status).toBe('failed')
  })
  it('makes one marked copy when Reprint is pressed twice', async () => {
    await next()
    expect(await requestPrint(shop.db, id, { kind: 'kot' })).toBe('queued')
    expect(await requestPrint(shop.db, id, { kind: 'kot' })).toBe('already_queued')
    while (await next());
    expect(oven.tickets).toHaveLength(2)
    expect(text(oven.tickets[1])).toContain('REPRINT')
  })
  it('keeps the tickets of one order in order', async () => {
    const o = (await saveOrder(shop.db, await draft(shop, [shop.line('Farmhouse', { s: 'S' })], { mode: 'kitchen' }), shop.who, undefined, NOON)).order
    await next() // the ticket from beforeEach
    oven.mode = 'no-paper'
    await next() // fails and waits for its retry
    const more = await draft(shop, [{ ...o.items[0].config, itemId: o.items[0].id, qty: 3 }], { mode: 'kitchen', clientRef: o.clientRef, version: 1 })
    await saveOrder(shop.db, more, shop.who, undefined, NOON)
    oven.mode = 'ok'
    expect(await next()).toBe(false) // the change must not overtake
    await dueNow()
    while (await next());
    expect(oven.tickets.slice(1).map((t) => /ADD 2 x Farmhouse|1 x Farmhouse/.exec(text(t))![0])).toEqual(['1 x Farmhouse', 'ADD 2 x Farmhouse'])
  })
  it('prints a cancel ticket the kitchen cannot miss', async () => {
    await next()
    await cancelOrder(shop.db, { orderId: id, reason: 'Customer left', restock: true }, shop.who, 'Boss', true, NOON)
    await next()
    for (const part of ['CANCELLED', 'DO NOT PREPARE', '1 x Margherita', 'Customer left']) expect(text(oven.tickets[1])).toContain(part)
  })
  it('prints one ticket per item on an item-wise printer', async () => {
    await next()
    await shop.db.printer.update({ where: { id: shop.oven.id }, data: { itemWise: true } })
    await sell(shop, [shop.line('Farmhouse', { s: 'S' }), shop.line('French Fries'), shop.line('Cola')])
    while (await next());
    await shop.db.printer.update({ where: { id: shop.oven.id }, data: { itemWise: false } })
    expect(oven.tickets).toHaveLength(3)
  })
})

describe('receipt', () => {
  it('prints a cancellation slip, the shop\'s own logo and custom titles', async () => {
    const o = await sell(shop, [shop.line('Cola')])
    const { cancelOrder } = await import('@/lib/server/orders')
    const c = await cancelOrder(shop.db, { orderId: o.id, reason: 'Wrong item entered', restock: true }, shop.who, 'Boss', true, NOON)
    expect(await shop.db.printJob.count({ where: { orderId: o.id, kind: 'cancel' } })).toBe(1)
    const s = await getSettings(shop.db)
    s.cancelSlip = { ...s.cancelSlip, title: 'VOID BILL', footer: 'Ask for the manager' }
    const slip = cancelDoc(c, s, 32)
    for (const t of ['VOID BILL', o.invoiceNo!, 'Wrong item entered', 'Boss', 'Ask for the manager']) expect(docText(slip, 32)).toContain(t)
    expect(Math.max(...docText(slip, 32).split('\n').map((l) => l.length))).toBeLessThanOrEqual(32)
    const own = { width: 384, height: 16, bits: Buffer.alloc(48 * 16, 0xaa).toString('base64') }
    expect(encodeDoc(receiptDoc(c, s, 48, { logo: own }), 48).includes(Buffer.alloc(48 * 16, 0xaa))).toBe(true)
  })

  it.each([32, 42, 48])('fits %i columns in every template, with the logo on top', async (columns) => {
    const s = await getSettings(shop.db)
    const o = await sell(shop, [shop.line('Mushroom Truffle', { s: 'L', modIds: [shop.mod('Cheese Burst')], qty: 12 })])
    for (const template of ['standard', 'compact', 'detailed'] as const) {
      const doc = receiptDoc({ ...o, shop: { ...o.shop!, name: 'Pizzaro' } }, { ...s, receipt: { ...s.receipt, template } }, columns)
      expect(Math.max(...docText(doc, columns).split('\n').map((l) => l.length))).toBeLessThanOrEqual(columns)
      expect(docText(doc, columns)).toContain('TOTAL')
      expect(encodeDoc(doc, columns).includes(Buffer.from([0x1d, 0x76, 0x30, 0, 48, 0]))).toBe(template !== 'compact')
    }
  })
})

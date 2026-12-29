import net from 'node:net'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { openDb, type DB } from '@/lib/db'
import { createOrder } from '@/lib/orders'
import { claimNext, jobsForOrder, printStatus, requestPrint, retryJob, RETRY_DELAYS, STALE_CLAIM_MS, sweep } from '@/lib/print/jobs'
import { DEFAULT_SETTINGS, saveSettings } from '@/lib/settings'
import { printNext } from '@/print-service/worker'
import { startFakePrinter, type FakeMode } from '@/scripts/fake-printer-server'

let db: DB
let printer: Awaited<ReturnType<typeof startFakePrinter>>
let id: number

function pointAt(port: number) {
  const s = structuredClone(DEFAULT_SETTINGS)
  s.printers.kitchen = { ...s.printers.kitchen, type: 'network', host: '127.0.0.1', port }
  saveSettings(db, s)
}
const kot = () => jobsForOrder(db, id).filter((j) => j.kind === 'kot')
const dueNow = () => db.prepare('UPDATE print_jobs SET next_attempt_at = 0').run()

beforeEach(async () => {
  db = openDb(':memory:')
  printer = await startFakePrinter()
  pointAt(printer.port)
  id = createOrder(db, {
    clientRef: 'a'.repeat(32),
    lines: [{ productId: 1, sizeId: 2, crustId: null, toppingIds: [4], note: 'no onion', qty: 1 }],
    discount: { type: 'flat', value: 0 }, note: '', payment: { method: 'upi', note: '' }, expectedTotal: 35600,
  }).order.id
})
afterEach(() => printer.close())

describe('network printing', () => {
  it.each(['ok', 'silent'] as FakeMode[])('prints one ticket on a printer that is %s', async (mode) => {
    printer.mode = mode
    await printNext(db, 'kitchen')
    expect(await printNext(db, 'kitchen')).toBe(false)
    expect(kot()).toMatchObject([{ status: 'printed', attempts: 1 }])
    expect(printer.tickets).toHaveLength(1)
    const t = printer.tickets[0].toString('latin1')
    for (const part of ['ORDER 001', '1 x Margherita', 'MEDIUM 10"', '+ Extra Cheese', '>> no onion']) expect(t).toContain(part)
    expect(t.startsWith('\x1b@')).toBe(true)
    expect(t).toContain('\x1dV') // paper cut
  })

  it('sends nothing when paper is out, retries, then prints exactly once', async () => {
    printer.mode = 'no-paper'
    await printNext(db, 'kitchen')
    expect(kot()).toMatchObject([{ status: 'queued', error: 'The printer is out of paper' }])
    expect(printStatus(db, null).attention).toHaveLength(1)
    printer.mode = 'ok'
    dueNow()
    await printNext(db, 'kitchen')
    expect(kot()).toMatchObject([{ status: 'printed', isReprint: false, attempts: 2 }])
    expect(printer.tickets).toHaveLength(1)
  })

  it('gives up after its retries, warns, and prints on manual retry', async () => {
    const port = printer.port
    await printer.close()
    for (let i = 0; i <= RETRY_DELAYS.length; i++) (dueNow(), await printNext(db, 'kitchen'))
    expect(kot()).toMatchObject([{ status: 'failed' }])
    expect(printStatus(db, null).attention[0].error).toMatch(/refused/)
    printer = await startFakePrinter({ port })
    expect(retryJob(db, kot()[0].id)).toBe(true)
    expect(retryJob(db, kot()[0].id)).toBe(false) // double click
    await printNext(db, 'kitchen')
    expect(kot()).toMatchObject([{ status: 'printed', isReprint: false }])
    expect(printer.tickets).toHaveLength(1)
  })

  it.each(['drops', 'paper-runs-out'] as FakeMode[])('never auto-retries when the outcome is unknown (%s)', async (mode) => {
    printer.mode = mode
    await printNext(db, 'kitchen')
    expect(kot()).toMatchObject([{ status: 'uncertain' }])
    dueNow()
    expect(await printNext(db, 'kitchen')).toBe(false)
    // A manual retry is allowed, and the ticket says it may be a duplicate.
    printer.mode = 'ok'
    retryJob(db, kot()[0].id)
    await printNext(db, 'kitchen')
    expect(printer.tickets.at(-1)!.toString('latin1')).toContain('REPRINT')
  })

  it('reports an address where nothing answers', async () => {
    const s = net.createServer().listen(0)
    const port = (s.address() as net.AddressInfo).port
    await new Promise((r) => s.close(r))
    pointAt(port)
    await printNext(db, 'kitchen')
    expect(kot()[0]).toMatchObject({ status: 'queued', error: expect.stringMatching(/refused/) })
  })
})

describe('queue', () => {
  it('hands a job out only once', () => {
    expect(claimNext(db, 'kitchen')).toBeDefined()
    expect(claimNext(db, 'kitchen')).toBeUndefined()
  })
  it('marks a job left by a crash as unknown instead of reprinting it', () => {
    claimNext(db, 'kitchen')
    sweep(db)
    expect(kot()[0].status).toBe('printing')
    sweep(db, Date.now() + STALE_CLAIM_MS + 1000)
    expect(kot()[0].status).toBe('uncertain')
  })
  it('does not print stale tickets after a long outage', () => {
    sweep(db, Date.now() + 20 * 60_000)
    expect(kot()[0].status).toBe('failed')
  })
  it('makes one marked copy when Reprint is pressed twice', async () => {
    await printNext(db, 'kitchen')
    expect(requestPrint(db, id, 'kot')).toBe('queued')
    expect(requestPrint(db, id, 'kot')).toBe('already_queued')
    await printNext(db, 'kitchen')
    await printNext(db, 'kitchen')
    expect(printer.tickets).toHaveLength(2)
    expect(printer.tickets[1].toString('latin1')).toContain('REPRINT')
    expect(kot().map((j) => j.isReprint)).toEqual([false, true])
  })
})

import fs from 'node:fs'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { Agent, type Deps } from '@/agent/core'
import type { SyncRequest } from '@/lib/agent-protocol'
import { addDevice, openSession, overview, pair, revokeDevice, sync } from '@/lib/server/agents'
import { requestPrint } from '@/lib/server/jobs'
import { newShop, sell, type Shop } from './helpers'

/** A LAN printer on this computer: counts what arrives. */
async function printer(port = 0) {
  const got: Buffer[] = []
  const server = net.createServer((s) => {
    const chunks: Buffer[] = []
    s.on('data', (d: Buffer) => chunks.push(d))
    s.on('end', () => (got.push(Buffer.concat(chunks)), s.end()))
    s.on('error', () => {})
  })
  await new Promise<void>((r) => server.listen(port, '127.0.0.1', r))
  return { got, port: (server.address() as net.AddressInfo).port, close: () => new Promise((r) => server.close(r)) }
}

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pos-agent-'))
const usb = path.join(tmp, 'lp0') // stands in for /dev/usb/lp0
let shop: Shop
let lan: Awaited<ReturnType<typeof printer>>
beforeAll(async () => {
  shop = await newShop()
  await shop.db.setting.create({ data: { id: 'outlet', value: 'outlet-1' } })
  lan = await printer()
  fs.writeFileSync(usb, '')
  await shop.db.printer.updateMany({ where: { use: 'kitchen' }, data: { type: 'network', host: '127.0.0.1', port: lan.port, checkStatus: false } })
  await shop.db.printer.updateMany({ where: { use: 'receipt' }, data: { type: 'usb', device: usb } })
})
beforeEach(async () => void (await shop.db.printJob.deleteMany()))
afterAll(async () => {
  await lan.close()
  await shop.close()
  fs.rmSync(tmp, { recursive: true, force: true })
})

async function signIn(name = 'Counter') {
  const { code } = await addDevice(shop.db, name)
  const { secret } = await pair(shop.db, code.toLowerCase())
  const { token } = await openSession(shop.db, secret)
  return { code, secret, token, id: (await shop.db.printDevice.findFirstOrThrow({ orderBy: { id: 'desc' } })).id }
}
const server = (token: string) => (body: SyncRequest) => sync(shop.db, token, JSON.parse(JSON.stringify(body)))
let folders = 0
const newAgent = (token: string, more: Partial<Deps> = {}) => {
  const dir = more.dir ?? path.join(tmp, `agent-${folders++}`)
  return new Agent({ dir, post: server(token), probe: async () => 'Reachable', ...more })
}
/** Take, print, report. */
async function round(a: Agent) {
  await a.tick()
  await a.idle()
  await a.tick()
  await a.idle()
}
const jobs = () => shop.db.printJob.findMany({ orderBy: { id: 'asc' } })
const statuses = async () => (await jobs()).map((j) => j.status)
const bill = () => sell(shop, [shop.line('Cola')])
const emptyHeartbeat = { version: '1.0.0', platform: 'win32', holding: [], results: [], found: null, status: null, errors: [] }

describe('print agent sign-in', () => {
  it('pairs once, and stops the moment it is removed', async () => {
    const a = await signIn()
    await expect(pair(shop.db, a.code)).rejects.toThrow('expired')
    const late = await addDevice(shop.db, 'Late')
    await shop.db.printDevice.update({ where: { id: late.id }, data: { pairExpiresAt: new Date(0) } })
    await expect(pair(shop.db, late.code)).rejects.toThrow('expired')
    await expect(sync(shop.db, 'made-up', emptyHeartbeat)).rejects.toThrow('sign in')
    await expect(sync(shop.db, a.secret, emptyHeartbeat)).rejects.toThrow('sign in') // the long secret is not a token
    await sync(shop.db, a.token, emptyHeartbeat)
    await shop.db.printDevice.update({ where: { id: a.id }, data: { tokenExpiresAt: new Date(0) } })
    await expect(sync(shop.db, a.token, emptyHeartbeat)).rejects.toThrow('sign in')
    await revokeDevice(shop.db, a.id)
    await expect(openSession(shop.db, a.secret)).rejects.toThrow('no longer')
  })
  it('only reaches its own restaurant', async () => {
    const a = await signIn()
    await bill()
    await shop.db.$executeRaw`UPDATE "PrintJob" SET "restaurantId" = 'someone-else'`
    expect((await sync(shop.db, a.token, emptyHeartbeat)).jobs).toEqual([])
    await shop.db.printDevice.update({ where: { id: a.id }, data: { restaurantId: 'someone-else' } })
    await expect(sync(shop.db, a.token, emptyHeartbeat)).rejects.toThrow('sign in')
  })
})

describe('printing through the agent', () => {
  it('prints the KOT on the LAN printer and the bill over USB, without a browser', async () => {
    const before = lan.got.length
    const o = await bill()
    await round(newAgent((await signIn()).token))
    expect(await statuses()).toEqual(['printed', 'printed'])
    await expect.poll(() => lan.got.length).toBe(before + 1) // the other end of the cable is a moment behind
    expect(fs.readFileSync(usb).toString('latin1')).toContain(o.invoiceNo!)
    const view = await shop.db.$queryRaw<{ status: string; job_type: string; proof: string; invoice_id: string; device_id: number }[]>`SELECT * FROM print_jobs ORDER BY id`
    expect(view.map((v) => [v.job_type, v.status, v.proof, v.invoice_id])).toEqual([['kot', 'completed', 'sent', o.invoiceNo], ['receipt', 'completed', 'sent', o.invoiceNo]])
    const screen = await overview(shop.db)
    expect(screen.printers.find((p) => p.id === (view[0] as unknown as { printer_id: number }).printer_id)).toMatchObject({ waiting: 0, failed: 0, lastPrint: expect.any(String) })
  })
  it('retries a printer that is switched off, then prints once', async () => {
    const off = await printer()
    await off.close()
    await shop.db.printer.updateMany({ where: { use: 'kitchen' }, data: { port: off.port } })
    await bill()
    const a = newAgent((await signIn()).token)
    await round(a)
    expect((await jobs())[0]).toMatchObject({ status: 'queued', attempts: 1, error: expect.stringContaining('refused') })
    const back = await printer(off.port)
    await shop.db.printJob.updateMany({ data: { dueAt: new Date(Date.now() - 1000) } })
    await round(a)
    expect((await jobs())[0]).toMatchObject({ status: 'printed', attempts: 2 })
    expect(back.got).toHaveLength(1)
    await back.close()
    await shop.db.printer.updateMany({ where: { use: 'kitchen' }, data: { port: lan.port } })
  })
  it('ignores the same delivery twice', async () => {
    await bill()
    const { token } = await signIn()
    let sent = 0
    let first: Awaited<ReturnType<typeof sync>> | undefined
    const a = newAgent(token, { send: async () => (sent++, 'sent'), post: async (b) => (first ??= await sync(shop.db, token, b)) })
    for (let i = 0; i < 3; i++) await round(a)
    expect(sent).toBe(first!.jobs.length)
  })
  it('keeps results while the internet is down', async () => {
    await bill()
    const { token } = await signIn()
    let online = true
    const a = newAgent(token, { post: async (b) => (online ? server(token)(b) : Promise.reject(new Error('offline'))) })
    await a.tick()
    online = false
    await a.idle()
    await expect(a.tick()).rejects.toThrow('offline')
    expect(await statuses()).toEqual(['printing', 'printing'])
    online = true
    await a.tick()
    expect(await statuses()).toEqual(['printed', 'printed'])
  })
  it('gives a job out again when the answer got lost on the way', async () => {
    await bill()
    const { token } = await signIn()
    let lose = true
    const a = newAgent(token, { post: async (b) => {
      const answer = await server(token)(b)
      if (lose) throw new Error('connection reset')
      return answer
    } })
    await expect(a.tick()).rejects.toThrow()
    lose = false
    await a.tick()
    expect(await statuses()).toEqual(['printing', 'printing']) // too soon to be sure
    await shop.db.printJob.updateMany({ data: { claimedAt: new Date(Date.now() - 20_000) } })
    await round(a)
    expect(await statuses()).toEqual(['printed', 'printed'])
  })
  it('after a restart (of Windows, say) finishes what had not started and never repeats what had', async () => {
    await bill()
    const { token } = await signIn()
    const dir = path.join(tmp, 'restart')
    let started = 0
    // The first ticket hangs mid-print on each printer; the computer is then switched off.
    const before = newAgent(token, { dir, send: () => (started++, new Promise(() => {})) })
    await before.tick()
    await new Promise((r) => setTimeout(r, 50))
    expect(started).toBe(2)
    const saved = JSON.parse(fs.readFileSync(path.join(dir, 'queue.json'), 'utf8'))
    saved.jobs[1].state = 'held' // the bill had not started
    fs.writeFileSync(path.join(dir, 'queue.json'), JSON.stringify(saved))
    let printed = 0
    const after = newAgent(token, { dir, send: async () => (printed++, 'sent') })
    await after.idle()
    await after.tick()
    expect(printed).toBe(1)
    expect((await jobs()).map((j) => [j.kind, j.status])).toEqual([['kot', 'uncertain'], ['receipt', 'printed']])
  })
  it('never lets two computers, or two quick taps, print one ticket twice', async () => {
    const orders = await Promise.all(Array.from({ length: 4 }, bill)) // several tills at once
    let printed = 0
    const send = async () => (printed++, 'sent' as const)
    const [a, b] = [newAgent((await signIn('A')).token, { send }), newAgent((await signIn('B')).token, { send })]
    for (let i = 0; i < 12; i++) await Promise.all([round(a), round(b)])
    expect(printed).toBe(8)
    expect(new Set(await statuses())).toEqual(new Set(['printed']))
    await Promise.all([requestPrint(shop.db, orders[0].id, { kind: 'receipt' }), requestPrint(shop.db, orders[0].id, { kind: 'receipt' })])
    await round(a)
    expect(printed).toBe(9)
  })
  it('leaves a USB printer to the computer it is plugged into', async () => {
    const [counter, kitchen] = [await signIn('Counter PC'), await signIn('Kitchen PC')]
    await shop.db.printer.updateMany({ where: { use: 'receipt' }, data: { deviceId: counter.id } })
    await bill()
    const taken = await sync(shop.db, kitchen.token, emptyHeartbeat)
    expect(taken.jobs.map((j) => j.kind)).toEqual(['kot'])
    expect((await sync(shop.db, counter.token, emptyHeartbeat)).jobs.map((j) => j.kind)).toEqual(['receipt'])
    await shop.db.printer.updateMany({ data: { deviceId: null } })
  })
  it('keeps the bill when nothing can print it', async () => {
    const o = await bill() // no agent at all
    expect((await shop.db.order.findUniqueOrThrow({ where: { id: o.id } })).status).toBe('confirmed')
    expect(await statuses()).toEqual(['queued', 'queued'])
  })
})

import { createHash, createPublicKey, createVerify, X509Certificate } from 'node:crypto'
import type { Status } from 'qz-tray'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { SyncRequest } from '@/lib/agent-protocol'
import { PrintQueue, type Journal } from '@/lib/print/queue'
import { QzPrinters } from '@/lib/print/qz'
import { getSettings } from '@/lib/server/db'
import { exchange } from '@/lib/server/agents'
import { certificateInfo, signingKey, signRequest } from '@/lib/server/qz'
import { envKey, newKey } from '@/lib/server/qz-key'
import { newShop, sell, type Shop } from './helpers'

const { default: real } = await import('qz-tray')
let shop: Shop
let certificate = ''
beforeAll(async () => {
  shop = await newShop()
  const k = newKey()
  Object.assign(process.env, { QZ_PRIVATE_KEY: k.privateKey.replaceAll('\n', '\\n'), QZ_CERTIFICATE: k.certificate })
  await shop.db.setting.create({ data: { id: 'outlet', value: 'outlet-1' } })
  // The test bills have a fixed date, so on any later day a report for it would join the queue.
  const s = await getSettings(shop.db)
  const value = { ...s, pos: { ...s.pos, printDayReport: false } }
  await shop.db.setting.upsert({ where: { id: 'settings' }, create: { id: 'settings', value }, update: { value } })
  certificate = (await signingKey(shop.db)).certificate
})
beforeEach(async () => void (await shop.db.printJob.deleteMany()))
afterAll(() => shop.close())

const NAME = 'XP-V320M'
async function station(name = 'Counter') {
  return shop.db.printDevice.create({ data: { name, kind: 'qz', restaurantId: 'outlet-1', secretHash: `${name}${Math.random()}` } })
}
type Device = Awaited<ReturnType<typeof station>>
const give = (d: Device | null) => shop.db.printer.updateMany({ data: { type: 'system', systemName: NAME, deviceId: d?.id ?? null } })

/** Behaves like QZ Tray 2.2.6 did when it was tried: it checks signatures, and reports what becomes of a job afterwards. */
function fakeTray() {
  let sign!: (r: string) => (ok: (s: string) => void, no: (e: unknown) => void) => void
  let tell!: (e: Status) => void
  let closed = () => {}
  const t = {
    running: true, trusted: true, windows: 0, installed: [NAME, 'Microsoft Print to PDF'], after: ['PRINTING', 'COMPLETE'], reject: '', silent: false,
    printed: [] as string[], cleared: [] as number[], events: (s: string) => tell({ printerName: NAME, eventType: 'PRINTER', statusText: s, severity: '', message: '' }),
    quit() {
      t.running = active = false
      closed()
    },
  }
  let active = false
  let jobs = 0
  const check = async (call: string, params: unknown, timestamp = Date.now()) => {
    const request = JSON.stringify({ call, params, timestamp })
    const signature = await new Promise<string>((ok, no) => sign(request)(ok, no))
    if (!t.trusted) (t.windows++, await new Promise((r) => setTimeout(r, 900))) // someone presses Allow
    const v = createVerify('RSA-SHA512').update(createHash('sha256').update(request).digest('hex'))
    if (!v.verify(new X509Certificate(certificate).publicKey, signature, 'base64')) throw new Error('Bad signature on request')
  }
  const lib = {
    websocket: { connect: async () => { if (!t.running) throw new Error('Unable to establish connection with QZ Tray'); active = true }, disconnect: async () => {}, isActive: () => active, setClosedCallbacks: (f: () => void) => (closed = f) },
    security: { setCertificatePromise: () => {}, setSignatureAlgorithm: () => {}, setSignaturePromise: (f: typeof sign) => (sign = f) },
    api: { getVersion: async () => '2.2.6', setSha256Type: () => {} },
    printers: {
      find: async () => (await check('printers.find', {}), t.installed), startListening: async (p: null) => check('printers.startListening', { printerNames: [p] }),
      getStatus: async () => {}, setPrinterCallbacks: (f: typeof tell) => (tell = f), clearQueue: async (o: { jobId: number }) => (await check('printers.clearQueue', o), void t.cleared.push(o.jobId)),
    },
    // The real library's own requests, minus its check for a live connection.
    configs: { create: (p: string, o: object) => ((c) => Object.assign(c, { getOptions: () => c.config }))(real.configs.create(p, o)) },
    print: async (c: { getPrinter(): unknown; getOptions(): Record<string, unknown> }, data: { data: string }[], _: unknown, [timestamp]: number[]) => {
      if (t.silent) return new Promise(() => {})
      await check('print', { printer: c.getPrinter(), options: c.getOptions(), data }, timestamp)
      if (t.reject) throw new Error(t.reject)
      const jobId = ++jobs
      if (t.after.some((s) => ['COMPLETE', 'SENT'].includes(s))) t.printed.push(Buffer.from(data[0].data, 'base64').toString('latin1'))
      // CUPS puts a space in front of the name.
      t.after.forEach((statusText, i) => setTimeout(() => tell({ printerName: NAME, eventType: 'JOB', statusText, severity: '', message: '', jobName: ` ${c.getOptions().jobName}`, jobId }), 5 + i * 5))
    },
  }
  return { ...t, lib: lib as unknown as typeof real, t }
}

function browser(d: Device, tray = fakeTray(), memory: { journal: Journal | null } = { journal: null }) {
  const printers = new QzPrinters(tray.lib, { certificate: async () => certificate, sign: (r) => signRequest(shop.db, d.id, r), secure: false, times: { answer: 300, quiet: 150, finish: 300 } })
  const post = async (b: SyncRequest) => exchange(shop.db, (await shop.db.printDevice.findUniqueOrThrow({ where: { id: d.id } })), JSON.parse(JSON.stringify(b)))
  const queue = new PrintQueue({
    version: '2', platform: 'qz', post, store: { load: () => structuredClone(memory.journal), save: (j) => void (memory.journal = structuredClone(j)) },
    send: (j, ok) => printers.print(j, ok), discover: () => printers.discover(), probe: (p) => printers.probe(p), ready: () => printers.connected,
  })
  return { tray: tray.t, printers, queue, memory, round: async () => (await queue.tick(), await queue.idle(), await queue.tick()) }
}
const jobs = () => shop.db.printJob.findMany({ orderBy: { id: 'asc' } })
const bill = () => sell(shop, [shop.line('Cola')])
const due = () => shop.db.printJob.updateMany({ where: { status: 'queued' }, data: { dueAt: new Date(0) } })

describe('signing', () => {
  it('uses the key from the environment, and never tells it', async () => {
    const [a, b] = [await signingKey(shop.db), await signingKey(shop.db)]
    expect(a.certificate).toBe(b.certificate)
    const info = await certificateInfo(shop.db)
    expect(JSON.stringify(info)).not.toContain('PRIVATE')
    expect(info).toMatchObject({ certificate: a.certificate, inDatabase: false })
    expect(info.daysLeft).toBeGreaterThan(3600)
    expect(await shop.db.signingKey.count()).toBe(0)
    const c = new X509Certificate(a.certificate)
    expect(c.verify(c.publicKey)).toBe(true)
    expect(c.publicKey.export({ type: 'spki', format: 'pem' })).toBe(createPublicKey(a.privateKey).export({ type: 'spki', format: 'pem' }))
    expect(new Date(c.validTo).getFullYear()).toBeGreaterThan(new Date().getFullYear() + 8)
  })
  it('says what is wrong with the key', () => {
    const [a, b] = [newKey(), newKey()]
    const env = (QZ_PRIVATE_KEY: string, QZ_CERTIFICATE: string) => () => envKey({ QZ_PRIVATE_KEY, QZ_CERTIFICATE } as unknown as NodeJS.ProcessEnv)
    expect(env('', '')()).toBeNull()
    expect(env(a.privateKey, '')).toThrow('QZ_CERTIFICATE is missing')
    expect(env(a.privateKey, b.certificate)).toThrow('do not belong together')
    expect(env('x', a.certificate)).toThrow('cannot be read')
    expect(env(`"${a.privateKey.replaceAll('\n', '\\n')}"`, a.certificate)()).toMatchObject({ certificate: a.certificate.trim() })
  })
  it('an older key in the database works until there is one in the environment', async () => {
    const mine = { ...process.env }
    const old = newKey()
    await shop.db.signingKey.create({ data: { id: 1, ...old } })
    delete process.env.QZ_PRIVATE_KEY
    delete process.env.QZ_CERTIFICATE
    expect(await certificateInfo(shop.db)).toMatchObject({ certificate: old.certificate, inDatabase: true })
    Object.assign(process.env, { QZ_PRIVATE_KEY: mine.QZ_PRIVATE_KEY, QZ_CERTIFICATE: mine.QZ_CERTIFICATE })
    expect((await signingKey(shop.db)).certificate).toBe(certificate)
    expect(await shop.db.signingKey.count()).toBe(0)
  })
  it('does not sign what a browser makes up', async () => {
    const d = await station()
    await give(d)
    const ask = (call: string, params: unknown = {}) => signRequest(shop.db, d.id, JSON.stringify({ call, params, timestamp: Date.now() }))
    for (const call of ['print', 'usb.sendData', 'file.write', 'socket.open', 'serial.openPort', 'printers.clearQueue']) await expect(ask(call)).rejects.toThrow('not something')
    await expect(ask('printers.clearQueue', { printerName: 'Office printer', jobId: 1 })).rejects.toThrow('not something')
    await expect(ask('printers.clearQueue', { printerName: NAME })).rejects.toThrow('not something') // would empty the whole queue
    expect(await ask('printers.clearQueue', { printerName: NAME, jobId: 4 })).toBeTruthy()
    await expect(signRequest(shop.db, d.id, 'x')).rejects.toThrow('Invalid')
  })
})

describe('printing with QZ Tray', () => {
  it('takes no job before QZ Tray has answered', async () => {
    const d = await station()
    await give(d)
    await bill()
    const b = browser(d)
    b.tray.running = false
    expect(await b.printers.connect()).toBe(false)
    await b.round()
    expect((await jobs()).map((j) => j.status)).toEqual(['queued', 'queued'])
    expect((await shop.db.printDevice.findUniqueOrThrow({ where: { id: d.id } })).ready).toBe(false)
    b.tray.running = true
    expect(await b.printers.connect()).toBe(true)
    await b.round()
    await b.round()
    expect((await jobs()).map((j) => [j.kind, j.status, j.proof])).toEqual([['kot', 'printed', 'sent'], ['receipt', 'printed', 'sent']])
    expect(b.tray.printed).toHaveLength(2)
  })
  it('a QZ Tray that does not trust the shop is asked as little as possible', async () => {
    const d = await station()
    await give(d)
    const b = browser(d)
    b.tray.trusted = false
    expect(await b.printers.connect()).toBe(true)
    expect(b.printers.state).toMatchObject({ state: 'connected', untrusted: true })
    const before = b.tray.windows
    for (let i = 0; i < 3; i++) await b.queue.probe()
    await b.round()
    expect(b.tray.windows).toBe(before)
  })
  it('says when the server cannot sign, instead of blaming QZ Tray', async () => {
    const d = await station()
    const mine = process.env.QZ_CERTIFICATE
    process.env.QZ_CERTIFICATE = newKey().certificate
    const b = browser(d)
    expect(await b.printers.connect()).toBe(false)
    process.env.QZ_CERTIFICATE = mine
    expect(b.printers.state.error).toContain('do not belong together')
    expect(await b.printers.connect()).toBe(true)
  })
  it('says no more than it knows', async () => {
    const d = await station()
    await give(d)
    const b = browser(d)
    await b.printers.connect()
    const outcome = async (after: string[]) => {
      await shop.db.printJob.deleteMany()
      await shop.db.printJob.create({ data: { kind: 'test', printerId: (await shop.db.printer.findFirstOrThrow()).id, dueAt: new Date(0), expiresAt: new Date(Date.now() + 60_000) } })
      b.tray.after = after
      await b.round()
      const [j] = await jobs()
      return [j.status, j.proof, j.error]
    }
    expect(await outcome(['SPOOLING', 'PRINTING', 'SENT'])).toEqual(['printed', 'sent', null])
    expect(await outcome([])).toEqual(['printed', 'submitted', null]) // Windows took it and said nothing more
    expect(await outcome(['PRINTING', 'DELETED'])).toEqual(['printed', 'submitted', null])
    expect(await outcome(['PRINTING', 'PAPEROUT', 'DELETED'])).toEqual(['uncertain', '', 'The printer is out of paper'])
    expect(await outcome(['CANCELED'])).toEqual(['uncertain', '', 'Windows cancelled this ticket'])
    expect(b.tray.cleared).toEqual([])
    // Stuck: taken back out of the Windows queue, so it does not come out by surprise.
    expect(await outcome(['PRINTING', 'OFFLINE'])).toEqual(['uncertain', '', expect.stringContaining('offline')])
    expect(b.tray.cleared).toHaveLength(1)
  })
  it('waits while the printer is off or missing, then prints once', async () => {
    const d = await station()
    await give(d)
    const b = browser(d)
    await b.printers.connect()
    await bill()
    b.tray.events('OFFLINE')
    await b.round()
    expect((await jobs())[0]).toMatchObject({ status: 'queued', attempts: 1, error: expect.stringContaining('offline') })
    b.tray.events('OK')
    b.tray.installed = []
    await due()
    await b.round()
    expect((await jobs())[0]).toMatchObject({ status: 'queued', error: expect.stringContaining('not installed') })
    b.tray.installed = [NAME]
    for (let i = 0; i < 3; i++) (await due(), await b.round())
    expect((await jobs()).map((j) => j.status)).toEqual(['printed', 'printed'])
    expect(b.tray.printed).toHaveLength(2)
  })
  it('never repeats a ticket after the tab was closed or QZ Tray did not answer', async () => {
    const d = await station()
    await give(d)
    await bill()
    const first = browser(d)
    await first.printers.connect()
    first.tray.silent = true
    await first.queue.tick() // closed while sending
    await new Promise((r) => setTimeout(r, 50))
    const second = browser(d, fakeTray(), { journal: structuredClone(first.memory.journal) })
    await second.printers.connect()
    await second.round()
    await second.round()
    expect((await jobs())[0]).toMatchObject({ status: 'uncertain' })
    expect(second.tray.printed.length).toBeLessThan(2)
  })
  it('leaves other computers\' printers alone, and the others leave its printers alone', async () => {
    const [mine, other] = [await station('A'), await station('B')]
    await give(mine)
    await bill()
    const b = browser(other)
    await b.printers.connect()
    await b.round()
    await shop.db.printer.updateMany({ data: { deviceId: null } })
    await b.round() // not given to anyone: for the print agent, not for browsers
    expect(b.tray.printed).toEqual([])
    expect((await jobs()).map((j) => j.status)).toEqual(['queued', 'queued'])
  })
  it('a changed ticket no longer fits its signature', async () => {
    const d = await station()
    await give(d)
    await bill()
    const b = browser(d)
    await b.printers.connect()
    const { jobs: [job] } = await exchange(shop.db, d, { version: '2', platform: 'qz', holding: [], results: [], found: null, status: null, errors: [], clock: Date.now() })
    await expect(b.printers.print({ ...job, data: Buffer.from('free pizza').toString('base64') }, () => {})).rejects.toThrow('Bad signature')
    expect(b.tray.printed).toEqual([])
  })
})

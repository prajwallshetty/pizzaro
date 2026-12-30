import fs from 'node:fs'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { AGENT_VERSION, type AgentJob, type Found, type PrinterTarget, type SyncRequest, type SyncResponse } from '../lib/agent-protocol'
import { listPrinters, PrintError, sendToPrinter, targetKey, type Proof } from '../lib/print/transport'

/*
 * The print agent's memory and behaviour, without any network code of its own.
 *
 * Every job is written to disk before anything is sent to a printer, and marked
 * "sending" just before. After a crash, a "sending" job is reported as unknown and
 * never sent again by itself; a job that had not started is printed.
 */

type Result = SyncRequest['results'][number]
type Held = AgentJob & { state: 'held' | 'sending' | 'done'; result?: Result }
type Journal = { jobs: Held[]; finished: string[] }
const key = (j: { id: number; claim: string }) => `${j.id}:${j.claim}`

export type Deps = {
  dir: string
  post: (body: SyncRequest) => Promise<SyncResponse>
  send?: typeof sendToPrinter
  discover?: () => Promise<Found>
  probe?: (p: PrinterTarget) => Promise<string>
  log?: (message: string, problem?: boolean) => void
}

export class Agent {
  private journal: Journal
  private lanes = new Map<string, Promise<void>>()
  private errors: string[] = []
  private found: Found | null = null
  private status: Record<string, string> | null = null
  private printers: PrinterTarget[] = []
  private probedAt = 0
  private file: string

  constructor(private d: Deps) {
    fs.mkdirSync(d.dir, { recursive: true })
    this.file = path.join(d.dir, 'queue.json')
    this.journal = this.load()
    for (const j of this.journal.jobs)
      if (j.state === 'sending') this.finish(j, { ok: false, proof: null, uncertain: true, error: 'The print agent stopped while this was printing' })
    this.save()
    for (const j of this.journal.jobs) if (j.state === 'held') this.run(j)
  }

  private load(): Journal {
    try {
      return JSON.parse(fs.readFileSync(this.file, 'utf8'))
    } catch (e) {
      // A damaged file is kept for looking at, not silently thrown away.
      if (fs.existsSync(this.file)) fs.renameSync(this.file, `${this.file}.damaged-${Date.now()}`)
      return { jobs: [], finished: [] }
    }
  }
  private save() {
    fs.writeFileSync(`${this.file}.tmp`, JSON.stringify(this.journal))
    fs.renameSync(`${this.file}.tmp`, this.file)
  }
  private say(message: string, problem = false) {
    this.d.log?.(message, problem)
    if (problem) this.errors = [...this.errors, `${new Date().toISOString()} ${message}`.slice(0, 300)].slice(-10)
  }
  private finish(j: Held, r: Omit<Result, 'id' | 'claim'>) {
    j.state = 'done'
    j.result = { id: j.id, claim: j.claim, ...r }
    j.data = j.text = ''
    this.journal.finished = [...this.journal.finished, key(j)].slice(-1000)
  }

  /** One lane per physical printer: tickets come out in order, and a stuck printer holds up only itself. */
  private run(j: Held) {
    const target = targetKey(j.printer)
    const next = (this.lanes.get(target) ?? Promise.resolve()).then(() => this.print(j)).catch((e) => this.say(`Job ${j.id}: ${e.message}`, true))
    this.lanes.set(target, next)
  }
  private async print(j: Held) {
    if (Date.parse(j.expiresAt) < Date.now()) this.finish(j, { ok: false, proof: null, uncertain: false, error: 'Too old to print automatically' })
    else {
      j.state = 'sending'
      this.save() // before the first byte
      try {
        const proof: Proof = await (this.d.send ?? sendToPrinter)(j.printer, Buffer.from(j.data, 'base64'), { name: `${String(j.id).padStart(6, '0')}-${j.kind}`, text: j.text })
        this.finish(j, { ok: true, proof, uncertain: false, error: null })
        this.say(`Job ${j.id} (${j.kind}) sent to the printer`)
      } catch (e) {
        const error = e instanceof Error ? e.message : String(e)
        this.finish(j, { ok: false, proof: null, uncertain: e instanceof PrintError && e.uncertain, error: error.slice(0, 500) })
        this.say(`Job ${j.id} (${j.kind}): ${error}`, true)
      }
    }
    this.save()
  }

  /** Resolves when nothing is printing. */
  async idle() {
    await Promise.all(this.lanes.values())
  }

  /** Talk to the server once. Results stay on disk until it has taken them. */
  async tick(): Promise<number> {
    const results = this.journal.jobs.filter((j) => j.state === 'done').map((j) => j.result!)
    const found = this.found
    const status = this.status
    const answer = await this.d.post({ version: AGENT_VERSION, platform: os.platform(), holding: this.journal.jobs.map((j) => j.id), results, found, status, errors: this.errors })
    const sent = new Set(results.map(key))
    this.journal.jobs = this.journal.jobs.filter((j) => !(j.state === 'done' && sent.has(key(j))))
    if (this.found === found) this.found = null
    this.status = null
    this.printers = answer.printers
    let taken = 0
    for (const job of answer.jobs) {
      // The same delivery twice prints once.
      if (this.journal.finished.includes(key(job)) || this.journal.jobs.some((j) => key(j) === key(job))) continue
      const held: Held = { ...job, state: 'held' }
      this.journal.jobs.push(held)
      this.save()
      this.run(held)
      taken++
    }
    this.save()
    if (answer.scan) void this.discover(true)
    if (Date.now() - this.probedAt > 30_000) void this.probe()
    return taken
  }

  async discover(network: boolean) {
    try {
      this.found = await (this.d.discover ?? (() => discover(network)))()
    } catch (e) {
      this.say(`Looking for printers: ${(e as Error).message}`, true)
    }
  }

  async probe() {
    this.probedAt = Date.now()
    const probe = this.d.probe ?? probePrinter
    this.status = Object.fromEntries(await Promise.all(this.printers.map(async (p) => [String(p.id), await probe(p).catch(() => 'Unknown')])))
  }
}

const connects = (host: string, port: number, ms: number) =>
  new Promise<boolean>((resolve) => {
    const s = net.connect({ host, port })
    const done = (ok: boolean) => (s.destroy(), resolve(ok))
    s.setTimeout(ms, () => done(false))
    s.once('connect', () => done(true))
    s.once('error', () => done(false))
  })

async function probePrinter(p: PrinterTarget): Promise<string> {
  if (p.type === 'network') return (await connects(p.host, p.port, 1500)) ? 'Reachable' : 'Not reachable'
  if (p.type === 'usb') return fs.existsSync(p.device) ? 'Connected' : 'Not connected'
  if (p.type === 'system') return (await listPrinters()).system.includes(p.systemName) ? 'Installed' : 'Not installed'
  return 'Saves to a file'
}

/** Installed and USB printers, and, when asked, anything on this network listening on the printer port 9100. */
async function discover(network: boolean): Promise<Found> {
  const { system, usb } = await listPrinters()
  const found: string[] = []
  if (network) {
    const own = Object.values(os.networkInterfaces()).flat().filter((a) => a && a.family === 'IPv4' && !a.internal && /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(a.address))
    const hosts = [...new Set(own.slice(0, 2).flatMap((a) => Array.from({ length: 254 }, (_, i) => `${a!.address.split('.').slice(0, 3).join('.')}.${i + 1}`)))]
    for (let i = 0; i < hosts.length; i += 64) await Promise.all(hosts.slice(i, i + 64).map(async (h) => (await connects(h, 9100, 500)) && found.push(h)))
  }
  return { system: system.slice(0, 100), usb: usb.slice(0, 100), network: found.sort().slice(0, 100) }
}

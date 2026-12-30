import type { AgentJob, Found, PrinterTarget, SyncRequest, SyncResponse } from '../agent-protocol'

/*
 * The memory of whatever prints: the Windows print agent, or a browser with QZ Tray.
 * No files, sockets or browser code in here.
 *
 * Every job is saved before anything is sent to a printer, and marked "sending" just
 * before. After a crash, a "sending" job is reported as unknown and never sent again by
 * itself; a job that had not started is printed.
 */

/**
 * How sure we are. submitted: the computer's print queue took it, nothing more is known.
 * sent: it left for the printer. checked: the printer answered afterwards.
 */
export type Proof = 'submitted' | 'sent' | 'checked'

type Result = SyncRequest['results'][number]
type Held = AgentJob & { state: 'held' | 'sending' | 'done'; accepted?: boolean; result?: Result }
export type Journal = { jobs: Held[]; finished: string[] }
const key = (j: { id: number; claim: string }) => `${j.id}:${j.claim}`

/** Two entries for one physical printer must take turns. */
export const targetKey = (p: Pick<PrinterTarget, 'type' | 'host' | 'port' | 'device' | 'systemName'>): string =>
  p.type === 'network' ? `${p.host}:${p.port}` : p.type === 'usb' ? p.device : `${p.type}:${p.systemName}`

export type QueueDeps = {
  version: string
  platform: string
  store: { load(): Journal | null; save(j: Journal): void }
  post: (body: SyncRequest) => Promise<SyncResponse>
  /** An error with uncertain = true means that something may have been printed. */
  send: (job: AgentJob, accepted: () => void) => Promise<Proof>
  discover: (network: boolean) => Promise<Found>
  probe: (p: PrinterTarget) => Promise<string>
  /** Can it print right now? If not, it takes no new jobs. */
  ready?: () => boolean
  log?: (message: string, problem?: boolean) => void
}

export class PrintQueue {
  private journal: Journal
  private lanes = new Map<string, Promise<void>>()
  private errors: string[] = []
  private found: Found | null = null
  private status: Record<string, string> | null = null
  private printers: PrinterTarget[] = []
  private probedAt = 0

  constructor(private d: QueueDeps) {
    this.journal = d.store.load() ?? { jobs: [], finished: [] }
    for (const j of this.journal.jobs)
      if (j.state === 'sending')
        this.finish(j, j.accepted ? { ok: true, proof: 'submitted', uncertain: false, error: null } : { ok: false, proof: null, uncertain: true, error: 'Printing was interrupted (closed or restarted)' })
    this.save()
    for (const j of this.journal.jobs) if (j.state === 'held') this.run(j)
  }

  private save() {
    this.d.store.save(this.journal)
  }
  private say(message: string, problem = false) {
    this.d.log?.(message, problem)
    if (problem) this.errors = [...this.errors, `${new Date().toISOString()} ${message}`.slice(0, 300)].slice(-10)
  }
  private finish(j: Held, r: Omit<Result, 'id' | 'claim'>) {
    j.state = 'done'
    j.result = { id: j.id, claim: j.claim, ...r }
    j.data = j.text = ''
    this.journal.finished = [...this.journal.finished, key(j)].slice(-500)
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
        const proof = await this.d.send(j, () => {
          j.accepted = true
          this.save()
        })
        this.finish(j, { ok: true, proof, uncertain: false, error: null })
        this.say(`Job ${j.id} (${j.kind}) ${proof === 'submitted' ? 'handed to the print queue' : 'sent to the printer'}`)
      } catch (e) {
        const error = e instanceof Error ? e.message : String(e)
        this.finish(j, { ok: false, proof: null, uncertain: (e as { uncertain?: unknown })?.uncertain === true, error: error.slice(0, 500) })
        this.say(`Job ${j.id} (${j.kind}): ${error}`, true)
      }
    }
    this.save()
  }

  /** Resolves when nothing is printing. */
  async idle() {
    await Promise.all(this.lanes.values())
  }

  /** Talk to the server once. Results are kept until it has taken them. */
  async tick(): Promise<number> {
    const results = this.journal.jobs.filter((j) => j.state === 'done').map((j) => j.result!)
    const found = this.found
    const status = this.status
    const answer = await this.d.post({
      version: this.d.version, platform: this.d.platform, ready: this.d.ready?.() ?? true, clock: Date.now(),
      holding: this.journal.jobs.map((j) => j.id), results, found, status, errors: this.errors,
    })
    const sent = new Set(results.map(key))
    this.journal.jobs = this.journal.jobs.filter((j) => !(j.state === 'done' && sent.has(key(j))))
    if (this.found === found) this.found = null
    if (this.status === status) this.status = null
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
      this.found = await this.d.discover(network)
    } catch (e) {
      this.say(`Looking for printers: ${(e as Error).message}`, true)
    }
  }

  /** Look at every printer now, for example because something about one has changed. */
  async probe() {
    this.probedAt = Date.now()
    this.status = Object.fromEntries(await Promise.all(this.printers.map(async (p) => [String(p.id), await this.d.probe(p).catch(() => 'Unknown')])))
  }
}

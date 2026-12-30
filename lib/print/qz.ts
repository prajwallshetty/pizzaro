import type qzTray from 'qz-tray'
import type { Status } from 'qz-tray'
import type { AgentJob, Found, PrinterTarget } from '../agent-protocol'
import type { Proof } from './queue'

/*
 * Talks to QZ Tray, the program on this computer that reaches its printers. Runs in the
 * browser. The library is passed in, so tests can use a stand-in.
 *
 * qz.print() finishing only means that Windows took the ticket into its queue. What
 * became of it comes later as status messages about the job.
 */

type Qz = typeof qzTray
export type QzState = { state: 'off' | 'connecting' | 'asking' | 'connected'; version: string; error: string; /** It asked a person, so it does not trust this POS here. */ untrusted: boolean }
type Times = { answer: number; quiet: number; finish: number }

export class QzError extends Error {
  constructor(message: string, public uncertain = false) {
    super(message)
  }
}

/** Windows says these when the ticket has left its queue for the printer. */
const LEFT = ['COMPLETE', 'SENT', 'RETAINED']
const STOPPED = ['ABORTED', 'CANCELED']
const JOB_TROUBLE: Record<string, string> = { ERROR: 'The printer reports an error', OFFLINE: 'The printer is offline (switched off or unplugged?)', PAPEROUT: 'The printer is out of paper', USER_INTERVENTION: 'The printer needs attention' }
/** With these the printer cannot take a ticket, so none is sent: it would come out much later, by surprise. */
const PRINTER_TROUBLE: Record<string, string> = {
  OFFLINE: 'offline (switched off or unplugged?)', NOT_AVAILABLE: 'not available', PAPER_OUT: 'out of paper', PAPER_JAM: 'jammed', PAPER_PROBLEM: 'having a paper problem',
  DOOR_OPEN: 'open: close the cover', ERROR: 'reporting an error', PAUSED: 'paused in Windows', USER_INTERVENTION: 'asking for attention',
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))

export class QzPrinters {
  state: QzState = { state: 'off', version: '', error: '', untrusted: false }
  private printers = new Map<string, string>()
  private events = new Map<string, Status[]>()
  private heard = 0
  private installed: string[] = []
  private told = 0
  private slow = 0
  /** Why the server gave no certificate or signature. */
  private unsigned = ''
  private signatures = new Map<string, string>()
  private asking: ReturnType<typeof setTimeout> | undefined
  private connecting: Promise<boolean> | null = null
  /** Someone pressed Block. Asking again by itself would only annoy. */
  refused = false

  constructor(
    private qz: Qz,
    private d: { certificate: () => Promise<string>; sign: (request: string) => Promise<string>; secure: boolean; changed?: () => void; times?: Times },
  ) {
    qz.security.setCertificatePromise((ok, no) => {
      d.certificate().then((c) => (this.watch(), ok(c)), (e) => ((this.unsigned = e.message), no(e)))
    }, { rejectOnFailure: true })
    qz.security.setSignatureAlgorithm('SHA512')
    // The whole request is passed on instead of its hash, so the server can see what it signs.
    qz.api.setSha256Type((data) => data)
    qz.security.setSignaturePromise((request) => (ok, no) => {
      const x = JSON.parse(request)
      if (x.call !== 'print') {
        clearTimeout(this.asking) // a slow server is not a question on the screen
        return void d.sign(request).then((s) => (this.watch(), ok(s)), (e) => ((this.unsigned = e.message), no(e)))
      }
      // Tickets were signed by the server when it made them.
      const ready = this.signatures.get(x.params.options.jobName)
      if (ready) ok(ready)
      else no(new Error('This ticket is not signed'))
    })
    qz.websocket.setClosedCallbacks(() => this.set({ state: 'off', error: 'QZ Tray was closed.' }))
    qz.printers.setPrinterCallbacks((e) => this.event(e))
  }

  /** While connecting: QZ Tray has everything it needs, so if it stays silent it is showing its own question to someone. */
  private watch() {
    clearTimeout(this.asking)
    this.told = Date.now()
    if (this.connecting) this.asking = setTimeout(() => this.set({ state: 'asking', error: '' }), 2500)
  }
  /**
   * QZ Tray does not say that it asked a person, but answers from people are slow. A
   * trusted POS is asked about once at most, so two slow answers mean it is not trusted.
   */
  private async answer<T>(p: Promise<T>): Promise<T> {
    const x = await p
    if (Date.now() - this.told > 800 && ++this.slow === 2) this.set({ untrusted: true })
    return x
  }
  /** Each question to a QZ Tray that does not trust this POS opens a window, so then the last answer has to do. */
  private async find(fresh = false) {
    if (!this.connected || !this.state.untrusted || fresh) this.installed = await this.qz.printers.find()
    return this.installed
  }

  private times = (): Times => this.d.times ?? { answer: 20_000, quiet: 3000, finish: 12_000 }
  private set(s: Partial<QzState>) {
    this.state = { ...this.state, ...s }
    this.d.changed?.()
  }
  get connected() {
    return this.state.state === 'connected' && this.qz.websocket.isActive()
  }

  /** True once QZ Tray has really answered, not just when the connection opened. */
  connect(): Promise<boolean> {
    if (this.connected) return Promise.resolve(true)
    return (this.connecting ??= this.open().finally(() => (this.connecting = null)))
  }
  private async open(): Promise<boolean> {
    this.unsigned = ''
    this.slow = 0
    this.set({ state: 'connecting', untrusted: false })
    try {
      if (!this.qz.websocket.isActive()) {
        const tries = this.d.secure ? [true, false] : [false]
        for (const usingSecure of tries) {
          try {
            this.told = Infinity // looking for QZ Tray may take a while
            await this.answer(this.qz.websocket.connect({ usingSecure, host: ['localhost'], keepAlive: 30 }))
            break
          } catch (e) {
            if (usingSecure === tries.at(-1)) throw e
          }
        }
      }
      const version = await this.qz.api.getVersion()
      const [major, minor] = version.split('.').map(Number)
      if (major < 2 || (major === 2 && minor < 2)) {
        this.refused = true
        this.set({ state: 'off', version, error: `QZ Tray ${version} is too old. Install version 2.2 or newer.` })
        return false
      }
      await this.answer(this.find())
      this.printers.clear()
      await this.answer(this.qz.printers.startListening(null))
      await this.answer(this.qz.printers.getStatus())
      this.refused = false
      this.set({ state: 'connected', version, error: '' })
      return true
    } catch (e) {
      this.refused = /denied|block/i.test((e as Error)?.message ?? '')
      this.set({ state: 'off', error: this.unsigned ? `No signature from the server: ${this.unsigned}` : this.refused ? 'QZ Tray or the browser refused the connection.' : 'QZ Tray is not running on this computer, or the browser may not reach it.' })
      return false
    } finally {
      clearTimeout(this.asking)
    }
  }

  /**
   * When any page closes its connection (a reload, another tab), QZ Tray can stop
   * telling the others what becomes of their tickets. So ask again before printing.
   */
  private async listen() {
    if (Date.now() - this.heard < 1000 || this.state.untrusted) return
    this.heard = Date.now()
    await Promise.race([this.qz.printers.startListening(null).catch(() => {}), wait(3000)])
  }

  private event(e: Status) {
    this.heard = Date.now()
    if (e.eventType === 'PRINTER') {
      if (!(e.statusText in PRINTER_TROUBLE) && !['OK', 'PRINTING', 'BUSY', 'PROCESSING', 'WAITING', 'IO_ACTIVE', 'POWER_SAVE', 'WARMING_UP', 'INITIALIZING'].includes(e.statusText)) return
      const before = this.trouble(e.printerName)
      this.printers.set(e.printerName, e.statusText)
      if (before !== this.trouble(e.printerName)) this.d.changed?.()
    } else {
      const name = e.jobName?.trim()
      for (const [job, list] of this.events) if (name?.includes(job)) list.push(e)
    }
  }
  private trouble = (printer: string) => PRINTER_TROUBLE[this.printers.get(printer) ?? '']

  async print(job: AgentJob, accepted: () => void): Promise<Proof> {
    const { qz } = this
    const q = job.qz
    if (!q) throw new QzError('This ticket was not prepared for QZ Tray')
    if (!this.connected) throw new QzError('QZ Tray is not running on this computer')
    const name = typeof q.printer === 'string' ? q.printer : `${q.printer.host}:${q.printer.port}`
    if (typeof q.printer === 'string') {
      if (!(await this.find()).includes(q.printer)) throw new QzError(`"${q.printer}" is not installed on this computer`)
      if (this.trouble(q.printer)) throw new QzError(`${q.printer} is ${this.trouble(q.printer)}`)
    }
    const { answer, quiet, finish } = this.times()
    await this.listen()
    const events: Status[] = []
    this.events.set(q.jobName, events)
    this.signatures.set(q.jobName, q.signature)
    try {
      const config = qz.configs.create(q.printer, { jobName: q.jobName })
      const sent = qz.print(config, [{ type: 'raw', format: 'command', flavor: 'base64', data: job.data }], [undefined], [q.timestamp]).then(
        () => 'taken' as const,
        (e: Error) => e,
      )
      const answered = await Promise.race([sent, wait(answer)])
      if (answered === undefined) throw new QzError('QZ Tray did not answer. It may be asking for permission.', true)
      if (answered instanceof Error) throw new QzError(answered.message.replace(/^[\w.]+Exception: /, ''), /closed|lost/i.test(answered.message))
      accepted()
      if (typeof q.printer !== 'string') return 'sent' // straight to a LAN printer: it took every byte

      // Windows has it now. Wait to hear that it left for the printer.
      const start = Date.now()
      for (;;) {
        const said = events.map((e) => e.statusText)
        const problem = [...events].reverse().map((e) => JOB_TROUBLE[e.statusText]).find(Boolean) ?? (this.trouble(q.printer) && `${name} is ${this.trouble(q.printer)}`)
        if (said.some((s) => LEFT.includes(s))) return 'sent'
        if (said.some((s) => STOPPED.includes(s))) throw new QzError('Windows cancelled this ticket', true)
        // Gone from the queue without a word about how it went.
        if (said.includes('DELETED')) {
          if (problem) throw new QzError(problem, true)
          return 'submitted'
        }
        if (!this.connected) return 'submitted'
        const waited = Date.now() - start
        if (!events.length && !problem && waited > quiet) return 'submitted'
        if (waited > finish) {
          // Take it back, so it does not come out on its own when the printer returns.
          const jobId = events.find((e) => e.jobId)?.jobId
          if (jobId) await Promise.race([qz.printers.clearQueue({ printerName: q.printer, jobId }).catch(() => {}), wait(3000)])
          throw new QzError(problem ?? 'The printer did not finish (switched off or out of paper?)', true)
        }
        await wait(100)
      }
    } finally {
      this.events.delete(q.jobName)
      this.signatures.delete(q.jobName)
    }
  }

  async discover(fresh = false): Promise<Found> {
    if (!this.connected) throw new Error('QZ Tray is not running')
    return { system: (await this.find(fresh)).slice(0, 100), usb: [], network: [] }
  }

  /** Never "ready to print": Windows does not know that about most receipt printers. */
  async probe(p: PrinterTarget): Promise<string> {
    if (!this.connected) return 'QZ Tray not running'
    if (p.type === 'network') return 'Not checked'
    if (!(await this.find()).includes(p.systemName)) return 'Not installed'
    const t = this.trouble(p.systemName)
    return t ? t[0].toUpperCase() + t.slice(1, 40) : 'Installed'
  }
}

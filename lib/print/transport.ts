import { execFile, spawn } from 'node:child_process'
import fs from 'node:fs'
import net from 'node:net'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { dataDir } from '../data-dir'

export type PrinterConfig = {
  type: string // network | system | usb | file
  host: string
  port: number
  device: string
  systemName: string
  checkStatus: boolean
}

const run = promisify(execFile)
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))

/**
 * `uncertain` decides what happens next. false: nothing reached the printer, so
 * retrying is safe. true: some data was sent, so a retry could print twice.
 */
export class PrintError extends Error {
  constructor(
    message: string,
    public uncertain = false,
  ) {
    super(message)
  }
}

/** Resolves only when the ticket was handed to the printer; otherwise throws PrintError. */
export async function sendToPrinter(p: PrinterConfig, data: Buffer, meta: { name: string; text: string }): Promise<Proof> {
  return (await send(p, data, meta)) === true ? 'checked' : 'sent'
}
/** sent: the printer or its queue took the data. checked: it also answered that it had printed it. Neither proves paper is in someone's hand. */
export type Proof = 'sent' | 'checked'

function send(p: PrinterConfig, data: Buffer, meta: { name: string; text: string }): Promise<unknown> {
  switch (p.type) {
    case 'network':
      return sendNetwork(p, data)
    case 'usb':
      return sendDevice(p.device, data)
    case 'system':
      return process.platform === 'win32'
        ? sendWindows(p.systemName, data, meta.name)
        : sendCups(p.systemName, data, meta.name)
    case 'file':
      return saveToFile(data, meta)
    default:
      return Promise.reject(new PrintError('This printer has no connection set up'))
  }
}

/** Two entries for one physical printer must take turns. */
export function targetKey(p: PrinterConfig): string {
  return p.type === 'network' ? `${p.host}:${p.port}` : p.type === 'usb' ? p.device : `${p.type}:${p.systemName}`
}

// --- LAN / Wi-Fi, raw TCP (port 9100) --------------------------------------

const DLE_EOT_OFFLINE = Buffer.from([0x10, 0x04, 0x02])
const DLE_EOT_PAPER = Buffer.from([0x10, 0x04, 0x04])
/** Answered only after everything before it has been printed. */
const GS_R_PAPER = Buffer.from([0x1d, 0x72, 0x01])

function problemIn(offline: number | null, paper: number | null): string | null {
  if (offline !== null) {
    if (offline & 0x04) return 'The printer cover is open'
    if (offline & 0x20) return 'The printer is out of paper'
    if (offline & 0x40) return 'The printer reports an error (check cutter and paper)'
  }
  if (paper !== null && paper & 0x60) return 'The printer is out of paper'
  return null
}

const CONNECT_ERRORS: Record<string, string> = {
  ECONNREFUSED: 'The printer refused the connection (busy, or wrong port)',
  EHOSTUNREACH: 'The printer is not reachable on the network (switched off or disconnected?)',
  ENETUNREACH: 'This computer is not connected to the printer network',
  ENOTFOUND: 'The printer address was not found',
  EHOSTDOWN: 'The printer is switched off or disconnected',
}

export async function sendNetwork(p: PrinterConfig, data: Buffer): Promise<boolean> {
  const socket = new net.Socket()
  socket.setNoDelay(true)
  let broken: Error | null = null
  let onByte: ((b: number) => void) | null = null
  socket.on('error', (e) => (broken = e))
  socket.on('close', () => (broken ??= new Error('connection closed')))
  socket.on('data', (d: Buffer) => onByte?.(d[d.length - 1]))

  /** Send a status request; null when the printer stays silent (many cheap ones do). */
  const ask = (cmd: Buffer, ms: number) =>
    new Promise<number | null>((resolve) => {
      if (broken) return resolve(null)
      const done = (b: number | null) => {
        clearTimeout(t)
        socket.off('close', gone)
        onByte = null
        resolve(b)
      }
      const gone = () => done(null)
      const t = setTimeout(gone, ms)
      onByte = done
      socket.once('close', gone)
      socket.write(cmd)
    })
  // Real-time status bytes have a fixed bit pattern; ignore anything else.
  const status = async (cmd: Buffer, ms: number) => {
    const b = await ask(cmd, ms)
    return b !== null && (b & 0x93) === 0x12 ? b : null
  }

  const close = (ms: number) =>
    new Promise<void>((resolve) => {
      if (socket.destroyed) return resolve()
      const t = setTimeout(resolve, ms)
      socket.once('close', () => (clearTimeout(t), resolve()))
      socket.end()
    })

  try {
    await new Promise<void>((resolve, reject) => {
      const t = setTimeout(
        () => reject(new PrintError('The printer did not answer (switched off or wrong IP address?)')),
        4000,
      )
      socket.once('error', (e: NodeJS.ErrnoException) => {
        clearTimeout(t)
        reject(new PrintError(CONNECT_ERRORS[e.code ?? ''] ?? `Cannot connect to the printer: ${e.message}`))
      })
      socket.connect(p.port, p.host, () => {
        clearTimeout(t)
        resolve()
      })
    })

    let talks = false
    if (p.checkStatus) {
      const offline = await status(DLE_EOT_OFFLINE, 400)
      talks = offline !== null
      const problem = problemIn(offline, talks ? await status(DLE_EOT_PAPER, 400) : null)
      if (problem) throw new PrintError(problem)
    }
    if (broken) throw new PrintError('The printer closed the connection')

    // From here on, the printer may have received something.
    await new Promise<void>((resolve, reject) => {
      const t = setTimeout(() => reject(new PrintError('The printer stopped accepting data', true)), 15000)
      const fail = () => {
        clearTimeout(t)
        reject(new PrintError('The connection to the printer was lost while printing', true))
      }
      socket.once('close', fail)
      socket.write(data, (e) => {
        clearTimeout(t)
        socket.off('close', fail)
        if (e) fail()
        else resolve()
      })
    })

    if (talks) {
      // Wait until the ticket is really on paper, then look for a mid-ticket problem.
      const answered = (await ask(GS_R_PAPER, 3000)) !== null
      const problem = problemIn(await status(DLE_EOT_OFFLINE, 800), null)
      if (problem) throw new PrintError(`${problem}. The ticket may be incomplete`, true)
      if (broken) throw new PrintError('The connection to the printer was lost while printing', true)
      await close(1500)
      return answered
    } else {
      // The printer cannot report back. A clean close is the best sign available.
      const before = broken
      await close(1500)
      if (before || (broken as NodeJS.ErrnoException | null)?.code)
        throw new PrintError('The connection to the printer was lost while printing', true)
      return false
    }
  } finally {
    socket.destroy()
  }
}

// --- USB printer device on Linux -------------------------------------------

export async function sendDevice(device: string, data: Buffer): Promise<void> {
  try {
    await fs.promises.access(device, fs.constants.W_OK)
  } catch (e) {
    throw new PrintError(
      (e as NodeJS.ErrnoException).code === 'EACCES'
        ? `No permission to use ${device}. Add this user to the "lp" group`
        : `USB printer ${device} is not connected or is switched off`,
    )
  }
  // A printer that is out of paper blocks the write forever, and Node cannot
  // abandon a blocked write. A child process can be killed.
  await new Promise<void>((resolve, reject) => {
    const dd = spawn('dd', [`of=${device}`, 'conv=nocreat,notrunc', 'status=none'], { stdio: ['pipe', 'ignore', 'pipe'] })
    let err = ''
    const t = setTimeout(() => {
      dd.kill('SIGKILL')
      reject(new PrintError('The printer stopped accepting data (out of paper or cover open?)', true))
    }, 12000)
    dd.stderr.on('data', (d) => (err += d))
    dd.stdin.on('error', () => {})
    dd.on('error', (e) => (clearTimeout(t), reject(new PrintError(`Cannot start printing: ${e.message}`))))
    dd.on('close', (code) => {
      clearTimeout(t)
      if (code === 0) return resolve()
      const notOpened = /failed to open/.test(err)
      reject(
        new PrintError(notOpened ? `USB printer ${device} is busy or switched off` : 'The USB printer was disconnected while printing', !notOpened),
      )
    })
    dd.stdin.end(data)
  })
}

// --- Printer installed in the operating system -----------------------------

/** macOS and Linux (CUPS). Raw mode: the driver does not touch the data. */
async function sendCups(name: string, data: Buffer, title: string): Promise<void> {
  try {
    const { stdout } = await run('lpstat', ['-p', name], { timeout: 5000, env: { ...process.env, LC_ALL: 'C' } })
    if (/disabled/.test(stdout)) throw new PrintError(`Printer "${name}" is paused in the system printer settings`)
  } catch (e) {
    if (e instanceof PrintError) throw e
    throw new PrintError(`Printer "${name}" is not installed on this computer`)
  }
  const id = await new Promise<string>((resolve, reject) => {
    const lp = execFile('lp', ['-d', name, '-t', title, '-o', 'raw'], { timeout: 8000, env: { ...process.env, LC_ALL: 'C' } }, (e, out) =>
      e ? reject(new PrintError(`The system could not print: ${e.message.split('\n')[0]}`, !!e.killed)) : resolve(/request id is (\S+)/.exec(out)?.[1] ?? ''),
    )
    lp.stdin?.on('error', () => {})
    lp.stdin?.end(data)
  })
  // Accepted by the queue is not printed: wait for the job to leave it.
  for (let i = 0; id && i < 24; i++) {
    await wait(500)
    const { stdout } = await run('lpstat', ['-W', 'not-completed', '-o', name], { timeout: 5000 }).catch(() => ({ stdout: id }))
    if (!stdout.split(/\s+/).includes(id)) return
  }
  // Take it back so it does not come out later on its own.
  if (id) await run('cancel', [id], { timeout: 5000 }).catch(() => {})
  if (id) throw new PrintError('The printer did not finish (offline or out of paper?)', true)
}

const PS_SCRIPT = path.join(path.dirname(fileURLToPath(import.meta.url)), 'windows-raw-print.ps1')

/** Windows: raw data through the spooler, so any installed USB or network printer works. */
async function sendWindows(name: string, data: Buffer, title: string): Promise<void> {
  const dir = path.join(dataDir(), 'spool')
  await fs.promises.mkdir(dir, { recursive: true })
  const file = path.join(dir, `${title}.bin`)
  await fs.promises.writeFile(file, data)
  try {
    await run(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', PS_SCRIPT, '-Printer', name, '-File', file, '-Title', title],
      { timeout: 30000, windowsHide: true },
    )
  } catch (e) {
    const err = e as { code?: number | string; stderr?: string; killed?: boolean; message: string }
    // The script exits with 2 when nothing was sent, 3 when the outcome is unknown.
    const message = err.stderr?.trim().split(/\r?\n/)[0] || err.message.split('\n')[0]
    throw new PrintError(message, !(err.code === 2 || err.code === 'ENOENT'))
  } finally {
    await fs.promises.rm(file, { force: true })
  }
}

/** For trying the system without a printer. */
async function saveToFile(data: Buffer, meta: { name: string; text: string }) {
  const dir = path.join(dataDir(), 'print-output')
  await fs.promises.mkdir(dir, { recursive: true })
  await fs.promises.writeFile(path.join(dir, `${meta.name}.bin`), data)
  await fs.promises.writeFile(path.join(dir, `${meta.name}.txt`), meta.text + '\n')
}

// --- Finding printers (Settings screen) ------------------------------------

export async function listPrinters(): Promise<{ system: string[]; usb: string[]; platform: string }> {
  const lines = (s: string) => s.split(/\r?\n/).map((x) => x.trim()).filter(Boolean)
  if (process.platform === 'win32') {
    const { stdout } = await run(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', 'Get-Printer | ForEach-Object { $_.Name }'],
      { timeout: 15000, windowsHide: true },
    ).catch(() => ({ stdout: '' }))
    return { system: lines(stdout), usb: [], platform: 'win32' }
  }
  const { stdout } = await run('lpstat', ['-e'], { timeout: 5000 }).catch(() => ({ stdout: '' }))
  const dev = async (dir: string) =>
    (await fs.promises.readdir(dir).catch(() => [] as string[])).filter((f) => /^lp\d+$/.test(f)).map((f) => `${dir}/${f}`)
  return { system: lines(stdout), usb: [...(await dev('/dev/usb')), ...(await dev('/dev'))], platform: process.platform }
}

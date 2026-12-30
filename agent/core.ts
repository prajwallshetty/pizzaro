import fs from 'node:fs'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { AGENT_VERSION, type Found, type PrinterTarget, type SyncRequest, type SyncResponse } from '../lib/agent-protocol'
import { PrintQueue, type Journal } from '../lib/print/queue'
import { listPrinters, sendToPrinter } from '../lib/print/transport'

export type Deps = {
  dir: string
  post: (body: SyncRequest) => Promise<SyncResponse>
  send?: typeof sendToPrinter
  discover?: () => Promise<Found>
  probe?: (p: PrinterTarget) => Promise<string>
  log?: (message: string, problem?: boolean) => void
}

/** The print queue (lib/print/queue.ts) with its memory in a file and this computer's printers. */
export class Agent extends PrintQueue {
  constructor(d: Deps) {
    fs.mkdirSync(d.dir, { recursive: true })
    const file = path.join(d.dir, 'queue.json')
    super({
      version: AGENT_VERSION, platform: os.platform(), post: d.post, log: d.log,
      store: {
        load(): Journal | null {
          try {
            return JSON.parse(fs.readFileSync(file, 'utf8'))
          } catch {
            // A damaged file is kept for looking at, not silently thrown away.
            if (fs.existsSync(file)) fs.renameSync(file, `${file}.damaged-${Date.now()}`)
            return null
          }
        },
        save(journal) {
          fs.writeFileSync(`${file}.tmp`, JSON.stringify(journal))
          fs.renameSync(`${file}.tmp`, file)
        },
      },
      send: (j) => (d.send ?? sendToPrinter)(j.printer, Buffer.from(j.data, 'base64'), { name: `${String(j.id).padStart(6, '0')}-${j.kind}`, text: j.text }),
      discover: d.discover ?? discover,
      probe: d.probe ?? probePrinter,
    })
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

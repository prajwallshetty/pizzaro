'use client'
import { useRouter } from 'next/navigation'
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import type { SyncResponse } from '@/lib/agent-protocol'
import { ApiError, call } from '@/lib/client'
import { PrintQueue } from '@/lib/print/queue'
import { QzPrinters, type QzState } from '@/lib/print/qz'

/*
 * Prints with QZ Tray while the POS is open on the computer with the printer. One tab
 * does it; if that one is closed, another open tab takes over.
 */

type Station = { id: number; name: string }
type View = QzState & { station: Station | null; here: boolean; reconnect: () => void }
const none: QzState = { state: 'off', version: '', error: '', untrusted: false }
const Ctx = createContext<View>({ ...none, station: null, here: false, reconnect: () => {} })
export const useQz = () => useContext(Ctx)

const QZ_JS = '2.3.0'
const EVERY = 2000
const SAVED = 'pos-saved'
/** Something was saved, so there may be a ticket: look now instead of in two seconds. */
export const printSoon = () => window.dispatchEvent(new Event(SAVED))

export function QzStation({ station, children }: { station: Station | null; children: ReactNode }) {
  const [view, setView] = useState<QzState & { here: boolean }>({ ...none, here: false })
  const again = useRef<() => void>(() => {})
  const router = useRouter()
  const id = station?.id
  useEffect(() => {
    if (!id) return setView({ ...none, here: false })
    if (!navigator.locks) return setView({ ...none, here: false, error: 'Open the POS with its https address. Browsers do not allow this on http.' })
    const stop = new AbortController()
    const tabs = new BroadcastChannel('pos-printing')
    // What the printing tab says, for the other tabs.
    tabs.onmessage = (e) => (e.data === 'reconnect' ? again.current() : setView({ ...e.data, here: false }))
    again.current = () => tabs.postMessage('reconnect')
    navigator.locks
      .request('pos-printing', { signal: stop.signal }, () => run(id, stop.signal, (s) => (setView({ ...s, here: true }), tabs.postMessage(s)), (f) => (again.current = f), () => router.refresh()))
      .catch((e) => e?.name !== 'AbortError' && setView({ ...none, here: true, error: String(e?.message ?? e) }))
    return () => (stop.abort(), tabs.close())
  }, [id, router])
  const reconnect = useCallback(() => again.current(), [])
  return <Ctx value={{ ...view, station, reconnect }}>{children}</Ctx>
}

async function run(id: number, signal: AbortSignal, show: (s: QzState) => void, onReconnect: (f: () => void) => void, gone: () => void) {
  const { default: qz } = await import('qz-tray')
  let queue: PrintQueue | null = null
  let nudge = () => {}
  const printers = new QzPrinters(qz, {
    secure: location.protocol === 'https:',
    certificate: async () => (await call('qz.certificate', {})).certificate,
    sign: async (request) => (await call('qz.sign', { request })).signature,
    changed: () => (show(printers.state), void queue?.probe().then(() => nudge())),
  })
  const place = `pos_print_queue_${id}`
  queue = new PrintQueue({
    version: QZ_JS, platform: 'qz',
    store: {
      load() {
        try {
          return JSON.parse(localStorage.getItem(place) ?? 'null')
        } catch {
          return null
        }
      },
      save: (j) => localStorage.setItem(place, JSON.stringify(j)),
    },
    post: (body) => call('qz.sync', body) as Promise<SyncResponse>,
    send: (job, accepted) => printers.print(job, accepted),
    discover: (asked) => printers.discover(asked),
    probe: (p) => printers.probe(p),
    ready: () => printers.connected,
    log: (m, problem) => problem && console.warn('[print]', m),
  })

  // A worker's clock keeps going when the tab is in the background; the page's own slows down to once a minute.
  const url = URL.createObjectURL(new Blob([`setInterval(() => postMessage(0), ${EVERY})`]))
  const clock = new Worker(url)
  let busy = false
  let more = false
  let tryAt = 0
  let wasConnected = false
  const beat = async () => {
    if (signal.aborted) return
    if (busy) return void (more = true)
    busy = true
    try {
      if (!printers.connected) {
        wasConnected = false
        // Not awaited: QZ Tray may be waiting for someone to press Allow.
        if (Date.now() > tryAt && !printers.refused) (tryAt = Date.now() + 10_000, void printers.connect().then((ok) => ok && nudge()))
      } else if (!wasConnected) {
        wasConnected = true
        await queue.discover(false)
      }
      if (await queue.tick()) void queue.idle().then(() => nudge()) // report at once
    } catch (e) {
      if (e instanceof ApiError && e.code === 'NO_STATION') gone()
    } finally {
      busy = false
      if (more) (more = false, void beat())
    }
  }
  nudge = () => void beat()
  onReconnect(() => ((tryAt = 0), (printers.refused = false), nudge()))
  clock.onmessage = nudge
  window.addEventListener(SAVED, nudge)
  show(printers.state)
  nudge()
  await new Promise<void>((r) => signal.addEventListener('abort', () => r()))
  clock.terminate()
  URL.revokeObjectURL(url)
  window.removeEventListener(SAVED, nudge)
  // Finish the ticket being printed before another tab takes over.
  await queue.idle()
}

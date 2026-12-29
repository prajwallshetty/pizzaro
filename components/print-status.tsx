'use client'
import { AlertTriangle, Loader2, Printer } from 'lucide-react'
import Link from 'next/link'
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import { toast } from 'sonner'
import { api } from '@/lib/client'
import { PRINT_KIND_LABEL, type PrintJob, type PrintStatusReport } from '@/lib/types'
import { cn } from '@/lib/utils'
import { Button } from './ui/button'

type Ctx = { report: PrintStatusReport | null; online: boolean; follow: (orderId: number) => void; refresh: () => void }
const StatusContext = createContext<Ctx>({ report: null, online: true, follow: () => {}, refresh: () => {} })
export const usePrintStatus = () => useContext(StatusContext)

const settled = (j: PrintJob) => !['queued', 'printing'].includes(j.status)

/** Two short tones, so a failed ticket is noticed by someone not looking at the screen. */
function alertSound() {
  try {
    const ctx = new AudioContext()
    for (const at of [0, 0.25]) {
      const o = ctx.createOscillator()
      const g = ctx.createGain()
      o.frequency.value = 880
      g.gain.value = 0.15
      o.connect(g).connect(ctx.destination)
      o.start(ctx.currentTime + at)
      o.stop(ctx.currentTime + at + 0.15)
    }
    setTimeout(() => ctx.close(), 1000)
  } catch {}
}

export function PrintStatusProvider({ children }: { children: ReactNode }) {
  const [report, setReport] = useState<PrintStatusReport | null>(null)
  const [online, setOnline] = useState(true)
  const following = useRef<number | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const alerted = useRef(new Set<number>())
  const round = useRef(0)

  const refresh = useCallback(async () => {
    clearTimeout(timer.current)
    const mine = ++round.current
    let next = 4000
    try {
      const r = await api<PrintStatusReport>('GET', `/api/print/status?order=${following.current ?? ''}`)
      if (mine !== round.current) return
      setReport(r)
      setOnline(true)
      if (r.jobs.some((j) => !settled(j) && j.status !== 'cancelled') || r.attention.some((j) => !settled(j))) next = 700
      const bad = r.attention.filter(settled)
      if (bad.some((j) => !alerted.current.has(j.id))) alertSound()
      alerted.current = new Set(bad.map((j) => j.id))
    } catch {
      if (mine !== round.current) return
      setOnline(false)
      next = 2000
    }
    timer.current = setTimeout(refresh, next)
  }, [])

  useEffect(() => {
    refresh()
    return () => {
      round.current++
      clearTimeout(timer.current)
    }
  }, [refresh])

  const follow = useCallback(
    (id: number) => {
      following.current = id
      refresh()
    },
    [refresh],
  )
  return <StatusContext.Provider value={{ report, online, follow, refresh }}>{children}</StatusContext.Provider>
}

/** Problems that need someone. Shown on every page until dealt with. */
export function PrintAlerts() {
  const { report, online, refresh } = usePrintStatus()
  const act = async (id: number, action: 'retry' | 'printed' | 'dismiss') => {
    try {
      await api('POST', `/api/print/jobs/${id}`, { action })
    } catch (e) {
      toast.error((e as Error).message)
    }
    refresh()
  }
  if (!online)
    return <Bar tone="danger">The billing server is not answering. Do not take payment until this message goes away.</Bar>
  if (!report) return null
  return (
    <div role="alert">
      {!report.serviceUp && (
        <Bar tone="danger">The print service is not running, so nothing will print. Restart the billing program on the shop computer.</Bar>
      )}
      {!report.kitchenConfigured && (
        <Bar tone="warning">
          No kitchen printer is set up, so KOTs will not print.
          <Link href="/settings?tab=printers" className="font-semibold underline">Set it up</Link>
        </Bar>
      )}
      {report.attention.slice(0, 3).map((j) => (
        <Bar key={j.id} tone={settled(j) ? 'danger' : 'warning'} spin={!settled(j)}>
          <span className="min-w-0 flex-1">
            <b>
              {PRINT_KIND_LABEL[j.kind]}
              {j.orderNo && ` for order ${j.orderNo}`}{' '}
              {j.status === 'failed' ? 'did not print.' : j.status === 'uncertain' ? 'may not have printed.' : 'is delayed, trying again.'}
            </b>{' '}
            {j.error}
            {j.status === 'uncertain' && '. Check the printer before printing again.'}
          </span>
          {settled(j) && (
            <span className="flex gap-2">
              <Button size="sm" variant="danger" onClick={() => act(j.id, 'retry')}>Print again</Button>
              {j.status === 'uncertain' ? (
                <Button size="sm" variant="outline" onClick={() => act(j.id, 'printed')}>It printed</Button>
              ) : (
                <Button size="sm" variant="outline" onClick={() => act(j.id, 'dismiss')}>Dismiss</Button>
              )}
            </span>
          )}
        </Bar>
      ))}
      {report.attention.length > 3 && <Bar tone="danger">{report.attention.length - 3} more tickets need attention.</Bar>}
    </div>
  )
}

function Bar({ tone, spin, children }: { tone: 'danger' | 'warning'; spin?: boolean; children: ReactNode }) {
  const Icon = spin ? Loader2 : AlertTriangle
  return (
    <div
      className={cn(
        'flex flex-wrap items-center gap-x-3 gap-y-2 border-b px-4 py-2 text-sm',
        tone === 'danger' ? 'bg-danger-soft text-danger' : 'bg-warning-soft text-warning',
      )}
    >
      <Icon className={cn('size-4 shrink-0', spin && 'animate-spin')} />
      {children}
    </div>
  )
}

export function PrinterDot() {
  const { report, online } = usePrintStatus()
  const ok = online && report?.serviceUp && report.kitchenConfigured && !report.attention.length
  if (!report) return null
  return (
    <span className={cn('flex items-center gap-1.5 text-sm', ok ? 'text-muted-foreground' : 'font-medium text-danger')}>
      <Printer className="size-4" />
      <span className="hidden md:inline">{ok ? 'Printing ready' : 'Check printing'}</span>
    </span>
  )
}

const STATUS: Record<PrintJob['status'], [string, string]> = {
  queued: ['Waiting', 'bg-muted text-muted-foreground'],
  printing: ['Printing', 'bg-muted text-foreground'],
  printed: ['Printed', 'bg-primary-soft text-primary'],
  failed: ['Failed', 'bg-danger-soft text-danger'],
  uncertain: ['Unknown', 'bg-danger-soft text-danger'],
  cancelled: ['Not needed', 'bg-muted text-muted-foreground'],
}
export const JobBadge = ({ status }: { status: PrintJob['status'] }) => (
  <span className={cn('rounded-md px-2 py-0.5 text-xs font-medium whitespace-nowrap', STATUS[status][1])}>{STATUS[status][0]}</span>
)

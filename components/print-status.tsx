'use client'
import { AlertTriangle, Check, Printer } from 'lucide-react'
import Link from 'next/link'
import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import { call } from '@/lib/client'
import { can } from '@/lib/perms'
import type { PrintReport } from '@/lib/server/jobs'
import { PRINT_LABEL, type JobDTO } from '@/lib/types'
import { useAction, useSubmit } from './hooks'
import { useQz } from './qz'
import { useUser } from './user'
import { Badge, type Tone } from './ui/card'
import { Button } from './ui/button'

const Ctx = createContext<{ report: PrintReport | null; reload: () => void }>({ report: null, reload: () => {} })
export const usePrintStatus = () => useContext(Ctx)

export function PrintStatusProvider({ children }: { children: ReactNode }) {
  const { data, reload } = useAction('print.status', { orderId: null }, 2500)
  return <Ctx value={{ report: data, reload }}>{children}</Ctx>
}

const STATUS: Record<JobDTO['status'], [string, Tone]> = {
  queued: ['Waiting', 'neutral'], printing: ['Printing', 'blue'], printed: ['Printed', 'good'], failed: ['Failed', 'bad'], uncertain: ['Check printer', 'warn'], cancelled: ['Not needed', 'neutral'],
}
export const JobBadge = ({ job }: { job: JobDTO }) => {
  // "Submitted": Windows took it, and nothing more is known. "Printed" only when the printer said so, or a person saw it.
  const [label, tone]: [string, Tone] = job.status === 'printed' && job.proof === 'submitted' ? ['Submitted', 'neutral'] : job.status === 'printed' && job.proof === 'sent' ? ['Sent to printer', 'good'] : STATUS[job.status]
  return <Badge tone={job.status === 'queued' && job.error ? 'warn' : tone}>{job.status === 'printed' && <Check />}{job.status === 'queued' && job.error ? 'Retrying' : label}</Badge>
}

/** Printing problems, visible on every screen until someone deals with them. */
export function PrintAlerts() {
  const user = useUser()
  const { report, reload } = usePrintStatus()
  const { busy, submit } = useSubmit()
  const jobs = report?.attention ?? []
  const urgent = jobs.filter((j) => j.status === 'failed' || j.status === 'uncertain')
  const heard = useRef(new Set<number>())
  const [all, setAll] = useState(false)
  useEffect(() => {
    const fresh = urgent.filter((j) => !heard.current.has(j.id))
    fresh.forEach((j) => heard.current.add(j.id))
    if (fresh.length) beep()
  }, [urgent])

  const act = (work: () => Promise<unknown>, done?: string) => submit(work, done).then(reload)
  const qz = useQz()
  if (!report) return null
  if (qz.station && qz.state !== 'connected' && !report.serviceUp)
    return (
      <Bar tone={qz.state === 'connecting' ? 'neutral' : 'bad'}>
        <p className="flex-1">{qz.state === 'connecting' ? 'Connecting to QZ Tray…' : qz.state === 'asking' ? <><b>QZ Tray is asking for permission.</b> Press Allow in its window on this computer.</> : <><b>QZ Tray is not connected, so nothing prints.</b> Bills are saved. {qz.error} Start QZ Tray from the Windows Start menu.</>}</p>
        {qz.state === 'off' && <Button size="sm" onClick={qz.reconnect}>Try again</Button>}
      </Bar>
    )
  if (!report.serviceUp)
    return (
      <Bar tone="bad">
        <p className="flex-1"><b>No computer is connected to print.</b> Bills are saved. To print now, use <b>Print bill (browser)</b> or <b>Print KOT (browser)</b>. For automatic printing, keep the POS open on the computer with the printer, or set one up under <Link href="/printers" className="font-bold underline">Printers</Link>.</p>
      </Bar>
    )
  return (
    <>
      {!report.kitchenReady && can(user, 'pos') && (
        <Bar tone="warn">
          <p className="flex-1"><b>No kitchen printer yet.</b> KOTs cannot print until {can(user, 'settings') ? <a className="underline" href="/printers">one is chosen under Printers</a> : 'an admin adds one under Printers'}.</p>
        </Bar>
      )}
      {report.kitchenReady && (all ? jobs : jobs.slice(0, 2)).map((j) => (
        <Bar key={j.id} tone={j.status === 'uncertain' || (j.status === 'queued' && !!j.error) ? 'warn' : j.status === 'failed' ? 'bad' : 'neutral'}>
          <p className="min-w-0 flex-1">
            <b>{j.orderNo ? `Order ${j.orderNo}: ` : ''}{PRINT_LABEL[j.kind]} {j.status === 'uncertain' ? 'may not have printed' : j.status === 'failed' ? 'did not print' : 'is waiting for the printer'}{j.printer && ` (${j.printer})`}.</b>{' '}
            {j.error}{j.status === 'uncertain' && '. Check the printer before printing again.'}
          </p>
          {(j.status === 'failed' || j.status === 'uncertain') && can(user, 'kitchen') && (
            <span className="flex flex-wrap gap-2">
              {j.status === 'uncertain' && <Button size="sm" variant="outline" disabled={busy} onClick={() => act(() => call('print.ack', { id: j.id, didPrint: true }))}>It printed</Button>}
              <Button size="sm" disabled={busy} onClick={() => act(() => call('print.retry', { id: j.id }), 'Sent to the printer again')}><Printer /> Print again</Button>
              {j.status === 'failed' && <Button size="sm" variant="outline" disabled={busy} onClick={() => act(() => call('print.ack', { id: j.id, didPrint: false }))}>Dismiss</Button>}
            </span>
          )}
        </Bar>
      ))}
      {report.kitchenReady && jobs.length > 2 && <button className="mb-2 text-sm font-semibold underline" onClick={() => setAll(!all)}>{all ? 'Show fewer' : `${jobs.length - 2} more printing problems`}</button>}
    </>
  )
}

function Bar({ tone, children }: { tone: 'bad' | 'warn' | 'neutral'; children: ReactNode }) {
  const look = { bad: 'bg-danger-soft text-danger', warn: 'bg-warning-soft text-warning', neutral: 'bg-background text-foreground' }[tone]
  return (
    <div role={tone === 'neutral' ? 'status' : 'alert'} className={`mb-2 flex flex-wrap items-center gap-3 rounded-2xl px-4 py-2.5 text-sm ${look}`}>
      <AlertTriangle className="size-5 shrink-0" />
      {children}
    </div>
  )
}

function beep() {
  try {
    const ctx = new AudioContext()
    for (const at of [0, 0.25]) {
      const o = ctx.createOscillator()
      const g = ctx.createGain()
      o.connect(g).connect(ctx.destination)
      o.frequency.value = 880
      g.gain.setValueAtTime(0.2, ctx.currentTime + at)
      o.start(ctx.currentTime + at)
      o.stop(ctx.currentTime + at + 0.15)
    }
    setTimeout(() => void ctx.close(), 1000)
  } catch {
    // Sound is blocked until the first tap; the banner is still there.
  }
}

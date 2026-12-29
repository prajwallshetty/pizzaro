'use client'
import { Printer } from 'lucide-react'
import { useRouter } from 'next/navigation'
import { useState } from 'react'
import { toast } from 'sonner'
import { api } from '@/lib/client'
import { rupees, toPaise } from '@/lib/pricing'
import { usePrintStatus } from './print-status'
import { Button } from './ui/button'
import { Field, Input } from './ui/form'

export function DatePick({ date, max }: { date: string; max: string }) {
  const router = useRouter()
  return <Input type="date" aria-label="Report date" className="w-auto" max={max} value={date} onChange={(e) => e.target.value && router.push(`/report?date=${e.target.value}`)} />
}

export function CloseDay({ date, expectedCash }: { date: string; expectedCash: number }) {
  const router = useRouter()
  const { refresh } = usePrintStatus()
  const [cash, setCash] = useState('')
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const counted = cash.trim() ? toPaise(cash) : null
  const bad = cash.trim() !== '' && counted === null
  const run = async (task: () => Promise<unknown>, done: string) => {
    setBusy(true)
    try {
      await task()
      toast.success(done)
      router.refresh()
      refresh()
    } catch (e) {
      toast.error((e as Error).message)
    }
    setBusy(false)
  }
  return (
    <div className="flex flex-wrap items-start gap-3 py-4">
      <Field
        label="Cash counted in drawer" className="w-full sm:w-52"
        hint={bad ? 'Enter an amount like 4500' : counted === null ? `Cash sales are ${rupees(expectedCash)}` : counted === expectedCash ? 'Matches cash sales' : `${rupees(Math.abs(counted - expectedCash))} ${counted > expectedCash ? 'more' : 'less'} than cash sales`}
      >
        <Input inputMode="decimal" value={cash} aria-invalid={bad} onChange={(e) => setCash(e.target.value)} />
      </Field>
      <Field label="Note" className="min-w-40 flex-1"><Input value={note} maxLength={200} onChange={(e) => setNote(e.target.value)} /></Field>
      <div className="flex gap-2 sm:pt-[26px]">
        <Button disabled={busy || bad} onClick={() => run(() => api('POST', '/api/report', { date, countedCash: counted, note }), 'Day closed')}>Close day</Button>
        <Button variant="outline" disabled={busy} onClick={() => run(() => api('POST', '/api/report/print', { date }), 'Report sent to the customer printer')}><Printer />Print report</Button>
      </div>
    </div>
  )
}

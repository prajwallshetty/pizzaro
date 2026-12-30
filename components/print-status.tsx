'use client'
import { Check } from 'lucide-react'
import { createContext, useContext, type ReactNode } from 'react'
import type { PrintReport } from '@/lib/server/jobs'
import type { JobDTO } from '@/lib/types'
import { useAction } from './hooks'
import { Badge, type Tone } from './ui/card'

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

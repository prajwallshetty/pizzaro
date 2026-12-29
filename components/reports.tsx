'use client'
import { Download, FileText } from 'lucide-react'
import { useEffect, useState } from 'react'
import { money } from '@/lib/pricing'
import type { Column, ReportDef, Row } from '@/lib/server/reports'
import { addDays } from '@/lib/time'
import { cn } from '@/lib/utils'
import { useAction } from './hooks'
import { buttonVariants } from './ui/button'
import { Card, Empty, Loading, PageHead, td, th } from './ui/card'
import { Input, Select } from './ui/form'

const show = (v: Row[string] | undefined, c: Column) =>
  typeof v !== 'number' ? (v ?? '') : c.type === 'money' ? money(v) : c.type === 'percent' ? `${v.toFixed(1)}%` : v.toLocaleString('en-IN', { maximumFractionDigits: 3 })

export function Reports({ today, defs }: { today: string; defs: Omit<ReportDef, 'run'>[] }) {
  const [id, setId] = useState(defs[0].id)
  // Links such as /reports#trial open that report.
  useEffect(() => {
    const open = () => defs.some((d) => d.id === location.hash.slice(1)) && setId(location.hash.slice(1))
    open()
    window.addEventListener('hashchange', open)
    return () => window.removeEventListener('hashchange', open)
  }, [defs])
  const [range, setRange] = useState({ from: today, to: today })
  const { data, error } = useAction('reports.run', { id, ...range })
  const month = `${today.slice(0, 7)}-01`
  const lastEnd = addDays(month, -1)
  const weekday = (new Date(`${today}T00:00:00Z`).getUTCDay() + 6) % 7
  const quick = [['Today', today, today], ['Yesterday', addDays(today, -1), addDays(today, -1)], ['This week', addDays(today, -weekday), today], ['This month', month, today], ['Last month', `${lastEnd.slice(0, 7)}-01`, lastEnd]] as const
  const groups = [...new Set(defs.map((d) => d.group))]
  const current = data?.id === id ? data : null
  return (
    <>
      <PageHead title="Reports">
        <a className={buttonVariants({ variant: 'outline' })} href={`/api/report/${id}?from=${range.from}&to=${range.to}`}><Download /> Excel</a>
        <a className={buttonVariants({ variant: 'outline' })} href={`/api/report/${id}?from=${range.from}&to=${range.to}&format=pdf`}><FileText /> PDF</a>
      </PageHead>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        {quick.map(([label, from, to]) => <button key={label} aria-pressed={range.from === from && range.to === to} onClick={() => setRange({ from, to })} className="h-11 rounded-full bg-background px-4 text-sm font-bold hover:bg-border/60 aria-pressed:bg-primary aria-pressed:text-white">{label}</button>)}
        <Input type="date" aria-label="From" className="w-40" value={range.from} max={range.to} onChange={(e) => e.target.value && setRange({ from: e.target.value, to: e.target.value > range.to ? e.target.value : range.to })} />
        <Input type="date" aria-label="To" className="w-40" value={range.to} min={range.from} onChange={(e) => e.target.value && setRange({ ...range, to: e.target.value })} />
      </div>
      <div className="grid items-start gap-3 lg:grid-cols-[15rem_1fr]">
        <Select aria-label="Report" className="lg:hidden" value={id} onChange={(e) => setId(e.target.value)}>{groups.map((g) => <optgroup key={g} label={g}>{defs.filter((d) => d.group === g).map((d) => <option key={d.id} value={d.id}>{d.title}</option>)}</optgroup>)}</Select>
        <Card className="hidden p-3 lg:block">
          <nav aria-label="Reports">{groups.map((g) => <div key={g} className="mb-2"><p className="px-3 py-1.5 text-xs font-bold text-muted-foreground">{g}</p>{defs.filter((d) => d.group === g).map((d) => <button key={d.id} aria-current={d.id === id || undefined} onClick={() => setId(d.id)} className="block h-10 w-full rounded-full px-3 text-left text-sm font-semibold hover:bg-muted aria-[current]:bg-primary aria-[current]:text-white">{d.title}</button>)}</div>)}</nav>
        </Card>
        <Card className="min-w-0 p-0">
          <div className="p-5 pb-3"><h2 className="text-lg font-bold">{defs.find((d) => d.id === id)!.title}</h2><p className="text-sm text-muted-foreground">{defs.find((d) => d.id === id)!.about}</p></div>
          {error ? <Empty title="Could not load the report">{error}</Empty> : !current ? <Loading /> : !current.rows.length ? <Empty title="Nothing in this period">Choose other dates.</Empty> : (
            <div className="overflow-x-auto px-2 pb-3"><table className="num w-full text-sm">
              <thead><tr className="border-b">{current.columns.map((c) => <th key={c.key} className={cn(th, c.type && 'text-right')}>{c.label}</th>)}</tr></thead>
              <tbody>{current.rows.map((r, i) => <tr key={i} className={cn('border-b', r.strong === 1 && 'bg-muted font-extrabold')}>{current.columns.map((c, n) => <td key={c.key} className={cn(td, c.type && 'text-right', n === 0 && 'font-bold')}>{show(r[c.key], c)}</td>)}</tr>)}</tbody>
              {current.totals && <tfoot><tr className="font-extrabold">{current.columns.map((c) => <td key={c.key} className={cn(td, c.type && 'text-right')}>{show(current.totals![c.key], c)}</td>)}</tr></tfoot>}
            </table></div>
          )}
          {current?.note && <p className="px-5 pb-5 text-sm text-muted-foreground">{current.note}</p>}
        </Card>
      </div>
    </>
  )
}

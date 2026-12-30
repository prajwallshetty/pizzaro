'use client'
import { addDays } from '@/lib/time'
import { Button } from './ui/button'
import { Input } from './ui/form'

export type Range = { from: string; to: string }
export function Period({ value, today, onChange }: { value: Range; today: string; onChange: (r: Range) => void }) {
  const quick: [string, string][] = [['Today', today], ['7 days', addDays(today, -6)], ['30 days', addDays(today, -29)], ['This month', `${today.slice(0, 7)}-01`]]
  return (
    <div className="flex flex-wrap items-center gap-2">
      {quick.map(([name, from]) => <Button key={name} size="sm" variant={value.from === from && value.to === today ? 'default' : 'outline'} onClick={() => onChange({ from, to: today })}>{name}</Button>)}
      <Input type="date" aria-label="From" className="w-40" value={value.from} max={value.to} onChange={(e) => e.target.value && onChange({ ...value, from: e.target.value })} />
      <Input type="date" aria-label="To" className="w-40" value={value.to} min={value.from} onChange={(e) => e.target.value && onChange({ ...value, to: e.target.value })} />
    </div>
  )
}

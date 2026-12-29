'use client'
import { Check, ChefHat, Flame } from 'lucide-react'
import { useState } from 'react'
import { call } from '@/lib/client'
import { TYPE_LABEL } from '@/lib/types'
import { cn } from '@/lib/utils'
import { useAction, useSubmit } from './hooks'
import { Button } from './ui/button'
import { Badge, Empty, Loading, PageHead } from './ui/card'
import { Segmented } from './ui/form'

const NEXT = { queued: ['preparing', 'Start'], preparing: ['ready', 'Ready'], ready: ['completed', 'Handed over'] } as const

/** Large cards readable from across the kitchen. Printed KOTs keep working on their own. */
export function Kitchen() {
  const { data, error, reload } = useAction('kitchen.board', {}, 4000)
  const [show, setShow] = useState<'all' | 'queued' | 'preparing' | 'ready'>('all')
  const { busy, submit } = useSubmit()
  const count = (s: string) => data?.filter((o) => o.status === s).length ?? 0
  const rows = data?.filter((o) => show === 'all' || o.status === show)
  return (
    <>
      <PageHead title="Kitchen">
        <Segmented label="Show" value={show} onChange={setShow} options={[{ value: 'all', label: `All ${data?.length ?? 0}` }, { value: 'queued', label: `New ${count('queued')}` }, { value: 'preparing', label: `Making ${count('preparing')}` }, { value: 'ready', label: `Ready ${count('ready')}` }]} />
      </PageHead>
      {error && <p role="alert" className="mb-3 rounded-2xl bg-danger-soft px-4 py-3 text-danger">{error}</p>}
      {!rows ? <Loading /> : !rows.length ? <div className="rounded-card bg-background"><Empty title="Nothing to make">New orders appear here on their own.</Empty></div> : (
        <div className="grid items-start gap-3 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
          {rows.map((o) => {
            const step = NEXT[o.status as keyof typeof NEXT]
            const late = o.status !== 'ready' && o.minutes >= 20
            return (
              <article key={o.id} className={cn('flex flex-col rounded-card border-2 border-transparent bg-background p-5', late && 'border-danger')}>
                <header className="mb-3 flex items-start justify-between gap-2">
                  <div><p className="num text-3xl leading-none font-extrabold">{o.orderNo}</p><p className="mt-1 font-semibold">{TYPE_LABEL[o.type]}{o.tableName && `, table ${o.tableName}`}</p></div>
                  <div className="flex flex-col items-end gap-1.5"><Badge tone={o.status === 'queued' ? 'neutral' : o.status === 'preparing' ? 'lavender' : 'good'}>{{ queued: 'New', preparing: 'Making', ready: 'Ready' }[o.status as 'queued']}</Badge><span className={cn('num font-bold', late && 'text-danger')}>{o.minutes} min</span></div>
                </header>
                {o.changed && <p className="mb-2 rounded-xl bg-warning-soft px-3 py-1.5 text-sm font-bold text-warning">This order was changed</p>}
                <ul className="flex-1 space-y-3 border-t pt-3">
                  {o.items.map((i) => (
                    <li key={i.id} className="text-lg leading-snug">
                      <b>{i.qty} x {i.name}</b> {i.size && <span className="font-semibold">{i.size}</span>}
                      {i.parts.map((p, n) => <span key={n} className="block pl-4 text-base">{p}</span>)}
                      {i.mods.length > 0 && <span className="block pl-4 text-base text-muted-foreground">+ {i.mods.join(', ')}</span>}
                      {i.note && <span className="mt-1 block rounded-lg bg-orange-soft px-2.5 py-1 text-base font-bold text-[#a83410]">{i.note}</span>}
                    </li>
                  ))}
                </ul>
                {o.note && <p className="mt-3 rounded-xl bg-muted px-3 py-2 font-semibold">{o.note}</p>}
                <Button size="lg" className="mt-4" variant={o.status === 'ready' ? 'outline' : 'default'} disabled={busy} onClick={() => submit(() => call('kitchen.status', { id: o.id, status: step[0] })).then(reload)}>
                  {o.status === 'queued' ? <Flame /> : o.status === 'preparing' ? <Check /> : <ChefHat />} {step[1]}
                </Button>
              </article>
            )
          })}
        </div>
      )}
    </>
  )
}

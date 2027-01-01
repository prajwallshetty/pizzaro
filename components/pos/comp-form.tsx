'use client'
import type { Settings } from '@/lib/settings'
import { rupees } from '@/lib/pricing'
import { Field, Input } from '../ui/form'
import type { Till } from './use-till'

export type Comp = { reason: string; note: string; name: string; mobile: string }
export const newComp = (till: Till): Comp => ({ reason: '', note: '', name: till.draft.customerName, mobile: till.draft.mobile })

/** Why a whole bill is given away, and to whom. Only the reason has to be there. */
export function CompForm({ till, s, value, onChange }: { till: Till; s: Settings; value: Comp; onChange: (v: Comp) => void }) {
  const set = (x: Partial<Comp>) => onChange({ ...value, ...x })
  return (
    <div className="space-y-4">
      <dl className="num space-y-1 rounded-2xl bg-lavender-soft px-4 py-3 text-sm">
        <div className="flex justify-between"><dt>Original menu value, {till.count} {till.count === 1 ? 'item' : 'items'}</dt><dd className="font-semibold">{rupees(till.worth)}</dd></div>
        <div className="flex justify-between"><dt>Complimentary discount</dt><dd className="font-semibold">-{rupees(till.worth)}</dd></div>
      </dl>
      <div>
        <p className="mb-2 text-sm font-semibold" id="comp-reason">Why is it free?</p>
        <div role="radiogroup" aria-labelledby="comp-reason" className="flex flex-wrap gap-2">
          {s.comp.reasons.map((r) => <button key={r} type="button" role="radio" aria-checked={value.reason === r} onClick={() => set({ reason: r })} className="h-11 rounded-full border px-4 text-sm font-semibold aria-checked:border-primary aria-checked:bg-primary aria-checked:text-white">{r}</button>)}
        </div>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Given to (optional)"><Input value={value.name} maxLength={60} placeholder="Name" onChange={(e) => set({ name: e.target.value })} /></Field>
        <Field label="Mobile (optional)"><Input value={value.mobile} maxLength={15} inputMode="tel" onChange={(e) => set({ mobile: e.target.value })} /></Field>
        <Field label="Note (optional)" className="sm:col-span-2"><Input value={value.note} maxLength={140} onChange={(e) => set({ note: e.target.value })} /></Field>
      </div>
      <p className="text-sm text-muted-foreground">Nothing is collected and nothing is owed. The KOT and a bill marked <b>COMPLIMENTARY</b> print, the ingredients leave the stock, and the order is closed. It is not counted as a sale.</p>
    </div>
  )
}

'use client'
import { Check } from 'lucide-react'
import { useState } from 'react'
import { offerProblem } from '@/lib/cart'
import { rupees } from '@/lib/pricing'
import type { Settings } from '@/lib/settings'
import type { DiscountChoice, Menu } from '@/lib/types'
import { Button } from '../ui/button'
import { Dialog } from '../ui/dialog'
import { Field, Input, MoneyInput } from '../ui/form'
import { NO_DISCOUNT, type Till } from './use-till'

export function DiscountDialog({ till, menu, s, today, onClose }: { till: Till; menu: Menu; s: Settings; today: string; onClose: () => void }) {
  const { draft, totals } = till
  const [percent, setPercent] = useState(draft.discount.kind === 'percent' ? String(draft.discount.value / 100) : '')
  const [flat, setFlat] = useState<number | null>(draft.discount.kind === 'flat' ? draft.discount.value : null)
  const use = (discount: DiscountChoice) => (till.set({ discount }), onClose())
  const bps = Math.round(Number(percent) * 100)
  const c = draft.customer
  const row = 'flex w-full items-center justify-between gap-3 rounded-2xl border px-4 py-3 text-left hover:bg-muted disabled:opacity-55 aria-pressed:border-primary'
  const maxPoints = c ? Math.min(c.points, Math.ceil((totals.subtotal - till.off.bill) / s.loyalty.pointValue)) : 0
  return (
    <Dialog open onClose={onClose} title="Discounts and offers">
      <div className="space-y-5 overflow-y-auto p-6">
        {(menu.offers.length > 0 || !!c?.discountBps) && (
          <div className="space-y-2">
            {!!c?.discountBps && (
              <button className={row} aria-pressed={draft.discount.kind === 'customer'} onClick={() => use({ kind: 'customer', value: 0, offerId: null })}>
                <span className="font-bold">{c.name}: {c.discountBps / 100}% standing discount</span> {draft.discount.kind === 'customer' && <Check className="size-5" />}
              </button>
            )}
            {menu.offers.map((o) => {
              const why = offerProblem(o, totals.subtotal, today)
              return (
                <button key={o.id} className={row} disabled={!!why} aria-pressed={draft.discount.offerId === o.id} onClick={() => use({ kind: 'offer', value: 0, offerId: o.id })}>
                  <span><b className="block">{o.name}</b><span className="text-sm text-muted-foreground">{o.isPercent ? `${o.value / 100}% off` : `${rupees(o.value)} off`}{o.maxDiscount ? `, up to ${rupees(o.maxDiscount)}` : ''}{why ? `. ${why}` : ''}</span></span>
                  {draft.discount.offerId === o.id && <Check className="size-5 shrink-0" />}
                </button>
              )
            })}
          </div>
        )}
        <form className="flex items-end gap-2" onSubmit={(e) => (e.preventDefault(), bps > 0 && bps <= 10000 && use({ kind: 'percent', value: bps, offerId: null }))}>
          <Field label="Percent off" className="flex-1"><Input inputMode="decimal" value={percent} onChange={(e) => setPercent(e.target.value)} placeholder="10" /></Field>
          <Button type="submit" variant="outline" disabled={!(bps > 0 && bps <= 10000)}>Apply</Button>
        </form>
        <form className="flex items-end gap-2" onSubmit={(e) => (e.preventDefault(), flat && use({ kind: 'flat', value: flat, offerId: null }))}>
          <Field label="Amount off" className="flex-1"><MoneyInput value={flat} onChange={setFlat} placeholder="50" /></Field>
          <Button type="submit" variant="outline" disabled={!flat}>Apply</Button>
        </form>
        {s.loyalty.enabled && (
          <div className="rounded-2xl bg-lavender-soft p-4 text-sm">
            <p className="font-bold">Loyalty points</p>
            {!c ? <p>Choose a customer first.</p> : c.points < s.loyalty.minRedeem ? <p>{c.name} has {c.points} points. At least {s.loyalty.minRedeem} are needed.</p> : (
              <div className="mt-2 flex items-center justify-between gap-3">
                <span>{c.name} has {c.points} points, worth {rupees(c.points * s.loyalty.pointValue)}.</span>
                {draft.points ? <Button size="sm" variant="outline" onClick={() => till.set({ points: 0 })}>Do not use</Button> : <Button size="sm" onClick={() => (till.set({ points: Math.max(maxPoints, s.loyalty.minRedeem) }), onClose())}>Use {maxPoints} points</Button>}
              </div>
            )}
          </div>
        )}
        {draft.discount.kind !== 'none' && <Button variant="danger-outline" className="w-full" onClick={() => use(NO_DISCOUNT)}>Remove discount</Button>}
      </div>
    </Dialog>
  )
}

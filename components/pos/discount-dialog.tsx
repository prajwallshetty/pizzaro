'use client'
import { Check, TicketPercent } from 'lucide-react'
import { useState } from 'react'
import { offerProblem } from '@/lib/cart'
import { call } from '@/lib/client'
import { rupees } from '@/lib/pricing'
import type { Settings } from '@/lib/settings'
import type { DiscountChoice, Menu } from '@/lib/types'
import { useSubmit } from '../hooks'
import { Button } from '../ui/button'
import { Dialog } from '../ui/dialog'
import { Field, Input, MoneyInput } from '../ui/form'
import { NO_DISCOUNT, type Till } from './use-till'

export function DiscountDialog({ till, menu, s, today, onClose }: { till: Till; menu: Menu; s: Settings; today: string; onClose: () => void }) {
  const { draft, totals } = till
  const [percent, setPercent] = useState(draft.discount.kind === 'percent' ? String(draft.discount.value / 100) : '')
  const [flat, setFlat] = useState<number | null>(draft.discount.kind === 'flat' ? draft.discount.value : null)
  const [code, setCode] = useState('')
  const { busy, submit } = useSubmit()
  const offers = menu.offers.filter((o) => !o.hasCode)
  const coupon = draft.discount.code && menu.offers.find((o) => o.id === draft.discount.offerId)
  const use = (discount: DiscountChoice) => (till.set({ discount }), onClose())
  const bps = Math.round(Number(percent) * 100)
  const c = draft.customer
  const row = 'flex w-full items-center justify-between gap-3 rounded-2xl border px-4 py-3 text-left hover:bg-muted disabled:opacity-55 aria-pressed:border-primary'
  const maxPoints = c ? Math.min(c.points, Math.ceil((totals.subtotal - till.off.bill) / s.loyalty.pointValue)) : 0
  return (
    <Dialog open onClose={onClose} title="Discounts and offers">
      <div className="space-y-5 overflow-y-auto p-6">
        {(offers.length > 0 || !!c?.discountBps) && (
          <div className="space-y-2">
            {!!c?.discountBps && (
              <button className={row} aria-pressed={draft.discount.kind === 'customer'} onClick={() => use({ kind: 'customer', value: 0, offerId: null })}>
                <span className="font-bold">{c.name}: {c.discountBps / 100}% standing discount</span> {draft.discount.kind === 'customer' && <Check className="size-5" />}
              </button>
            )}
            {offers.map((o) => {
              const why = offerProblem(o, totals.subtotal, today, c)
              return (
                <button key={o.id} className={row} disabled={!!why} aria-pressed={draft.discount.offerId === o.id} onClick={() => use({ kind: 'offer', value: 0, offerId: o.id })}>
                  <span><b className="block">{o.name}</b><span className="text-sm text-muted-foreground">{o.isPercent ? `${o.value / 100}% off` : `${rupees(o.value)} off`}{o.maxDiscount ? `, up to ${rupees(o.maxDiscount)}` : ''}{why ? `. ${why}` : ''}</span></span>
                  {draft.discount.offerId === o.id && <Check className="size-5 shrink-0" />}
                </button>
              )
            })}
          </div>
        )}
        {menu.offers.some((o) => o.hasCode) && (
          <form className="flex items-end gap-2" onSubmit={async (e) => {
            e.preventDefault()
            const found = await submit(async () => {
              const x = await call('coupons.find', { code, customerId: c?.id ?? null })
              const offer = menu.offers.find((o) => o.id === x.offerId)
              const why = offer ? offerProblem(offer, totals.subtotal, today, c) : 'This coupon is new. Reload the page to use it.'
              if (why) throw new Error(why)
              return x
            }, 'Coupon added')
            if (found) use({ kind: 'offer', value: 0, offerId: found.offerId, code: found.code })
          }}>
            <Field label="Coupon code" hint={coupon ? `${draft.discount.code} is used on this bill: ${coupon.name}` : undefined} className="flex-1"><Input className="uppercase" value={code} maxLength={20} onChange={(e) => setCode(e.target.value.toUpperCase())} /></Field>
            <Button type="submit" variant="outline" className={coupon ? 'mb-5' : ''} disabled={busy || !code.trim()}><TicketPercent /> Apply</Button>
          </form>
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

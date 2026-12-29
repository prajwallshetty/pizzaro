'use client'
import { Search, UserPlus } from 'lucide-react'
import { useState } from 'react'
import { call } from '@/lib/client'
import { useAction, useDebounced, useSubmit } from '../hooks'
import { Button } from '../ui/button'
import { Dialog } from '../ui/dialog'
import { Field, Input, Textarea, Toggle } from '../ui/form'
import type { Till } from './use-till'

/** Find or add a customer. Only a name is fine too; a saved customer needs a mobile number. */
export function CustomerDialog({ till, onClose }: { till: Till; onClose: () => void }) {
  const { draft } = till
  const delivery = draft.type === 'delivery'
  const [q, setQ] = useState('')
  const [x, setX] = useState({ name: draft.customerName, mobile: draft.mobile, address: draft.address })
  const [customer, setCustomer] = useState(draft.customer)
  const [keep, setKeep] = useState(true)
  const { data } = useAction('customers.search', { q: useDebounced(q.trim()) })
  const { busy, submit } = useSubmit()
  const valid = /^\+?\d{10,14}$/.test(x.mobile)

  const save = () =>
    submit(async () => {
      let c = customer
      if (!c && keep && valid && x.name) c = await call('customers.save', { id: null, ...x, gstin: '', note: '', birthday: null, discountBps: 0 })
      // A standing discount is offered right away; it stays visible and can be removed.
      const discount = c?.discountBps && draft.discount.kind === 'none' ? { kind: 'customer' as const, value: 0, offerId: null } : !c && draft.discount.kind === 'customer' ? { kind: 'none' as const, value: 0, offerId: null } : draft.discount
      till.set({ customer: c, customerName: x.name, mobile: x.mobile, address: x.address, discount, points: c?.id === draft.customer?.id ? draft.points : 0 })
      onClose()
    })

  return (
    <Dialog open onClose={onClose} title={delivery ? 'Delivery details' : 'Customer'}>
      <form className="space-y-4 overflow-y-auto p-6" onSubmit={(e) => (e.preventDefault(), void save())}>
        <div className="relative">
          <Search className="absolute top-3.5 left-3.5 size-4 text-muted-foreground" />
          <Input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find by mobile or name" className="pl-10" aria-label="Find a customer" />
          {q && (
            <ul className="mt-2 max-h-52 overflow-y-auto rounded-2xl border p-1">
              {data?.map((c) => (
                <li key={c.id}>
                  <button type="button" className="flex w-full items-center justify-between gap-3 rounded-xl px-3 py-2.5 text-left hover:bg-muted" onClick={() => (setCustomer(c), setX({ name: c.name, mobile: c.mobile, address: draft.address || c.address }), setQ(''))}>
                    <span className="font-semibold">{c.name}</span>
                    <span className="num text-sm text-muted-foreground">{c.mobile}{c.points > 0 && `, ${c.points} points`}</span>
                  </button>
                </li>
              ))}
              {data?.length === 0 && <li className="p-3 text-sm text-muted-foreground">Nobody found. Fill in the details below.</li>}
              {data?.length === 0 && /^\d{10}$/.test(q) && <li><Button size="sm" variant="outline" className="m-2" onClick={() => (setCustomer(null), setX({ name: '', mobile: q, address: '' }), setQ(''))}><UserPlus /> New customer {q}</Button></li>}
            </ul>
          )}
        </div>
        {customer && (
          <p className="flex items-center justify-between rounded-2xl bg-lavender-soft px-4 py-2.5 text-sm">
            <span><b>{customer.name}</b> {customer.mobile}{customer.points > 0 && `, ${customer.points} points`}</span>
            <button type="button" className="font-bold underline" onClick={() => (setCustomer(null), setX({ name: '', mobile: '', address: '' }))}>Remove</button>
          </p>
        )}
        {!customer && (
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Name"><Input value={x.name} maxLength={60} onChange={(e) => setX({ ...x, name: e.target.value })} /></Field>
            <Field label="Mobile"><Input inputMode="tel" value={x.mobile} maxLength={15} required={delivery} onChange={(e) => setX({ ...x, mobile: e.target.value.replace(/[^\d+]/g, '') })} /></Field>
          </div>
        )}
        {delivery && <Field label="Address"><Textarea required value={x.address} maxLength={200} onChange={(e) => setX({ ...x, address: e.target.value })} /></Field>}
        {!customer && valid && x.name && <Toggle label="Save as a customer" hint="For purchase history and points" checked={keep} onChange={setKeep} />}
        <Button type="submit" className="w-full" disabled={busy}>Done</Button>
      </form>
    </Dialog>
  )
}

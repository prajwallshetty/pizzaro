'use client'
import { Trash2 } from 'lucide-react'
import { useState } from 'react'
import { call, newRef } from '@/lib/client'
import { can } from '@/lib/perms'
import { rupees } from '@/lib/pricing'
import type { InputOf } from '@/lib/server/actions'
import { useAction, useSubmit } from './hooks'
import { Button } from './ui/button'
import { Empty, Loading } from './ui/card'
import { Dialog } from './ui/dialog'
import { Field, Input, MoneyInput, Segmented, Toggle } from './ui/form'
import { useMethods, useUser } from './user'

type Kind = InputOf<'payments.add'>['kind']

/** Money in or out for one person or firm. max is what is open; paying more than that makes no sense. */
export function PaymentForm({ kind, who, max, today, onDone }: { kind: Exclude<Kind, 'settlement'>; who: Pick<InputOf<'payments.add'>, 'customerId' | 'supplierId' | 'employeeId' | 'payslipId'>; max?: number; today?: string; onDone: () => void }) {
  const { methods } = useMethods()
  const user = useUser()
  const register = useAction('register.state', {}, 0, can(user, 'register'))
  const [amount, setAmount] = useState<number | null>(max ?? null)
  const [method, setMethod] = useState(methods[0]?.id ?? 'cash')
  const [drawer, setDrawer] = useState(true)
  const [date, setDate] = useState(today ?? '')
  const [note, setNote] = useState('')
  const [clientRef] = useState(newRef)
  const { busy, submit } = useSubmit()
  const incoming = kind === 'customer'
  const fromDrawer = method === 'cash' && drawer && !!register.data?.open
  return (
    <form className="space-y-4" onSubmit={async (e) => {
      e.preventDefault()
      if (await submit(() => call('payments.add', { clientRef, kind, ...who, amount: amount ?? 0, method, fromDrawer, date: fromDrawer ? null : date || null, note }), incoming ? 'Payment received' : 'Payment saved')) onDone()
    }}>
      <Field label="Amount" hint={max !== undefined ? `${rupees(max)} is open` : undefined}><MoneyInput autoFocus value={amount} onChange={setAmount} /></Field>
      <Segmented label={incoming ? 'Received by' : 'Paid by'} value={method} onChange={setMethod} options={methods.map((m) => ({ value: m.id, label: m.label }))} />
      {method === 'cash' && register.data?.open && <Toggle label={incoming ? 'Put into the cash drawer' : 'Taken from the cash drawer'} hint="Counts towards the cash expected at closing" checked={drawer} onChange={setDrawer} />}
      {today && !fromDrawer && <Field label="Date"><Input type="date" max={today} value={date} onChange={(e) => setDate(e.target.value)} /></Field>}
      <Field label="Note (optional)"><Input value={note} maxLength={140} onChange={(e) => setNote(e.target.value)} /></Field>
      <Button type="submit" className="w-full" disabled={busy || !amount || (max !== undefined && amount > max)}>{incoming ? 'Money received' : 'Save payment'}</Button>
    </form>
  )
}

export function PaymentHistory({ kind, who, canVoid, onChange }: { kind: Kind; who?: { customerId?: number; supplierId?: number; employeeId?: number }; canVoid: boolean; onChange?: () => void }) {
  const { data, reload } = useAction('payments.list', { kind, ...who }, 60_000)
  const { label } = useMethods()
  const { busy, submit } = useSubmit()
  if (!data) return <Loading />
  if (!data.length) return <p className="text-sm text-muted-foreground">No payments yet.</p>
  return (
    <ul className="divide-y text-sm">{data.map((p) => (
      <li key={p.id} className="flex items-center gap-3 py-2">
        <span className="min-w-0 flex-1"><b className="num">{p.date}</b> {label(p.method)}{p.fromDrawer && ', cash drawer'}{p.charges > 0 && `, ${rupees(p.charges)} charges`}<span className="block truncate text-muted-foreground">{[p.note, p.user].filter(Boolean).join(', ')}</span></span>
        <b className="num">{rupees(p.amount)}</b>
        {canVoid && p.canVoid && <button aria-label={`Remove the payment of ${rupees(p.amount)}`} disabled={busy} className="grid size-9 place-items-center rounded-full hover:bg-danger-soft hover:text-danger" onClick={() => window.confirm(`Remove this payment of ${rupees(p.amount)}? The accounts get an opposite entry.`) && submit(() => call('payments.void', { id: p.id }), 'Payment removed').then(() => (void reload(), onChange?.()))}><Trash2 className="size-4" /></button>}
      </li>
    ))}</ul>
  )
}

export function DuePayment({ id, name, due, onClose }: { id: number; name: string; due: number; onClose: () => void }) {
  const user = useUser()
  return (
    <Dialog open onClose={onClose} title={`Money from ${name}`}>
      <div className="space-y-6 overflow-y-auto p-6">
        {due > 0 ? <PaymentForm kind="customer" who={{ customerId: id }} max={due} onDone={onClose} /> : <Empty title="Nothing is owed" />}
        <div><h3 className="mb-1 text-sm font-bold">Received before</h3><PaymentHistory kind="customer" who={{ customerId: id }} canVoid={can(user, 'expenses.void')} onChange={onClose} /></div>
      </div>
    </Dialog>
  )
}

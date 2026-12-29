'use client'
import { Banknote, CreditCard, Plus, QrCode, Trash2, Wallet } from 'lucide-react'
import { useState } from 'react'
import { can } from '@/lib/perms'
import { rupees } from '@/lib/pricing'
import { Button } from '../ui/button'
import { Dialog } from '../ui/dialog'
import { Field, Input, MoneyInput, Select } from '../ui/form'
import { useMethods, useUser } from '../user'
import type { Till } from './use-till'

const ICON: Record<string, typeof Wallet> = { cash: Banknote, upi: QrCode, card: CreditCard }
type Pay = { method: string; amount: number | null; ref: string }

/**
 * The customer pays outside this program (QR stand, card machine or cash). The
 * cashier then says how it was paid; that confirmation creates the bill.
 */
export function PayDialog({ till, busy, onClose, onConfirm }: { till: Till; busy: boolean; onClose: () => void; onConfirm: (p: { method: string; amount: number; ref: string }[], pin?: string) => void }) {
  const total = till.totals.total
  const { methods } = useMethods()
  const [method, setMethod] = useState<string | null>(null)
  const [given, setGiven] = useState<number | null>(null)
  const [ref, setRef] = useState('')
  const [split, setSplit] = useState<Pay[] | null>(null)
  const [pin, setPin] = useState('')
  const user = useUser()
  const free = till.newFree && !can(user, 'bill.free')
  const ask = (till.needsApproval && !can(user, 'discount.any')) || free
  const other = methods.find((m) => m.id !== 'cash')?.id ?? 'cash'

  const paid = split?.reduce((a, p) => a + (p.amount ?? 0), 0) ?? 0
  const ready = (!ask || pin.length >= 4) && (total === 0 || (split ? paid === total && split.every((p) => p.amount) : !!method && (method !== 'cash' || given === null || given >= total)))
  const confirm = () => {
    if (!ready || busy) return
    const payments = total === 0 ? [] : split ? split.map((p) => ({ ...p, amount: p.amount! })) : [{ method: method!, amount: total, ref }]
    onConfirm(payments, ask ? pin : undefined)
  }
  /** Same amount for everyone; the first pays the odd paise. */
  const share = (n: number) => {
    const each = Math.floor(total / n / 100) * 100
    setSplit(Array.from({ length: n }, (_, i) => ({ method: method ?? other, amount: i ? each : total - each * (n - 1), ref: '' })))
  }
  const notes = [total, ...[100, 200, 500, 2000].map((n) => Math.ceil(total / (n * 100)) * n * 100)].filter((v, i, a) => v >= total && a.indexOf(v) === i).slice(0, 4)

  return (
    <Dialog
      open onClose={() => !busy && onClose()} title={till.draft.saved ? `Bill order ${till.draft.saved.orderNo}` : 'Take payment'}
      onKeyDown={(e) => {
        const typing = e.target instanceof HTMLInputElement
        if (e.key === 'Enter' && (typing || e.target === e.currentTarget || (e.target as HTMLElement).dataset.pay)) (e.preventDefault(), confirm())
        else if (!split && !typing && methods[Number(e.key) - 1]) (e.preventDefault(), setMethod(methods[Number(e.key) - 1].id))
      }}
    >
      <div className="space-y-5 overflow-y-auto p-6">
        <div className="text-center">
          <p className="text-muted-foreground">To collect</p>
          <p className="num text-5xl font-extrabold tracking-tight">{rupees(total)}</p>
        </div>
        {ask && <div className="rounded-2xl bg-warning-soft p-4"><Field label="Manager PIN" hint={free ? 'Complimentary items need a manager.' : 'This discount needs a manager.'}><Input type="password" inputMode="numeric" autoComplete="one-time-code" value={pin} onChange={(e) => setPin(e.target.value)} /></Field></div>}
        {total > 0 && !split && (
          <>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4" role="radiogroup" aria-label="How was it paid?">
              {methods.map(({ id: m, label: name }, i) => {
                const Icon = ICON[m] ?? Wallet
                return (
                  <button key={m} data-pay="1" role="radio" aria-checked={method === m} onClick={() => setMethod(m)} className="flex flex-col items-center gap-1.5 rounded-2xl border py-4 font-bold hover:bg-muted aria-checked:border-primary aria-checked:bg-primary aria-checked:text-white">
                    <Icon className="size-6" /> {name} <kbd className="text-xs font-medium opacity-60">{i + 1}</kbd>
                  </button>
                )
              })}
            </div>
            {method === 'cash' && (
              <div className="space-y-3 rounded-2xl bg-muted p-4">
                <Field label="Cash received (optional)"><MoneyInput value={given} onChange={setGiven} placeholder={String(total / 100)} /></Field>
                <div className="flex flex-wrap gap-2">{notes.map((n) => <Button key={n} size="sm" variant="outline" onClick={() => setGiven(n)}>{rupees(n)}</Button>)}</div>
                {given !== null && <p className="flex justify-between text-lg font-bold"><span>{given >= total ? 'Change to return' : 'Still short'}</span><span className="num">{rupees(Math.abs(given - total))}</span></p>}
              </div>
            )}
            {method && method !== 'cash' && <Field label="Reference (optional)" hint="Last digits of the UPI or card slip"><Input value={ref} maxLength={60} onChange={(e) => setRef(e.target.value)} /></Field>}
          </>
        )}
        {split && (
          <div className="space-y-2">
            {split.map((p, i) => (
              <div key={i} className="flex items-center gap-2">
                <Select aria-label={`Method ${i + 1}`} className="w-28" value={p.method} onChange={(e) => setSplit(split.map((y, n) => (n === i ? { ...y, method: e.target.value } : y)))}>
                  {methods.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
                </Select>
                <MoneyInput className="flex-1" aria-label={`Amount ${i + 1}`} value={p.amount} onChange={(amount) => setSplit(split.map((y, n) => (n === i ? { ...y, amount } : split.length === 2 ? { ...y, amount: Math.max(0, total - (amount ?? 0)) || null } : y)))} />
                <button aria-label={`Remove payment ${i + 1}`} disabled={split.length < 3} className="grid size-11 place-items-center rounded-full hover:bg-muted disabled:opacity-30" onClick={() => setSplit(split.filter((_, n) => n !== i))}><Trash2 className="size-4" /></button>
              </div>
            ))}
            <p className={`num flex justify-between px-1 font-bold ${paid === total ? 'text-green-ink' : 'text-danger'}`} role="status">
              <span>{paid === total ? 'Adds up' : paid < total ? 'Still to collect' : 'Too much'}</span><span>{rupees(Math.abs(total - paid))}</span>
            </p>
          </div>
        )}
        {total > 0 && (
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <span className="text-muted-foreground">Split payment:</span>
            {split ? (
              <>
                <Button size="sm" variant="outline" onClick={() => setSplit([...split, { method: 'cash', amount: Math.max(0, total - paid) || null, ref: '' }])}><Plus /> Add</Button>
                <Button size="sm" variant="ghost" onClick={() => setSplit(null)}>One payment</Button>
              </>
            ) : (
              <>
                <Button size="sm" variant="outline" onClick={() => setSplit([{ method: 'cash', amount: null, ref: '' }, { method: other, amount: null, ref: '' }])}>Two methods</Button>
                {[2, 3, 4].map((n) => <Button key={n} size="sm" variant="outline" onClick={() => share(n)}>{n} people</Button>)}
              </>
            )}
          </div>
        )}
      </div>
      <div className="border-t p-4">
        <Button size="lg" variant="accent" className="w-full" disabled={!ready || busy} onClick={confirm}>{busy ? 'Saving…' : total === 0 ? 'Confirm free bill' : 'Payment received, confirm bill'}</Button>
      </div>
    </Dialog>
  )
}

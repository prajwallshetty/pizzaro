'use client'
import { Banknote, CalendarClock, CreditCard, Gift, Plus, QrCode, Trash2, Wallet } from 'lucide-react'
import { useState } from 'react'
import { can } from '@/lib/perms'
import { cn } from '@/lib/utils'
import type { Settings } from '@/lib/settings'
import { useAction } from '../hooks'
import { LATER } from '@/lib/types'
import { rupees } from '@/lib/pricing'
import { Button } from '../ui/button'
import { Dialog } from '../ui/dialog'
import { Field, Input, MoneyInput, Segmented, Select } from '../ui/form'
import { useMethods, useUser } from '../user'
import { CompForm, newComp, type Comp } from './comp-form'
import type { Till } from './use-till'

const ICON: Record<string, typeof Wallet> = { cash: Banknote, upi: QrCode, card: CreditCard }
type Pay = { method: string; amount: number | null; ref: string }
type When = 'now' | 'later' | 'free'
const WAYS: [When, string, typeof Wallet][] = [['now', 'Pay now', Banknote], ['later', 'Pay later', CalendarClock], ['free', 'Complimentary', Gift]]

/**
 * The customer pays outside this program (QR stand, card machine or cash). The
 * cashier then says how it was paid; that confirmation creates the bill. With Pay
 * later the bill is made just the same, and what is open waits under Pending collections.
 * A complimentary bill is given away: nobody pays it, and nobody owes it.
 */
export function PayDialog({ till, s, first, busy, onClose, onConfirm }: { till: Till; s: Settings; /** What is chosen to start with. */ first: When; busy: boolean; onClose: () => void; onConfirm: (p: { method: string; amount: number; ref: string }[], pin?: string, quoteId?: number, comp?: Comp) => void }) {
  const [when, setWhen] = useState<When>(first)
  const comp = when === 'free'
  const later = when === 'later'
  const [why, setWhy] = useState(() => newComp(till))
  const total = comp ? 0 : till.totals.total
  const { methods } = useMethods()
  /** With Pay later: what is paid now all the same. */
  const [part, setPart] = useState<number | null>(null)
  const [quoteId, setQuoteId] = useState<number>()
  const [method, setMethod] = useState<string | null>(null)
  const [given, setGiven] = useState<number | null>(null)
  const [ref, setRef] = useState('')
  const [split, setSplit] = useState<Pay[] | null>(null)
  const [pin, setPin] = useState('')
  const user = useUser()
  const free = (comp || till.newFree) && !can(user, 'bill.free')
  const ask = (!comp && till.needsApproval && !can(user, 'discount.any')) || free
  const other = methods.find((m) => m.id !== 'cash')?.id ?? 'cash'

  const paid = split?.reduce((a, p) => a + (p.amount ?? 0), 0) ?? 0
  const ready = (!ask || pin.length >= 4) && (!comp || !!why.reason) && (total === 0 || (later ? (part ?? 0) < total && (!part || !!method) : split ? paid === total && split.every((p) => p.amount) : !!method && (method !== 'cash' || given === null || given >= total)))
  const confirm = () => {
    if (!ready || busy) return
    const payments = total === 0 ? [] : later ? [...(part ? [{ method: method!, amount: part, ref }] : []), { method: LATER, amount: total - (part ?? 0), ref: '' }] : split ? split.map((p) => ({ ...p, amount: p.amount! })) : [{ method: method!, amount: total, ref }]
    onConfirm(payments, ask ? pin : undefined, quoteId, comp ? why : undefined)
  }
  /** Same amount for everyone; the first pays the odd paise. */
  const share = (n: number) => {
    const each = Math.floor(total / n / 100) * 100
    setSplit(Array.from({ length: n }, (_, i) => ({ method: method ?? other, amount: i ? each : total - each * (n - 1), ref: '' })))
  }
  const notes = [total, ...[100, 200, 500, 2000].map((n) => Math.ceil(total / (n * 100)) * n * 100)].filter((v, i, a) => v >= total && a.indexOf(v) === i).slice(0, 4)

  return (
    <Dialog
      open onClose={() => !busy && onClose()} title={till.draft.saved ? `Confirm order ${till.draft.saved.orderNo}` : 'Confirm order'}
      onKeyDown={(e) => {
        const typing = e.target instanceof HTMLInputElement
        if (e.key === 'Enter' && (typing || e.target === e.currentTarget || (e.target as HTMLElement).dataset.pay)) (e.preventDefault(), confirm())
        else if (total > 0 && !split && !later && !typing && methods[Number(e.key) - 1]) (e.preventDefault(), setMethod(methods[Number(e.key) - 1].id))
      }}
    >
      <div className="space-y-5 overflow-y-auto p-6">
        <div className="text-center">
          <p className="text-muted-foreground">{comp ? 'Amount payable' : later ? 'Bill amount' : 'To collect'}</p>
          <p className="num text-5xl font-extrabold tracking-tight">{rupees(total)}</p>
        </div>
        <Segmented label="How is it settled?" className="[&>button]:h-12 [&>button]:px-2 [&>button]:font-bold sm:[&>button]:text-base" value={when} onChange={(v) => (setWhen(v), setSplit(null), setMethod(null), setPart(null), setRef(''))}
          options={WAYS.map(([value, label, Icon]) => ({ value, label: <span className="flex items-center justify-center gap-1.5"><Icon className="size-5 max-sm:hidden" /> {label}</span> }))} />
        {comp && <CompForm till={till} s={s} value={why} onChange={setWhy} />}
        {ask && <div className="rounded-2xl bg-warning-soft p-4"><Field label="Manager PIN" hint={free ? (comp ? 'A complimentary bill needs a manager.' : 'Complimentary items need a manager.') : 'This discount needs a manager.'}><Input type="password" inputMode="numeric" autoComplete="one-time-code" value={pin} onChange={(e) => setPin(e.target.value)} /></Field></div>}
        {total > 0 && later && (
          <div className="space-y-4">
            <p className="rounded-2xl bg-warning-soft px-4 py-3 text-sm text-warning">The invoice and the KOT print now and the order is closed. The invoice says <b>payment pending</b>, and {rupees(total - (part ?? 0))} waits under Pending collections{till.draft.customer ? ` for ${till.draft.customer.name}` : ''}.</p>
            <Field label="Paying a part now? (optional)"><MoneyInput value={part} onChange={setPart} placeholder="0" /></Field>
            {!!part && part < total && <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="How was the part paid?">{methods.map((m) => <button key={m.id} type="button" role="radio" aria-checked={method === m.id} onClick={() => setMethod(m.id)} className="h-11 flex-1 rounded-full border px-4 text-sm font-bold whitespace-nowrap aria-checked:border-primary aria-checked:bg-primary aria-checked:text-white">{m.label}</button>)}</div>}
            {!!part && part >= total && <p role="alert" className="text-sm font-semibold text-danger">That is the whole bill. Choose Pay now instead.</p>}
          </div>
        )}
        {total > 0 && !later && !split && (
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
        {total > 0 && !later && (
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
        {!comp && <QuotePicker value={quoteId} onChange={setQuoteId} />}
      </div>
      <div className="border-t p-4">
        <Button size="lg" variant="accent" className="w-full" disabled={!ready || busy} onClick={confirm}>{busy ? 'Saving…' : comp ? (!why.reason ? 'Choose a reason' : ask && pin.length < 4 ? "Type a manager's PIN" : `Give away for free, worth ${rupees(till.worth)}`) : total === 0 ? 'Confirm free bill' : later ? 'Confirm, payment pending' : 'Payment received, confirm bill'}</Button>
      </div>
    </Dialog>
  )
}

/** Bills get a random quote by themselves. This is only for choosing one on purpose. */
function QuotePicker({ value, onChange }: { value: number | undefined; onChange: (id: number | undefined) => void }) {
  const [open, setOpen] = useState(false)
  const [q, setQ] = useState('')
  const { data } = useAction('quotes.choices', {})
  if (!data?.enabled || !data.quotes.length) return null
  const chosen = data.quotes.find((x) => x.id === value)
  const found = data.quotes.filter((x) => `${x.text} ${x.category}`.toLowerCase().includes(q.trim().toLowerCase()))
  return (
    <div className="rounded-2xl border">
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left text-sm">
        <span className="min-w-0"><b>Quote on the bill</b><span className="block truncate text-muted-foreground">{chosen ? chosen.text : 'A random one'}</span></span>
        <span className="shrink-0 font-bold underline">{open ? 'Close' : 'Choose'}</span>
      </button>
      {open && (
        <div className="space-y-2 border-t p-2">
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search quotes" aria-label="Search quotes" />
          <ul className="max-h-44 overflow-y-auto text-sm">
            <li><button type="button" className={cn('w-full rounded-xl px-3 py-2 text-left font-semibold hover:bg-muted', !value && 'bg-lavender-soft')} onClick={() => (onChange(undefined), setOpen(false))}>A random one</button></li>
            {found.map((x) => <li key={x.id}><button type="button" className={cn('w-full rounded-xl px-3 py-2 text-left hover:bg-muted', x.id === value && 'bg-lavender-soft')} onClick={() => (onChange(x.id), setOpen(false))}>{x.text}<span className="block text-xs text-muted-foreground">{x.category}</span></button></li>)}
          </ul>
        </div>
      )}
    </div>
  )
}

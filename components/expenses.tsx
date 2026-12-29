'use client'
import { CalendarClock, Paperclip, Pencil, Plus, Trash2 } from 'lucide-react'
import { useRef, useState } from 'react'
import { call } from '@/lib/client'
import { can } from '@/lib/perms'
import { money, rupees } from '@/lib/pricing'
import type { OutputOf } from '@/lib/server/actions'
import { cn } from '@/lib/utils'
import { uploadPhoto } from './file-input'
import { useAction, useSubmit } from './hooks'
import { Button, buttonVariants } from './ui/button'
import { Card, CardTitle, Empty, Loading, PageHead, td, th } from './ui/card'
import { Dialog } from './ui/dialog'
import { Field, Input, MoneyInput, Segmented, Select, Toggle } from './ui/form'
import { useMethods, useUser } from './user'

export function Expenses({ today, monthStart, categories, cloud }: { today: string; monthStart: string; categories: string[]; cloud: boolean }) {
  const user = useUser()
  const { label } = useMethods()
  const [range, setRange] = useState({ from: monthStart, to: today })
  const [only, setOnly] = useState('')
  const { data, error, reload } = useAction('expenses.list', range, 30_000)
  const register = useAction('register.state', {}, 0, can(user, 'register'))
  const [adding, setAdding] = useState(false)
  const recurring = useAction('recurring.list', {}, 60_000)
  const [regular, setRegular] = useState<Regular | 'new' | null>(null)
  const [paying, setPaying] = useState<Regular | null>(null)
  const { busy, submit } = useSubmit()
  const by = [...Map.groupBy(data ?? [], (e) => e.category)].map(([name, rows]) => ({ name, amount: rows.reduce((a, e) => a + e.amount, 0) })).sort((a, b) => b.amount - a.amount)
  const total = by.reduce((a, c) => a + c.amount, 0)
  const rows = data?.filter((e) => !only || e.category === only)
  return (
    <>
      <PageHead title="Expenses" hint="What the restaurant spends, apart from stock purchases">
        {can(user, 'reports') && <a href={`/api/report/expenses-daily?from=${range.from}&to=${range.to}`} className={buttonVariants({ variant: 'outline' })}>Daily Excel</a>}
        {can(user, 'reports') && <a href={`/api/report/expenses-monthly?from=${range.from}&to=${range.to}`} className={buttonVariants({ variant: 'outline' })}>Monthly Excel</a>}
        {!cloud && <Button onClick={() => setAdding(true)}><Plus /> Add expense</Button>}
      </PageHead>
      <div className="grid items-start gap-3 lg:grid-cols-[1fr_20rem]">
        <Card className="min-w-0">
          <CardTitle title={only || 'All expenses'} hint={data ? `${rupees(only ? (by.find((c) => c.name === only)?.amount ?? 0) : total)} in this period` : undefined}>
            <div className="flex flex-wrap justify-end gap-2">
              <Input type="date" aria-label="From" className="w-40" value={range.from} onChange={(e) => e.target.value && setRange({ ...range, from: e.target.value })} />
              <Input type="date" aria-label="To" className="w-40" value={range.to} onChange={(e) => e.target.value && setRange({ ...range, to: e.target.value })} />
            </div>
          </CardTitle>
          {error ? <Empty title="Could not load the expenses">{error}</Empty> : !rows ? <Loading /> : !rows.length ? <Empty title="No expenses in this period">Record gas, rent, salaries and small purchases here.</Empty> : (
            <div className="overflow-x-auto"><table className="w-full min-w-[36rem] text-sm">
              <thead><tr className="border-b">{['Date', 'Category', 'What', 'Paid to', 'Paid by', 'Recorded by'].map((h) => <th key={h} className={th}>{h}</th>)}<th className={`${th} text-right`}>Amount</th><th /></tr></thead>
              <tbody>{rows.map((e) => (
                <tr key={e.id} className="border-b last:border-0">
                  <td className={`${td} num whitespace-nowrap`}>{e.date}</td><td className={`${td} font-bold`}>{e.category}</td>
                  <td className={td}>{e.note} {e.receipt && <a href={`/api/images/${e.receipt}`} target="_blank" className="inline-flex items-center gap-1 font-semibold underline"><Paperclip className="size-3.5" /> Receipt</a>}</td>
                  <td className={td}>{e.vendor}</td><td className={td}>{label(e.method)}{e.fromDrawer && ', from drawer'}</td><td className={td}>{e.userName}</td>
                  <td className={`${td} num text-right font-bold`}>{money(e.amount)}</td>
                  <td className="w-12">{!cloud && can(user, 'expenses.void') && <button aria-label={`Remove ${e.category} ${money(e.amount)}`} disabled={busy} className="grid size-9 place-items-center rounded-full hover:bg-danger-soft hover:text-danger" onClick={() => window.confirm(`Remove this ${e.category} expense of ${rupees(e.amount)}?`) && submit(() => call('expenses.void', { id: e.id }), 'Expense removed').then(reload)}><Trash2 className="size-4" /></button>}</td>
                </tr>
              ))}</tbody>
            </table></div>
          )}
        </Card>
        <div className="space-y-3">
        <Card>
          <CardTitle title="Regular expenses" hint="Rent, internet, licences. Booked when you say they are paid.">{!cloud && <Button size="sm" variant="outline" onClick={() => setRegular('new')}><Plus /> Add</Button>}</CardTitle>
          {!recurring.data?.length ? <p className="text-sm text-muted-foreground">None yet.</p> : (
            <ul className="divide-y text-sm">{recurring.data.map((r) => (
              <li key={r.id} className="flex items-center gap-2 py-2.5">
                <span className="min-w-0 flex-1"><b className="block truncate">{r.category}{r.vendor && `, ${r.vendor}`}</b><span className={cn('num flex items-center gap-1', r.due ? 'font-bold text-warning' : 'text-muted-foreground')}>{r.due && <CalendarClock className="size-3.5" />}{r.due ? 'Due' : 'Next'} {r.nextDate}, {rupees(r.amount)}</span></span>
                {!cloud && r.due && <Button size="sm" onClick={() => setPaying(r)}>Pay</Button>}
                {!cloud && <button aria-label={`Edit ${r.category}`} className="grid size-9 place-items-center rounded-full hover:bg-muted" onClick={() => setRegular(r)}><Pencil className="size-4" /></button>}
              </li>
            ))}</ul>
          )}
        </Card>
        <Card>
          <CardTitle title="By category" hint="Tap one to see only that" />
          {!by.length ? <p className="text-sm text-muted-foreground">Nothing yet.</p> : (
            <ul className="space-y-1">{by.map((c) => (
              <li key={c.name}><button aria-pressed={only === c.name} onClick={() => setOnly(only === c.name ? '' : c.name)} className={cn('w-full rounded-xl px-3 py-2 text-left text-sm hover:bg-muted aria-pressed:bg-muted')}>
                <span className="flex justify-between gap-2"><b>{c.name}</b><span className="num font-semibold">{rupees(c.amount)}</span></span>
                <span className="mt-1.5 block h-1.5 rounded-full bg-border"><span className="block h-full rounded-full bg-lavender" style={{ width: `${(c.amount / by[0].amount) * 100}%` }} /></span>
              </button></li>
            ))}</ul>
          )}
        </Card>
        </div>
      </div>
      {regular && <RegularForm x={regular === 'new' ? null : regular} today={today} categories={categories} onClose={() => setRegular(null)} onDone={() => (setRegular(null), void recurring.reload())} />}
      {paying && <PayRegular x={paying} shiftOpen={!!register.data?.open} onClose={() => setPaying(null)} onDone={() => (setPaying(null), void recurring.reload(), void reload())} />}
      {adding && <ExpenseForm today={today} categories={categories} shiftOpen={!!register.data?.open} onClose={() => setAdding(false)} onDone={() => (setAdding(false), void reload())} />}
    </>
  )
}

function ExpenseForm({ today, categories, shiftOpen, onClose, onDone }: { onClose: () => void; onDone: () => void } & { today: string; categories: string[]; shiftOpen: boolean }) {
  const { methods } = useMethods()
  const [x, setX] = useState({ date: today, category: categories[0], note: '', vendor: '', method: 'cash', fromDrawer: shiftOpen, receipt: null as string | null })
  const file = useRef<HTMLInputElement>(null)
  const [amount, setAmount] = useState<number | null>(null)
  const { busy, submit } = useSubmit()
  const drawer = x.method === 'cash' && x.fromDrawer
  return (
    <Dialog open onClose={onClose} title="Add expense">
      <form className="space-y-4 overflow-y-auto p-6" onSubmit={async (e) => (e.preventDefault(), (await submit(() => call('expenses.add', { ...x, amount: amount ?? 0 }), 'Expense saved')) && onDone())}>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Amount"><MoneyInput autoFocus value={amount} onChange={setAmount} /></Field>
          <Field label="Category"><Select value={x.category} onChange={(e) => setX({ ...x, category: e.target.value })}>{categories.map((c) => <option key={c}>{c}</option>)}</Select></Field>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="What was it"><Input value={x.note} maxLength={200} onChange={(e) => setX({ ...x, note: e.target.value })} /></Field>
          <Field label="Paid to (optional)"><Input value={x.vendor} maxLength={60} onChange={(e) => setX({ ...x, vendor: e.target.value })} /></Field>
        </div>
        <Segmented label="Paid by" value={x.method} onChange={(method) => setX({ ...x, method })} options={methods.map((m) => ({ value: m.id, label: m.label }))} />
        {x.method === 'cash' && shiftOpen && <Toggle label="Taken from the cash drawer" hint="Lowers the cash expected at closing" checked={x.fromDrawer} onChange={(fromDrawer) => setX({ ...x, fromDrawer })} />}
        {!drawer && <Field label="Date"><Input type="date" max={today} value={x.date} onChange={(e) => setX({ ...x, date: e.target.value })} /></Field>}
        <div className="flex items-center gap-3">
          <input ref={file} type="file" accept="image/*" capture="environment" className="hidden" onChange={(e) => {
            const f = e.target.files?.[0]
            if (f) void submit(async () => setX({ ...x, receipt: (await uploadPhoto(f, 1600)).split('/').at(-1)! }))
          }} />
          <Button variant="outline" disabled={busy} onClick={() => file.current?.click()}><Paperclip /> {x.receipt ? 'Change the receipt photo' : 'Add a photo of the receipt'}</Button>
          {x.receipt && <img src={`/api/images/${x.receipt}`} alt="Receipt" className="h-14 rounded-lg border" />}
        </div>
        <Button type="submit" className="w-full" disabled={busy || !amount}>Save expense</Button>
      </form>
    </Dialog>
  )
}

type Regular = OutputOf<'recurring.list'>[number]
const EVERY = { week: 'Every week', month: 'Every month', year: 'Every year' }
function RegularForm({ x: old, today, categories, onClose, onDone }: { x: Regular | null; today: string; categories: string[]; onClose: () => void; onDone: () => void }) {
  const { methods } = useMethods()
  const [x, setX] = useState({ category: old?.category ?? categories[0], vendor: old?.vendor ?? '', note: old?.note ?? '', method: old?.method ?? 'cash', every: (old?.every ?? 'month') as keyof typeof EVERY, nextDate: old?.nextDate ?? today })
  const [amount, setAmount] = useState<number | null>(old?.amount ?? null)
  const { busy, submit } = useSubmit()
  const save = async (active: boolean) => (await submit(() => call('recurring.save', { id: old?.id ?? null, ...x, amount: amount ?? 0, active }), active ? 'Saved' : 'Removed')) && onDone()
  return (
    <Dialog open onClose={onClose} title={old ? 'Edit regular expense' : 'Add regular expense'}>
      <form className="space-y-4 overflow-y-auto p-6" onSubmit={(e) => (e.preventDefault(), void save(true))}>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Amount" hint="Can be changed each time"><MoneyInput autoFocus value={amount} onChange={setAmount} /></Field>
          <Field label="Category"><Select value={x.category} onChange={(e) => setX({ ...x, category: e.target.value })}>{[...new Set([...categories, x.category])].map((c) => <option key={c}>{c}</option>)}</Select></Field>
          <Field label="Paid to (optional)"><Input value={x.vendor} maxLength={60} onChange={(e) => setX({ ...x, vendor: e.target.value })} /></Field>
          <Field label="Note (optional)"><Input value={x.note} maxLength={150} onChange={(e) => setX({ ...x, note: e.target.value })} /></Field>
          <Field label="How often"><Select value={x.every} onChange={(e) => setX({ ...x, every: e.target.value as keyof typeof EVERY })}>{Object.entries(EVERY).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</Select></Field>
          <Field label="Next due"><Input type="date" required value={x.nextDate} onChange={(e) => setX({ ...x, nextDate: e.target.value })} /></Field>
        </div>
        <Segmented label="Usually paid by" value={x.method} onChange={(method) => setX({ ...x, method })} options={methods.map((m) => ({ value: m.id, label: m.label }))} />
        <div className="flex gap-2">{old && <Button variant="danger-outline" disabled={busy} onClick={() => void save(false)}>Remove</Button>}<Button type="submit" className="flex-1" disabled={busy || !amount}>Save</Button></div>
      </form>
    </Dialog>
  )
}
function PayRegular({ x, shiftOpen, onClose, onDone }: { x: Regular; shiftOpen: boolean; onClose: () => void; onDone: () => void }) {
  const { methods } = useMethods()
  const [amount, setAmount] = useState<number | null>(x.amount)
  const [method, setMethod] = useState(x.method)
  const [drawer, setDrawer] = useState(shiftOpen)
  const { busy, submit } = useSubmit()
  const save = async (paid: boolean) => (await submit(() => call('recurring.settle', { id: x.id, due: x.nextDate, paid, amount: amount ?? x.amount, method, fromDrawer: method === 'cash' && drawer && shiftOpen }), paid ? 'Expense saved' : 'Skipped this time')) && onDone()
  return (
    <Dialog open onClose={onClose} title={`${x.category}, due ${x.nextDate}`} className="sm:max-w-md">
      <form className="space-y-4 p-6" onSubmit={(e) => (e.preventDefault(), void save(true))}>
        <Field label="Amount paid"><MoneyInput autoFocus value={amount} onChange={setAmount} /></Field>
        <Segmented label="Paid by" value={method} onChange={setMethod} options={methods.map((m) => ({ value: m.id, label: m.label }))} />
        {method === 'cash' && shiftOpen && <Toggle label="Taken from the cash drawer" hint="Lowers the cash expected at closing" checked={drawer} onChange={setDrawer} />}
        <div className="flex gap-2"><Button variant="outline" disabled={busy} onClick={() => void save(false)}>Not this time</Button><Button type="submit" className="flex-1" disabled={busy || !amount}>It is paid</Button></div>
      </form>
    </Dialog>
  )
}

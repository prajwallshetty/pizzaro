'use client'
import { ArrowDownToLine, ArrowUpFromLine, Lock, Plus, Printer, Trash2, Unlock } from 'lucide-react'
import { useState } from 'react'
import { call } from '@/lib/client'
import { can } from '@/lib/perms'
import { money, rupees } from '@/lib/pricing'
import type { CurrentShift } from '@/lib/server/register'
import { PAY_LABEL, PAY_METHODS, type PayMethod } from '@/lib/types'
import { cn } from '@/lib/utils'
import { useAction, useSubmit } from './hooks'
import { Button } from './ui/button'
import { Badge, Card, CardTitle, Empty, Loading, PageHead, td, th } from './ui/card'
import { Dialog } from './ui/dialog'
import { Field, Input, MoneyInput, Segmented, Select, Toggle } from './ui/form'
import { useUser } from './user'

export const Diff = ({ v }: { v: number }) => <Badge tone={v === 0 ? 'good' : v < 0 ? 'bad' : 'warn'} className="num">{v === 0 ? 'Exact' : `${rupees(Math.abs(v))} ${v < 0 ? 'short' : 'over'}`}</Badge>

export function Register({ today, monthStart, categories, cloud }: { today: string; monthStart: string; categories: string[]; cloud: boolean }) {
  const user = useUser()
  const { data, error, reload } = useAction('register.get', {}, 15_000)
  const [range, setRange] = useState({ from: monthStart, to: today })
  const expenses = useAction('expenses.list', range)
  const [open, setOpen] = useState<null | 'open' | 'in' | 'out' | 'close' | 'expense'>(null)
  const { busy, submit } = useSubmit()
  const done = () => (setOpen(null), void reload(), void expenses.reload())
  if (!data) return error ? <Empty title="Could not load the register">{error}</Empty> : <Loading />
  const c = data.current
  return (
    <>
      <PageHead title="Cash register" hint={c ? `Open since ${c.openedWhen}, by ${c.openedBy}` : 'Closed. Open it to start billing.'}>
        {!cloud && (c ? (
          <>
            <Button variant="outline" onClick={() => setOpen('in')}><ArrowDownToLine /> Cash in</Button>
            <Button variant="outline" onClick={() => setOpen('out')}><ArrowUpFromLine /> Cash out</Button>
            <Button onClick={() => setOpen('close')}><Lock /> Close register</Button>
          </>
        ) : <Button onClick={() => setOpen('open')}><Unlock /> Open register</Button>)}
      </PageHead>
      <div className="space-y-3">
        {c && (
          <div className="grid gap-3 lg:grid-cols-3">
            <section className="rounded-card bg-gradient-to-br from-[#cfc6ff] via-[#f3d3e6] to-[#ffc3a3] p-6">
              <p className="font-bold">Cash that should be in the drawer</p>
              <p className="num mt-3 text-5xl font-extrabold tracking-tight">{rupees(c.summary.expectedCash)}</p>
              <p className="num mt-3 text-sm">{c.summary.bills} bills, {rupees(c.summary.sales)} in this shift</p>
            </section>
            <Card>
              <CardTitle title="How it adds up" />
              <dl className="num space-y-2 text-sm">
                {([['Opening cash', c.openingCash], ['Cash sales', c.summary.payments[0].amount], ['Cash in', c.summary.cashIn], ['Cash out', -c.summary.cashOut], ['Cash expenses', -c.summary.cashExpenses], ['Cash refunds', -c.summary.refunds[0].amount]] as const).map(([l, v]) => <div key={l} className="flex justify-between"><dt className="text-muted-foreground">{l}</dt><dd className="font-bold">{money(v + 0)}</dd></div>)}
              </dl>
            </Card>
            <Card>
              <CardTitle title="Other payments" hint="Check these against the QR and card machine" />
              <dl className="num space-y-2 text-sm">
                {c.summary.payments.slice(1).map((p, i) => <div key={p.method} className="flex justify-between"><dt className="text-muted-foreground">{PAY_LABEL[p.method]}</dt><dd className="font-bold">{money(p.amount)}{c.summary.refunds[i + 1].amount > 0 && ` (${money(c.summary.refunds[i + 1].amount)} refunded)`}</dd></div>)}
              </dl>
              {c.moves.length > 0 && <ul className="mt-4 max-h-36 space-y-1.5 overflow-y-auto border-t pt-3 text-sm">{c.moves.map((m) => <li key={m.id} className="flex justify-between gap-3"><span>{m.reason} <span className="text-muted-foreground">{m.userName}</span></span><b className="num">{money(m.amount)}</b></li>)}</ul>}
            </Card>
          </div>
        )}
        <Card>
          <CardTitle title="Expenses" hint={expenses.data ? `${rupees(expenses.data.reduce((a, e) => a + e.amount, 0))} in this period` : undefined}>
            <div className="flex flex-wrap justify-end gap-2">
              <Input type="date" aria-label="From" className="w-40" value={range.from} onChange={(e) => e.target.value && setRange({ ...range, from: e.target.value })} />
              <Input type="date" aria-label="To" className="w-40" value={range.to} onChange={(e) => e.target.value && setRange({ ...range, to: e.target.value })} />
              {!cloud && <Button onClick={() => setOpen('expense')}><Plus /> Add expense</Button>}
            </div>
          </CardTitle>
          {!expenses.data?.length ? <Empty title="No expenses in this period">Record gas, rent, salaries and small purchases here.</Empty> : (
            <div className="overflow-x-auto"><table className="w-full min-w-[36rem] text-sm">
              <thead><tr className="border-b">{['Date', 'Category', 'Note', 'Paid by', 'Recorded by'].map((h) => <th key={h} className={th}>{h}</th>)}<th className={`${th} text-right`}>Amount</th><th /></tr></thead>
              <tbody>{expenses.data.map((e) => (
                <tr key={e.id} className="border-b last:border-0">
                  <td className={`${td} num`}>{e.date}</td><td className={`${td} font-bold`}>{e.category}</td><td className={td}>{e.note}</td><td className={td}>{PAY_LABEL[e.method]}{e.fromDrawer && ', from drawer'}</td><td className={td}>{e.userName}</td>
                  <td className={`${td} num text-right font-bold`}>{money(e.amount)}</td>
                  <td className="w-12">{!cloud && can(user.role, 'expenses.void') && <button aria-label={`Remove ${e.category} ${money(e.amount)}`} disabled={busy} className="grid size-9 place-items-center rounded-full hover:bg-danger-soft hover:text-danger" onClick={() => window.confirm(`Remove this ${e.category} expense of ${rupees(e.amount)}?`) && submit(() => call('expenses.void', { id: e.id }), 'Expense removed').then(done)}><Trash2 className="size-4" /></button>}</td>
                </tr>
              ))}</tbody>
            </table></div>
          )}
        </Card>
        <Card>
          <CardTitle title="Past shifts" />
          {!data.past.length ? <Empty title="No closed shifts yet" /> : (
            <div className="overflow-x-auto"><table className="num w-full min-w-[40rem] text-sm">
              <thead><tr className="border-b">{['Opened', 'Closed', 'By', 'Sales', 'Expected cash', 'Counted', 'Difference', ''].map((h) => <th key={h} className={th}>{h}</th>)}</tr></thead>
              <tbody>{data.past.map((s) => (
                <tr key={s.id} className="border-b last:border-0" title={s.note}>
                  <td className={td}>{s.opened}</td><td className={td}>{s.closed}</td><td className={td}>{s.closedBy}</td><td className={td}>{money(s.sales)}</td><td className={td}>{money(s.expected)}</td><td className={td}>{money(s.counted)}</td><td className={td}><Diff v={s.counted - s.expected} /></td>
                  <td>{!cloud && <button aria-label="Print shift report" title="Print shift report" className="grid size-9 place-items-center rounded-full hover:bg-muted" onClick={() => submit(() => call('register.print', { id: s.id }), 'Sent to the printer')}><Printer className="size-4" /></button>}</td>
                </tr>
              ))}</tbody>
            </table></div>
          )}
        </Card>
      </div>
      {open === 'open' && <OpenForm suggest={data.lastCounted} onClose={() => setOpen(null)} onDone={done} />}
      {(open === 'in' || open === 'out') && <MoveForm out={open === 'out'} onClose={() => setOpen(null)} onDone={done} />}
      {open === 'close' && c && <CloseForm c={c} onClose={() => setOpen(null)} onDone={done} />}
      {open === 'expense' && <ExpenseForm today={today} categories={categories} shiftOpen={!!c} onClose={() => setOpen(null)} onDone={done} />}
    </>
  )
}

type FormProps = { onClose: () => void; onDone: () => void }
function OpenForm({ suggest, onClose, onDone }: FormProps & { suggest: number | null }) {
  const [cash, setCash] = useState<number | null>(suggest)
  const { busy, submit } = useSubmit()
  return (
    <Dialog open onClose={onClose} title="Open the register" className="sm:max-w-sm">
      <form className="space-y-4 p-6" onSubmit={async (e) => (e.preventDefault(), (await submit(() => call('register.open', { openingCash: cash ?? 0 }), 'Register opened')) && onDone())}>
        <Field label="Cash in the drawer now" hint={suggest !== null ? `${rupees(suggest)} was counted when the last shift closed` : 'Count it. This is the opening balance.'}><MoneyInput autoFocus value={cash} onChange={setCash} placeholder="0" /></Field>
        <Button type="submit" className="w-full" disabled={busy}>Open register</Button>
      </form>
    </Dialog>
  )
}
function MoveForm({ out, onClose, onDone }: FormProps & { out: boolean }) {
  const [amount, setAmount] = useState<number | null>(null)
  const [reason, setReason] = useState('')
  const { busy, submit } = useSubmit()
  return (
    <Dialog open onClose={onClose} title={out ? 'Take cash out' : 'Put cash in'} className="sm:max-w-sm">
      <form className="space-y-4 p-6" onSubmit={async (e) => (e.preventDefault(), (await submit(() => call('register.move', { amount: amount ?? 0, out, reason }), out ? 'Cash out saved' : 'Cash in saved')) && onDone())}>
        <Field label="Amount"><MoneyInput autoFocus value={amount} onChange={setAmount} /></Field>
        <Field label="What for" hint={out ? 'For example: to the bank. Use Add expense for things you bought.' : 'For example: change from the bank'}><Input value={reason} maxLength={100} onChange={(e) => setReason(e.target.value)} /></Field>
        <Button type="submit" className="w-full" disabled={busy || !amount || reason.trim().length < 3}>Save</Button>
      </form>
    </Dialog>
  )
}
function CloseForm({ c, onClose, onDone }: FormProps & { c: CurrentShift }) {
  const [notes, setNotes] = useState<Record<number, number>>({})
  const [typed, setTyped] = useState<number | null>(null)
  const [note, setNote] = useState('')
  const { busy, submit } = useSubmit()
  const byNotes = Object.entries(notes).reduce((a, [v, n]) => a + Number(v) * n * 100, 0)
  const counted = typed ?? (Object.values(notes).some(Boolean) ? byNotes : null)
  const diff = counted === null ? null : counted - c.summary.expectedCash
  return (
    <Dialog open onClose={onClose} title="Close the register">
      <form className="space-y-4 overflow-y-auto p-6" onSubmit={async (e) => (e.preventDefault(), (await submit(() => call('register.close', { countedCash: counted ?? 0, note }), 'Register closed')) && onDone())}>
        <p className="text-muted-foreground">Count the notes, or type the total.</p>
        <div className="grid grid-cols-3 gap-2 sm:grid-cols-4">
          {[500, 200, 100, 50, 20, 10, 5, 1].map((v) => (
            <label key={v} className="text-sm font-semibold">₹{v}<Input inputMode="numeric" className="num mt-1" value={notes[v] || ''} placeholder="0" onChange={(e) => (setTyped(null), setNotes({ ...notes, [v]: Math.min(99999, Number(e.target.value.replace(/\D/g, ''))) }))} /></label>
          ))}
        </div>
        <Field label="Cash counted"><MoneyInput value={counted} onChange={(v) => (setTyped(v), v === null && setNotes({}))} /></Field>
        {diff !== null && <p className="flex items-center justify-between rounded-2xl bg-muted px-4 py-3"><span>Expected {rupees(c.summary.expectedCash)}</span><Diff v={diff} /></p>}
        {!!diff && <Field label="Why is there a difference?"><Input value={note} maxLength={200} onChange={(e) => setNote(e.target.value)} /></Field>}
        <Button type="submit" size="lg" className="w-full" disabled={busy || counted === null}>Close and print report</Button>
        <p className={cn('text-center text-sm text-muted-foreground')}>Bills from this shift can no longer be cancelled afterwards, only refunded.</p>
      </form>
    </Dialog>
  )
}
function ExpenseForm({ today, categories, shiftOpen, onClose, onDone }: FormProps & { today: string; categories: string[]; shiftOpen: boolean }) {
  const [x, setX] = useState({ date: today, category: categories[0], note: '', method: 'cash' as PayMethod, fromDrawer: shiftOpen })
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
        <Field label="Note"><Input value={x.note} maxLength={200} onChange={(e) => setX({ ...x, note: e.target.value })} /></Field>
        <Segmented label="Paid by" value={x.method} onChange={(method) => setX({ ...x, method })} options={PAY_METHODS.map((value) => ({ value, label: PAY_LABEL[value] }))} />
        {x.method === 'cash' && shiftOpen && <Toggle label="Taken from the cash drawer" hint="Lowers the cash expected at closing" checked={x.fromDrawer} onChange={(fromDrawer) => setX({ ...x, fromDrawer })} />}
        {!drawer && <Field label="Date"><Input type="date" max={today} value={x.date} onChange={(e) => setX({ ...x, date: e.target.value })} /></Field>}
        <Button type="submit" className="w-full" disabled={busy || !amount}>Save expense</Button>
      </form>
    </Dialog>
  )
}

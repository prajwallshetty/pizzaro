'use client'
import { ArrowDownToLine, ArrowUpFromLine, HandCoins, Lock, Printer, Unlock } from 'lucide-react'
import { useState } from 'react'
import { call } from '@/lib/client'
import { money, rupees } from '@/lib/pricing'
import type { CurrentShift } from '@/lib/server/register'
import { cn } from '@/lib/utils'
import { useAction, useSubmit } from './hooks'
import { Button } from './ui/button'
import { Badge, Card, CardTitle, Empty, Loading, PageHead, td, th } from './ui/card'
import { Dialog } from './ui/dialog'
import { Field, Input, MoneyInput, Segmented } from './ui/form'
import { useMethods, useUser } from './user'
import { can } from '@/lib/perms'

export const Diff = ({ v }: { v: number }) => <Badge tone={v === 0 ? 'good' : v < 0 ? 'bad' : 'warn'} className="num">{v === 0 ? 'Exact' : `${rupees(Math.abs(v))} ${v < 0 ? 'short' : 'over'}`}</Badge>

export function Register({ cloud }: { cloud: boolean }) {
  const user = useUser()
  const { data, error, reload } = useAction('register.get', {}, 15_000)
  const { label } = useMethods()
  const [open, setOpen] = useState<null | 'open' | 'in' | 'out' | 'take' | 'close'>(null)
  const { busy, submit } = useSubmit()
  const done = () => (setOpen(null), void reload())
  if (!data) return error ? <Empty title="Could not load the register">{error}</Empty> : <Loading />
  const c = data.current
  return (
    <>
      <PageHead title="Cash register" hint={c ? `Open since ${c.openedWhen}, by ${c.openedBy}` : 'Closed. Open it to start billing.'}>
        {!cloud && (c ? (
          <>
            <Button variant="outline" onClick={() => setOpen('in')}><ArrowDownToLine /> Cash in</Button>
            <Button variant="outline" onClick={() => setOpen('out')}><ArrowUpFromLine /> Cash out</Button>
            <Button variant="outline" onClick={() => setOpen('take')}><HandCoins /> Withdraw</Button>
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
                {([['Opening cash', c.openingCash], ['Cash sales', cash(c.summary.payments)], ['Cash in', c.summary.cashIn], ['Cash out', -c.summary.cashOut], ['Withdrawn', -(c.summary.withdrawn ?? 0)], ['Cash expenses', -c.summary.cashExpenses], ['Cash refunds', -cash(c.summary.refunds)], ['Dues received', c.summary.duesIn ?? 0], ['Suppliers and staff paid', -(c.summary.partiesOut ?? 0)]] as const).filter(([l, v]) => v || !['Dues received', 'Suppliers and staff paid'].includes(l)).map(([l, v]) => <div key={l} className="flex justify-between"><dt className="text-muted-foreground">{l}</dt><dd className="font-bold">{money(v + 0)}</dd></div>)}
              </dl>
            </Card>
            <Card>
              <CardTitle title="Other payments" hint="Check these against the QR and card machine" />
              <dl className="num space-y-2 text-sm">
                {c.summary.payments.filter((p) => p.method !== 'cash').map((p) => { const back = c.summary.refunds.find((r) => r.method === p.method)?.amount ?? 0; return <div key={p.method} className="flex justify-between"><dt className="text-muted-foreground">{label(p.method)}</dt><dd className="font-bold">{money(p.amount)}{back > 0 && ` (${money(back)} refunded)`}</dd></div> })}
              </dl>
              {c.moves.length > 0 && <ul className="mt-4 max-h-36 space-y-1.5 overflow-y-auto border-t pt-3 text-sm">{c.moves.map((m) => <li key={m.id} className="flex justify-between gap-3"><span>{m.reason} <span className="text-muted-foreground">{m.userName}</span></span><b className="num">{money(m.amount)}</b></li>)}</ul>}
            </Card>
          </div>
        )}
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
        {can(user, 'reports') && <Days cloud={cloud} />}
      </div>
      {open === 'open' && <OpenForm suggest={data.lastCounted} onClose={() => setOpen(null)} onDone={done} />}
      {(open === 'in' || open === 'out' || open === 'take') && <MoveForm kind={open} onClose={() => setOpen(null)} onDone={done} />}
      {open === 'close' && c && <CloseForm c={c} onClose={() => setOpen(null)} onDone={done} />}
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
function MoveForm({ kind, onClose, onDone }: FormProps & { kind: 'in' | 'out' | 'take' }) {
  const [amount, setAmount] = useState<number | null>(null)
  const [party, setParty] = useState<'owner' | 'bank' | 'other'>(kind === 'take' ? 'owner' : 'other')
  const [typed, setReason] = useState('')
  const reason = typed || (party === 'other' ? '' : { in: { owner: 'From the owner', bank: 'From the bank' }, out: { owner: 'To the owner', bank: 'To the bank' }, take: { owner: 'To the owner', bank: 'To the bank' } }[kind][party])
  const { busy, submit } = useSubmit()
  return (
    <Dialog open onClose={onClose} title={{ in: 'Put cash in', out: 'Take cash out', take: 'Withdraw cash' }[kind]} className="sm:max-w-sm">
      <form className="space-y-4 p-6" onSubmit={async (e) => (e.preventDefault(), (await submit(() => call('register.move', { amount: amount ?? 0, out: kind !== 'in', withdrawal: kind === 'take', party, reason }), { in: 'Cash in saved', out: 'Cash out saved', take: 'Withdrawal saved' }[kind])) && onDone())}>
        <Field label="Amount"><MoneyInput autoFocus value={amount} onChange={setAmount} /></Field>
        <Segmented label={kind === 'in' ? 'Where it comes from' : 'Where it goes'} value={party} onChange={setParty} options={[{ value: 'owner', label: 'Owner' }, { value: 'bank', label: 'Bank' }, ...(kind === 'take' ? [] : [{ value: 'other' as const, label: 'Something else' }])]} />
        <Field label={kind === 'take' ? 'Note (optional)' : 'What for'} hint={{ in: 'For example: change from the bank', out: 'For example: change for the delivery rider. Things you buy belong under Expenses.', take: 'For example: who took it, or the deposit slip' }[kind]}><Input value={typed} maxLength={100} onChange={(e) => setReason(e.target.value)} /></Field>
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

const cash = (rows: { method: string; amount: number }[]) => rows.find((r) => r.method === 'cash')?.amount ?? 0

/** One report per business day, made by itself when the day is over. */
function Days({ cloud }: { cloud: boolean }) {
  const { data } = useAction('days.list', {})
  const [open, setOpen] = useState<string | null>(null)
  const { busy, submit } = useSubmit()
  return (
    <Card>
      <CardTitle title="Day reports" hint="Made automatically after closing time, over all shifts of the day" />
      {!data ? <Loading /> : !data.length ? <Empty title="No day has ended yet">The first report appears after the first full day.</Empty> : (
        <div className="overflow-x-auto"><table className="num w-full min-w-[36rem] text-sm">
          <thead><tr className="border-b">{['Day', 'Bills', 'Sales', 'After refunds', 'Cash difference', ''].map((h) => <th key={h} className={th}>{h}</th>)}</tr></thead>
          <tbody>{data.map((d) => (
            <tr key={d.date} className="border-b last:border-0">
              <td className={td}><button className="font-bold underline" onClick={() => setOpen(d.date)}>{d.date}</button></td><td className={td}>{d.bills}</td><td className={td}>{money(d.sales)}</td><td className={td}>{money(d.net)}</td><td className={td}><Diff v={d.difference} /></td>
              <td>{!cloud && <button aria-label={`Print the report of ${d.date}`} disabled={busy} className="grid size-9 place-items-center rounded-full hover:bg-muted" onClick={() => submit(() => call('days.print', { date: d.date }), 'Sent to the printer')}><Printer className="size-4" /></button>}</td>
            </tr>
          ))}</tbody>
        </table></div>
      )}
      {open && <DayDialog date={open} onClose={() => setOpen(null)} />}
    </Card>
  )
}
function DayDialog({ date, onClose }: { date: string; onClose: () => void }) {
  const { data: d } = useAction('days.get', { date })
  const { label } = useMethods()
  const list = (title: string, rows: [string, string][]) => rows.length > 0 && (
    <section><h3 className="mb-1.5 text-sm font-bold">{title}</h3><dl className="num space-y-1 text-sm">{rows.map(([l, v]) => <div key={l} className="flex justify-between gap-3"><dt className="text-muted-foreground">{l}</dt><dd className="font-semibold">{v}</dd></div>)}</dl></section>
  )
  return (
    <Dialog open onClose={onClose} title={`Day report, ${date}`} className="sm:max-w-3xl">
      {!d ? <Loading /> : (
        <div className="grid items-start gap-6 overflow-y-auto p-6 sm:grid-cols-2">
          {list('Sales', [['Bills', String(d.bills)], ['Before discount', money(d.gross)], ['Discounts', money(-d.discount)], ['Taxable', money(d.taxable)], ['CGST', money(d.cgst)], ['SGST', money(d.sgst)], ['Total', money(d.sales)], ['Refunded', money(-d.refunded)], ['After refunds', money(d.net)], ['Average bill', money(d.average)]])}
          {list('Payments', d.payments.map((p) => [label(p.method), money(p.amount) + (p.refunded ? ` (${money(p.refunded)} back)` : '')]))}
          {list('Categories', d.categories.map((c) => [`${c.name}, ${c.count}`, money(c.amount)]))}
          {list('Best sellers', d.top.map((c) => [`${c.name}, ${c.count}`, money(c.amount)]))}
          {list('Cashiers', d.cashiers.map((c) => [`${c.name}, ${c.count} bills`, money(c.amount)]))}
          {list('Order types', d.types.map((c) => [`${c.name}, ${c.count} bills`, money(c.amount)]))}
          {list('Expenses', d.expenses.map((e) => [e.category, money(e.amount)]))}
          {list('Other money', (d.parties ?? []).map((p) => [p.label, money(p.amount)]))}
          {d.outstanding && list('Still to be paid', [[`From this day, ${d.outstanding.today.count}`, money(d.outstanding.today.amount)], [`All open bills, ${d.outstanding.all.count}`, money(d.outstanding.all.amount)], ...d.outstanding.collected.map((c): [string, string] => [`Collected, ${label(c.method)}`, money(c.amount)])])}
          {list('Cancelled and given away', [[`Cancelled, ${d.cancelled.count}`, money(d.cancelled.amount)], ['Complimentary, worth', money(d.free)]])}
          {list('Shifts', d.shifts.map((s) => [`${s.opened} to ${s.closed ?? 'open'}, ${s.by}`, s.counted === null ? 'Not counted' : `${money(s.counted)} of ${money(s.expected)}`]))}
        </div>
      )}
    </Dialog>
  )
}

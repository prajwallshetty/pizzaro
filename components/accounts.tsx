'use client'
import { BookOpenText, Landmark, Pencil, Plus, Search, Trash2, Undo2 } from 'lucide-react'
import Link from 'next/link'
import { useState } from 'react'
import { call, newRef } from '@/lib/client'
import { can } from '@/lib/perms'
import { money, rupees } from '@/lib/pricing'
import type { OutputOf } from '@/lib/server/actions'
import { addDays, dayLabel } from '@/lib/time'
import { cn } from '@/lib/utils'
import { Bars } from './charts'
import { useAction, useDebounced, useSubmit } from './hooks'
import { PaymentForm, PaymentHistory } from './payments'
import { Button, buttonVariants } from './ui/button'
import { Badge, Card, CardTitle, Empty, Loading, PageHead, td, th } from './ui/card'
import { Dialog } from './ui/dialog'
import { Field, Input, MoneyInput, Segmented, Select, Toggle } from './ui/form'
import { useUser } from './user'

type Tab = 'overview' | 'open' | 'bank' | 'journal' | 'ledger' | 'accounts'
type Range = { from: string; to: string }
type Account = OutputOf<'accounts.list'>[number]
type Person = OutputOf<'accounts.open'>['people'][number]
const KIND: Record<string, string> = { asset: 'Asset', liability: 'Liability', equity: 'Equity', income: 'Income', expense: 'Expense' }
const signed = (v: number) => (v < 0 ? `-${rupees(-v)}` : rupees(v))

export function Accounts({ today, lockedUntil, cloud }: { today: string; lockedUntil: string; cloud: boolean }) {
  const [tab, setTab] = useState<Tab>('overview')
  const [range, setRange] = useState<Range>({ from: `${today.slice(0, 7)}-01`, to: today })
  const [account, setAccount] = useState<number | null>(null)
  const [entry, setEntry] = useState(false)
  const dated = tab === 'overview' || tab === 'journal' || tab === 'ledger'
  const lastEnd = addDays(`${today.slice(0, 7)}-01`, -1)
  const year = Number(today.slice(5, 7)) >= 4 ? today.slice(0, 4) : String(Number(today.slice(0, 4)) - 1)
  const quick = [['Today', today, today], ['This month', `${today.slice(0, 7)}-01`, today], ['Last month', `${lastEnd.slice(0, 7)}-01`, lastEnd], ['This year', `${year}-04-01`, today]] as const
  return (
    <>
      <PageHead title="Accounts" hint="Bills, purchases, expenses and salaries are booked here by themselves">
        <Link href="/reports#pnl" className={buttonVariants({ variant: 'outline' })}><BookOpenText /> Statements and exports</Link>
        {!cloud && <Button onClick={() => setEntry(true)}><Plus /> Journal entry</Button>}
      </PageHead>
      <Segmented label="Section" className="mb-3 w-fit max-w-full bg-background" value={tab} onChange={setTab} options={[{ value: 'overview', label: 'Overview' }, { value: 'open', label: 'Owed' }, { value: 'bank', label: 'Match with bank' }, { value: 'journal', label: 'Journal' }, { value: 'ledger', label: 'Ledgers' }, { value: 'accounts', label: 'Chart of accounts' }]} />
      {dated && (
        <div className="mb-3 flex flex-wrap items-center gap-2">
          {quick.map(([label, from, to]) => <button key={label} aria-pressed={range.from === from && range.to === to} onClick={() => setRange({ from, to })} className="h-11 rounded-full bg-background px-4 text-sm font-bold hover:bg-border/60 aria-pressed:bg-primary aria-pressed:text-white">{label}</button>)}
          <Input type="date" aria-label="From" className="w-40" value={range.from} max={range.to} onChange={(e) => e.target.value && setRange({ ...range, from: e.target.value })} />
          <Input type="date" aria-label="To" className="w-40" value={range.to} min={range.from} onChange={(e) => e.target.value && setRange({ ...range, to: e.target.value })} />
        </div>
      )}
      {tab === 'overview' && <Overview range={range} go={setTab} />}
      {tab === 'open' && <Owed today={today} cloud={cloud} />}
      {tab === 'bank' && <Bank today={today} cloud={cloud} />}
      {tab === 'journal' && <Journal range={range} cloud={cloud} />}
      {tab === 'ledger' && <Ledger range={range} id={account} onPick={setAccount} />}
      {tab === 'accounts' && <Chart cloud={cloud} lockedUntil={lockedUntil} onOpen={(id) => (setAccount(id), setTab('ledger'))} />}
      {entry && <EntryForm today={today} onClose={() => setEntry(false)} />}
    </>
  )
}

function Overview({ range, go }: { range: Range; go: (t: Tab) => void }) {
  const { data: d, error } = useAction('accounts.overview', range, 60_000)
  if (!d) return error ? <Card><Empty title="Could not load the accounts">{error}</Empty></Card> : <Loading />
  const clearing = d.clearing.reduce((a, c) => a + c.balance, 0)
  const Line = ({ l, v, strong }: { l: string; v: number; strong?: boolean }) => <div className={cn('flex justify-between gap-3 py-1.5', strong && 'border-t font-extrabold')}><dt className={strong ? '' : 'text-muted-foreground'}>{l}</dt><dd className="num font-bold">{signed(v)}</dd></div>
  const Tile = ({ label, value, hint, to }: { label: string; value: number; hint?: string; to?: Tab }) => (
    <button disabled={!to} onClick={() => to && go(to)} className="rounded-card bg-background p-5 text-left enabled:hover:bg-lavender-soft/50"><span className="block text-sm text-muted-foreground">{label}</span><span className={cn('num block text-2xl font-extrabold tracking-tight', value < 0 && 'text-danger')}>{signed(value)}</span>{hint && <span className="block text-xs text-muted-foreground">{hint}</span>}</button>
  )
  return (
    <div className="space-y-3">
      {!d.balanced && <p role="alert" className="rounded-2xl bg-danger-soft px-4 py-3 text-danger">The two sides of the balance sheet differ. Please report this.</p>}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Tile label="Total sales" value={d.sales} hint="With GST, before refunds" />
        <Tile label="Net sales" value={d.net} hint="Without GST, after refunds and discounts" />
        <Tile label="Expenses" value={d.expenses} hint="Rent, salaries and other costs" />
        <Tile label="Net profit, estimated" value={d.profit} hint={d.income > 0 && d.profit > 0 ? `${Math.round((d.profit / d.income) * 100)}% of income` : undefined} />
        <Tile label="Cash in hand" value={d.cash} to="ledger" hint="In and outside the drawer" />
        <Tile label="Bank" value={d.bank} to="bank" />
        <Tile label="UPI and card on the way" value={clearing} to="bank" hint="Not matched with the bank yet" />
        <Tile label="UPI collected" value={d.upi} hint="In this period" />
        <Tile label="Customers owe" value={d.receivable} to="open" />
        <Tile label="Owed to suppliers" value={d.payable} to="open" />
        <Tile label="Salaries to pay" value={d.salariesDue} to="open" />
        <Tile label="GST balance" value={d.gstDue} hint="Collected, less paid on purchases" />
      </div>
      <div className="grid items-start gap-3 lg:grid-cols-[1.4fr_1fr]">
        <Card className="min-w-0"><CardTitle title="Income per day" hint="Without GST. Costs and profit show when you point at a day." />
          <Bars caption="Income, costs and profit per day" every={Math.ceil(d.chart.length / 8)} bars={d.chart.map((c) => ({ key: dayLabel(c.day), label: dayLabel(c.day), value: Math.max(0, c.sales), detail: `Income ${signed(c.sales)}, costs ${signed(c.costs)}, profit ${signed(c.sales - c.costs)}` }))} />
        </Card>
        <Card><CardTitle title="How the profit adds up" hint="An estimate: ingredients count by recipe and average cost" />
          <dl className="text-sm"><Line l="Income" v={d.income} /><Line l="Ingredients and waste" v={d.gross - d.income} /><Line l="Gross profit" v={d.gross} strong /><Line l="Expenses" v={-d.expenses} /><Line l="Net profit" v={d.profit} strong /></dl>
          <p className="mt-3 text-sm text-muted-foreground">Stock on hand is worth {rupees(d.stock)}.{d.suspense !== 0 && ` ${rupees(Math.abs(d.suspense))} went in or out of the drawer for "something else". Move it to the right account with a journal entry.`}</p>
        </Card>
      </div>
    </div>
  )
}

const OWED = { receivable: 'Customers owe', payable: 'To pay to suppliers', salaries_due: 'Salaries to pay', advances: 'Advances given to staff' } as const
function Owed({ today, cloud }: { today: string; cloud: boolean }) {
  const { data, error, reload } = useAction('accounts.open', {}, 60_000)
  const [open, setOpen] = useState<Person | null>(null)
  if (!data) return error ? <Card><Empty title="Could not load">{error}</Empty></Card> : <Loading />
  return (
    <div className="grid items-start gap-3 lg:grid-cols-2">
      {(Object.keys(OWED) as (keyof typeof OWED)[]).map((key) => {
        const rows = data.people.filter((p) => p.key === key)
        return (
          <Card key={key}><CardTitle title={OWED[key]} hint={rows.length ? rupees(rows.reduce((a, r) => a + r.amount, 0)) : undefined} />
            {!rows.length ? <p className="text-sm text-muted-foreground">Nothing open.</p> : <ul className="divide-y">{rows.map((p) => (
              <li key={p.id}><button onClick={() => setOpen(p)} className="flex w-full items-center justify-between gap-3 py-3 text-left hover:underline"><span className="min-w-0"><b className="block truncate">{p.name}</b><span className="num text-xs text-muted-foreground">{p.mobile} last entry {p.since}</span></span><b className={cn('num', p.amount < 0 && 'text-green-ink')}>{signed(p.amount)}</b></button></li>
            ))}</ul>}
          </Card>
        )
      })}
      {open && <PersonDialog p={open} today={today} cloud={cloud} onClose={() => (setOpen(null), void reload())} />}
    </div>
  )
}

/** One person's or firm's page in the ledger, with a way to pay. */
export function PersonDialog({ p, today, cloud, onClose }: { p: Pick<Person, 'key' | 'id' | 'name' | 'amount'>; today: string; cloud: boolean; onClose: () => void }) {
  const user = useUser()
  const [paying, setPaying] = useState(false)
  const list = useAction('accounts.list', {})
  const account = list.data?.find((a) => a.key === p.key)
  const who = p.key === 'receivable' ? { customerId: p.id } : p.key === 'payable' ? { supplierId: p.id } : { employeeId: p.id }
  const kind = p.key === 'receivable' ? 'customer' : p.key === 'payable' ? 'supplier' : null
  return (
    <Dialog open onClose={onClose} title={p.name} className="sm:max-w-3xl">
      <div className="space-y-5 overflow-y-auto p-6">
        <div className="flex flex-wrap items-center justify-between gap-3"><p>{OWED[p.key]} <b className="num text-xl">{signed(p.amount)}</b></p>{kind && !cloud && !paying && p.amount > 0 && <Button onClick={() => setPaying(true)}>{kind === 'customer' ? 'Receive money' : 'Pay'}</Button>}</div>
        {!kind && <p className="text-sm text-muted-foreground">Paid under <Link href="/attendance" className="font-semibold underline">Attendance and pay</Link>.</p>}
        {paying && kind && <div className="rounded-2xl border p-4"><PaymentForm kind={kind} who={who} max={p.amount} today={today} onDone={onClose} /></div>}
        {account && <LedgerTable f={{ accountId: account.id, ...who, from: '2000-01-01', to: today }} />}
        {kind && <div><h3 className="mb-1 text-sm font-bold">Payments</h3><PaymentHistory kind={kind} who={who} canVoid={!cloud && can(user, 'accounts')} onChange={onClose} /></div>}
      </div>
    </Dialog>
  )
}

function Bank({ today, cloud }: { today: string; cloud: boolean }) {
  const { data, error, reload } = useAction('accounts.settlements', {}, 60_000)
  const [open, setOpen] = useState<NonNullable<typeof data>['waiting'][number] | null>(null)
  if (!data) return error ? <Card><Empty title="Could not load">{error}</Empty></Card> : <Loading />
  return (
    <div className="grid items-start gap-3 lg:grid-cols-2">
      <Card><CardTitle title="Waiting for the bank" hint="UPI and card money from bills. When it shows on the bank statement, match it here." />
        {!data.waiting.length ? <p className="text-sm text-muted-foreground">Nothing yet.</p> : <ul className="divide-y">{data.waiting.map((w) => (
          <li key={w.id} className="flex items-center justify-between gap-3 py-3"><span><b className="block">{w.name}</b><span className="num">{signed(w.balance)}</span></span>{!cloud && <Button size="sm" variant="outline" disabled={w.balance <= 0} onClick={() => setOpen(w)}><Landmark /> It arrived</Button>}</li>
        ))}</ul>}
      </Card>
      <Card><CardTitle title="Matched before" /><PaymentHistory kind="settlement" canVoid={!cloud} onChange={() => void reload()} /></Card>
      {open && <SettleForm w={open} today={today} onClose={() => (setOpen(null), void reload())} />}
    </div>
  )
}
function SettleForm({ w, today, onClose }: { w: { method: string; name: string; balance: number }; today: string; onClose: () => void }) {
  const [gross, setGross] = useState<number | null>(w.balance)
  const [got, setGot] = useState<number | null>(w.balance)
  const [date, setDate] = useState(today)
  const [note, setNote] = useState('')
  const [clientRef] = useState(newRef)
  const { busy, submit } = useSubmit()
  const charges = (gross ?? 0) - (got ?? 0)
  return (
    <Dialog open onClose={onClose} title="Money arrived in the bank" className="sm:max-w-md">
      <form className="space-y-4 p-6" onSubmit={async (e) => (e.preventDefault(), (await submit(() => call('payments.add', { clientRef, kind: 'settlement', date, amount: got ?? 0, charges, method: w.method, note }), 'Matched with the bank')) && onClose())}>
        <Field label="Bills this money is for" hint={`${rupees(w.balance)} is waiting`}><MoneyInput value={gross} onChange={(v) => (setGross(v), setGot(v))} /></Field>
        <Field label="Arrived in the bank"><MoneyInput autoFocus value={got} onChange={setGot} /></Field>
        <p className="num rounded-2xl bg-muted px-4 py-3 text-sm">Charges kept by the bank: <b>{signed(charges)}</b></p>
        <div className="grid grid-cols-2 gap-4"><Field label="Date"><Input type="date" required max={today} value={date} onChange={(e) => setDate(e.target.value)} /></Field><Field label="Bank reference"><Input maxLength={140} value={note} onChange={(e) => setNote(e.target.value)} /></Field></div>
        <Button type="submit" className="w-full" disabled={busy || !got || charges < 0 || (gross ?? 0) > w.balance}>Save</Button>
      </form>
    </Dialog>
  )
}

const ENTRY: Record<string, string> = { sale: 'Bill', refund: 'Refund', purchase: 'Purchase', expense: 'Expense', payment: 'Payment', stock: 'Stock', cash: 'Cash register', payroll: 'Salary', manual: 'By hand', given: 'Given free', opening: 'Opening', reversal: 'Undone' }
function Journal({ range, cloud }: { range: Range; cloud: boolean }) {
  const [q, setQ] = useState('')
  const f = { ...range, q: useDebounced(q.trim()) || undefined }
  const { data, error, reload, setData } = useAction('accounts.journal', f, 60_000)
  const { busy, submit } = useSubmit()
  const [undo, setUndo] = useState<{ id: number; memo: string } | null>(null)
  return (
    <Card>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3"><div className="relative w-full max-w-sm"><Search className="absolute top-3.5 left-4 size-4 text-muted-foreground" /><Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search, for example a bill number" aria-label="Search the journal" className="rounded-full pl-11" /></div><p className="text-sm text-muted-foreground">Entries are never changed. Mistakes are undone by an opposite entry.</p></div>
      {error ? <Empty title="Could not load the journal">{error}</Empty> : !data ? <Loading /> : !data.rows.length ? <Empty title="No entries here">Bills appear by themselves.</Empty> : (
        <ul className="divide-y">{data.rows.map((e) => (
          <li key={e.id} className="py-3">
            <div className="mb-1.5 flex flex-wrap items-center gap-2 text-sm"><span className="num text-muted-foreground">{e.date}</span><Badge tone={e.kind === 'reversal' ? 'warn' : 'neutral'}>{ENTRY[e.kind] ?? e.kind}</Badge><b className={cn('min-w-0 flex-1', e.undone && 'line-through')}>{e.memo}</b><span className="text-xs text-muted-foreground">Entry {e.id}, {e.user}</span>{e.canUndo && !cloud && <Button size="sm" variant="ghost" onClick={() => setUndo(e)}><Undo2 /> Undo</Button>}</div>
            <table className="num w-full text-sm"><tbody>{e.lines.map((l, i) => <tr key={i}><td className={cn('py-0.5', l.credit > 0 && 'pl-8')}>{l.account}{l.party && <span className="text-muted-foreground">, {l.party}</span>}</td><td className="w-28 text-right">{l.debit > 0 && money(l.debit)}</td><td className="w-28 text-right">{l.credit > 0 && money(l.credit)}</td></tr>)}</tbody></table>
          </li>
        ))}</ul>
      )}
      {data?.more && <div className="pt-3 text-center"><Button variant="outline" disabled={busy} onClick={() => submit(async () => { const n = await call('accounts.journal', { ...f, before: data.rows.at(-1)!.id }); setData({ more: n.more, rows: [...data.rows, ...n.rows] }) })}>Load more</Button></div>}
      {undo && (
        <Dialog open onClose={() => setUndo(null)} title={`Undo entry ${undo.id}`} className="sm:max-w-md">
          <form className="space-y-4 p-6" onSubmit={async (e) => (e.preventDefault(), (await submit(() => call('accounts.undo', { id: undo.id, reason: String(new FormData(e.currentTarget).get('reason')) }), 'Entry undone')) && (setUndo(null), void reload()))}>
            <p className="text-sm text-muted-foreground">{undo.memo}. The entry stays, and an opposite one is added today.</p>
            <Field label="Reason"><Input name="reason" autoFocus required minLength={3} maxLength={140} /></Field>
            <Button type="submit" variant="danger" className="w-full" disabled={busy}>Undo this entry</Button>
          </form>
        </Dialog>
      )}
    </Card>
  )
}

function Ledger({ range, id, onPick }: { range: Range; id: number | null; onPick: (id: number) => void }) {
  const { data } = useAction('accounts.list', {})
  if (!data) return <Loading />
  const current = id ?? data.find((a) => a.key === 'cash')!.id
  return (
    <Card>
      <div className="mb-3 flex flex-wrap items-center gap-3"><Select aria-label="Account" className="w-full max-w-md" value={current} onChange={(e) => onPick(Number(e.target.value))}>{Object.entries(KIND).map(([k, l]) => <optgroup key={k} label={l}>{data.filter((a) => a.kind === k).map((a) => <option key={a.id} value={a.id}>{a.code} {a.name}</option>)}</optgroup>)}</Select></div>
      <LedgerTable f={{ accountId: current, ...range }} />
    </Card>
  )
}
function LedgerTable({ f }: { f: { accountId: number; from: string; to: string; customerId?: number; supplierId?: number; employeeId?: number } }) {
  const { data, error } = useAction('accounts.ledger', f, 60_000)
  if (!data) return error ? <Empty title="Could not load the ledger">{error}</Empty> : <Loading />
  // Debts and income are credits; show them the way people say them.
  const sign = ['liability', 'equity', 'income'].includes(data.account.kind) ? -1 : 1
  const bal = (v: number) => money(sign * v || 0)
  return (
    <div className="overflow-x-auto"><table className="num w-full min-w-[34rem] text-sm">
      <thead><tr className="border-b"><th className={th}>Date</th><th className={th}>What</th><th className={`${th} text-right`}>Debit</th><th className={`${th} text-right`}>Credit</th><th className={`${th} text-right`}>Balance</th></tr></thead>
      <tbody>
        <tr className="border-b text-muted-foreground"><td className={td} /><td className={td}>Balance before</td><td /><td /><td className={`${td} text-right`}>{bal(data.opening)}</td></tr>
        {data.rows.map((r, i) => <tr key={i} className="border-b"><td className={`${td} whitespace-nowrap`}>{r.date}</td><td className={td}>{r.memo}{r.party && !f.customerId && !f.supplierId && !f.employeeId && <span className="text-muted-foreground">, {r.party}</span>}</td><td className={`${td} text-right`}>{r.debit > 0 && money(r.debit)}</td><td className={`${td} text-right`}>{r.credit > 0 && money(r.credit)}</td><td className={`${td} text-right font-bold`}>{bal(r.balance)}</td></tr>)}
      </tbody>
      <tfoot><tr className="font-extrabold"><td className={td} /><td className={td}>Balance at the end</td><td className={`${td} text-right`}>{money(data.rows.reduce((a, r) => a + r.debit, 0))}</td><td className={`${td} text-right`}>{money(data.rows.reduce((a, r) => a + r.credit, 0))}</td><td className={`${td} text-right`}>{bal(data.closing)}</td></tr></tfoot>
    </table></div>
  )
}

function Chart({ cloud, lockedUntil, onOpen }: { cloud: boolean; lockedUntil: string; onOpen: (id: number) => void }) {
  const { data, reload } = useAction('accounts.list', {}, 60_000)
  const [edit, setEdit] = useState<Account | 'new' | null>(null)
  if (!data) return <Loading />
  return (
    <Card>
      <CardTitle title="Chart of accounts" hint={lockedUntil ? `Closed up to ${lockedUntil}, changed under Settings` : 'Past months can be closed under Settings, Tax and numbers'}>{!cloud && <Button size="sm" variant="outline" onClick={() => setEdit('new')}><Plus /> Account</Button>}</CardTitle>
      <div className="grid gap-x-8 gap-y-5 lg:grid-cols-2">{Object.entries(KIND).map(([k, l]) => (
        <section key={k}><h3 className="border-b pb-1.5 text-sm font-bold">{l}</h3>
          <ul className="num text-sm">{data.filter((a) => a.kind === k).map((a) => <li key={a.id} className={cn('flex items-center gap-2', !a.active && 'opacity-50')}><button onClick={() => onOpen(a.id)} className="flex min-w-0 flex-1 justify-between gap-3 py-1.5 text-left hover:underline"><span className="truncate"><span className="text-muted-foreground">{a.code}</span> {a.name}</span><b>{money((['liability', 'equity', 'income'].includes(k) ? -1 : 1) * a.balance || 0)}</b></button>{!cloud && <button aria-label={`Edit ${a.name}`} onClick={() => setEdit(a)} className="grid size-8 place-items-center rounded-full hover:bg-muted"><Pencil className="size-3.5" /></button>}</li>)}</ul>
        </section>
      ))}</div>
      {edit && <AccountForm a={edit === 'new' ? null : edit} onClose={() => setEdit(null)} onDone={() => (setEdit(null), void reload())} />}
    </Card>
  )
}
function AccountForm({ a, onClose, onDone }: { a: Account | null; onClose: () => void; onDone: () => void }) {
  const [x, setX] = useState({ code: a?.code ?? '', name: a?.name ?? '', kind: (a?.kind ?? 'expense') as 'asset', active: a?.active ?? true })
  const { busy, submit } = useSubmit()
  return (
    <Dialog open onClose={onClose} title={a ? 'Edit account' : 'Add account'} className="sm:max-w-md">
      <form className="space-y-4 p-6" onSubmit={async (e) => (e.preventDefault(), (await submit(() => call('accounts.save', { id: a?.id ?? null, ...x }), 'Account saved')) && onDone())}>
        <Field label="Name" hint={a ? undefined : 'For example: Equipment, Loan from the bank'}><Input autoFocus required maxLength={60} value={x.name} onChange={(e) => setX({ ...x, name: e.target.value })} /></Field>
        <div className="grid grid-cols-2 gap-4"><Field label="Code" hint="Sorts the list"><Input required inputMode="numeric" maxLength={8} value={x.code} onChange={(e) => setX({ ...x, code: e.target.value.replace(/\D/g, '') })} /></Field><Field label="Type"><Select value={x.kind} disabled={!!a?.key} onChange={(e) => setX({ ...x, kind: e.target.value as 'asset' })}>{Object.entries(KIND).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</Select></Field></div>
        {a && !a.key && <Toggle label="In use" checked={x.active} onChange={(active) => setX({ ...x, active })} />}
        <Button type="submit" className="w-full" disabled={busy}>Save</Button>
      </form>
    </Dialog>
  )
}

type EntryLine = { accountId: number; debit: number | null; credit: number | null; party: number }
const blank: EntryLine = { accountId: 0, debit: null, credit: null, party: 0 }
function EntryForm({ today, onClose }: { today: string; onClose: () => void }) {
  const accounts = useAction('accounts.list', {})
  const names = useAction('accounts.names', {})
  const [x, setX] = useState({ date: today, memo: '', opening: false })
  const [lines, setLines] = useState<EntryLine[]>([blank, blank])
  const { busy, submit } = useSubmit()
  const change = (i: number, c: Partial<EntryLine>) => setLines(lines.map((l, n) => (n === i ? { ...l, ...c } : l)))
  const used = lines.filter((l) => l.accountId && (l.debit || l.credit))
  const debit = used.reduce((a, l) => a + (l.debit ?? 0), 0)
  const credit = used.reduce((a, l) => a + (l.credit ?? 0), 0)
  const keyOf = (id: number) => accounts.data?.find((a) => a.id === id)?.key
  const ready = used.length > 0 && x.memo.trim().length > 2 && (x.opening || debit === credit)
  return (
    <Dialog open onClose={onClose} title="Journal entry" className="sm:max-w-3xl">
      <form className="flex min-h-0 flex-1 flex-col" onSubmit={async (e) => {
        e.preventDefault()
        const send = used.map((l) => ({ accountId: l.accountId, debit: l.debit ?? 0, credit: l.credit ?? 0, customerId: keyOf(l.accountId) === 'receivable' ? l.party || null : null, supplierId: keyOf(l.accountId) === 'payable' ? l.party || null : null }))
        if (await submit(() => call('accounts.entry', { ...x, lines: send }), 'Entry saved')) onClose()
      }}>
        <div className="space-y-4 overflow-y-auto p-6">
          <p className="text-sm text-muted-foreground">For things that do not come from billing: money the restaurant had before, loans, equipment, tax payments, corrections. Bills, purchases, expenses and salaries book themselves.</p>
          <Toggle label="Opening balance" hint="What was there when you started. The other side is filled in for you." checked={x.opening} onChange={(opening) => setX({ ...x, opening })} />
          <div className="grid gap-4 sm:grid-cols-[1fr_11rem]"><Field label="What is it for"><Input autoFocus required maxLength={200} value={x.memo} onChange={(e) => setX({ ...x, memo: e.target.value })} /></Field><Field label="Date"><Input type="date" required max={today} value={x.date} onChange={(e) => setX({ ...x, date: e.target.value })} /></Field></div>
          {lines.map((l, i) => {
            const key = keyOf(l.accountId)
            const people = key === 'receivable' ? names.data?.customers : key === 'payable' ? names.data?.suppliers : null
            return (
              <div key={i} className="flex flex-wrap items-end gap-2">
                <Select aria-label={`Account ${i + 1}`} className="min-w-52 flex-1" value={l.accountId} onChange={(e) => change(i, { accountId: Number(e.target.value), party: 0 })}><option value={0} disabled>Choose an account</option>{Object.entries(KIND).map(([k, t]) => <optgroup key={k} label={t}>{accounts.data?.filter((a) => a.kind === k && a.active).map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</optgroup>)}</Select>
                {people && <Select aria-label="Who" className="w-44" value={l.party} onChange={(e) => change(i, { party: Number(e.target.value) })}><option value={0} disabled>Who</option>{people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</Select>}
                <MoneyInput aria-label={`Debit ${i + 1}`} placeholder="Debit" className="w-32" value={l.debit} onChange={(v) => change(i, { debit: v, credit: null })} />
                <MoneyInput aria-label={`Credit ${i + 1}`} placeholder="Credit" className="w-32" value={l.credit} onChange={(v) => change(i, { credit: v, debit: null })} />
                <Button size="icon" variant="ghost" aria-label="Remove line" disabled={lines.length < 2} onClick={() => setLines(lines.filter((_, n) => n !== i))}><Trash2 /></Button>
              </div>
            )
          })}
          <Button size="sm" variant="outline" onClick={() => setLines([...lines, blank])}><Plus /> Add line</Button>
          <p className="text-xs text-muted-foreground">Debit: what came in, what you own, what it cost. Credit: where it came from, what you owe, what you earned.</p>
        </div>
        <div className="flex flex-wrap items-center gap-4 border-t p-4"><p className={cn('num flex-1 text-sm font-bold', !x.opening && debit !== credit && 'text-danger')}>Debit {rupees(debit)}, credit {rupees(credit)}{!x.opening && debit !== credit && `: ${rupees(Math.abs(debit - credit))} apart`}</p><Button type="submit" disabled={busy || !ready}>Save entry</Button></div>
      </form>
    </Dialog>
  )
}

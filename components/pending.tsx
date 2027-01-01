'use client'
import { History, IndianRupee, Printer, Search, Trash2 } from 'lucide-react'
import Link from 'next/link'
import { useState } from 'react'
import { call } from '@/lib/client'
import { can } from '@/lib/perms'
import { money, rupees } from '@/lib/pricing'
import type { PendingRow } from '@/lib/server/dues'
import { dayLabel } from '@/lib/time'
import { cn } from '@/lib/utils'
import { CollectDialog } from './collect'
import { useAction, useDebounced, useSubmit } from './hooks'
import { PayBadge } from './orders'
import { Period } from './period'
import { Button } from './ui/button'
import { Dialog } from './ui/dialog'
import { Card, CardTitle, Empty, Loading, PageHead, td, th } from './ui/card'
import { Input, Segmented } from './ui/form'
import { useMethods, useUser } from './user'

type Show = 'open' | 'today' | 'partial' | 'done'
/** Bills made with Pay later: what is open, who owes it, and what came in since. */
export function Pending({ today, cloud }: { today: string; cloud: boolean }) {
  const [tab, setTab] = useState<'bills' | 'people' | 'received'>('bills')
  const [show, setShow] = useState<Show>('open')
  const [q, setQ] = useState('')
  const [range, setRange] = useState({ from: `${today.slice(0, 7)}-01`, to: today })
  const [taking, setTaking] = useState<PendingRow | null>(null)
  const [past, setPast] = useState<number | null>(null)
  const { data, error, reload } = useAction('pending.list', { show, q: useDebounced(q.trim()), ...range }, 15_000)
  const { busy, submit } = useSubmit()
  const { label } = useMethods()
  const user = useUser()
  const canOpen = can(user, 'pos')
  if (!data) return error ? <Empty title="Could not load the payments">{error}</Empty> : <Loading />
  const cards: [Show, string, { count: number; amount: number | null }][] = [
    ['open', 'Total outstanding', data.totals.all], ['today', "From today's bills", data.totals.today], ['partial', 'Partially paid', data.totals.partial], ['done', 'Collected in full', { count: data.totals.done, amount: null }],
  ]
  const dates = tab === 'received' || (tab === 'bills' && show === 'done')
  return (
    <>
      <PageHead title="Pending collections" hint="Closed orders that are not paid in full" />
      <div className="mb-3 grid grid-cols-2 gap-3 lg:grid-cols-4">
        {cards.map(([id, name, t]) => (
          <button key={id} aria-pressed={tab === 'bills' && show === id} onClick={() => (setTab('bills'), setShow(id))} className="rounded-card border-2 border-transparent bg-background p-4 text-left hover:border-border aria-pressed:border-primary">
            <span className="text-sm font-semibold text-muted-foreground">{name}</span>
            <span className="num mt-1 block text-2xl font-extrabold tracking-tight">{t.amount === null ? t.count : rupees(t.amount)}</span>
            <span className="num text-xs text-muted-foreground">{t.amount === null ? (t.count === 1 ? 'bill' : 'bills') : `${t.count} ${t.count === 1 ? 'bill' : 'bills'}`}</span>
          </button>
        ))}
      </div>
      <Card className="p-0">
        <div className="flex flex-wrap items-center gap-2 p-4">
          <Segmented label="Section" value={tab} onChange={setTab} options={[{ value: 'bills', label: 'Bills' }, { value: 'people', label: 'By customer' }, { value: 'received', label: 'Money received' }]} />
          {tab === 'bills' && <div className="relative min-w-56 flex-1"><Search className="absolute top-3.5 left-4 size-4 text-muted-foreground" /><Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Bill, order, name, mobile or table" aria-label="Search bills" className="rounded-full pl-11" /></div>}
          {dates && <Period value={range} today={today} onChange={setRange} />}
        </div>
        {tab === 'bills' && (!data.rows.length ? <Empty title={q ? 'Nothing found' : show === 'done' ? 'None in this period' : 'Nothing is open'}>{!q && show === 'open' && 'Bills confirmed with Pay later wait here until they are paid.'}</Empty> : (
          <div className="overflow-x-auto px-2 pb-2"><table className="w-full min-w-[56rem] text-sm">
            <thead><tr className="border-b">{['Invoice', 'Order', 'Order date', 'Customer'].map((h) => <th key={h} className={th}>{h}</th>)}{['Invoice amount', 'Amount paid', 'Outstanding'].map((h) => <th key={h} className={`${th} text-right`}>{h}</th>)}<th className={th}>Payment</th><th /></tr></thead>
            <tbody>{data.rows.map((o) => (
              <tr key={o.id} className="border-b last:border-0">
                <td className={`${td} num font-bold whitespace-nowrap`}>{canOpen ? <Link className="underline" href={`/orders?open=${o.id}`}>{o.invoiceNo}</Link> : o.invoiceNo}</td>
                <td className={`${td} num`}>{o.orderNo}<span className="block text-xs whitespace-nowrap text-muted-foreground">{o.table ? `Table ${o.table}` : o.type}</span></td>
                <td className={`${td} num whitespace-nowrap`}>{o.when}</td>
                <td className={td}>{o.customer || <span className="text-muted-foreground">Not named</span>}{o.mobile && <span className="num block text-xs text-muted-foreground">{o.mobile}</span>}</td>
                <td className={`${td} num text-right`}>{money(o.total)}{o.refunded > 0 && <span className="block text-xs text-warning">{money(o.refunded)} refunded</span>}</td>
                <td className={`${td} num text-right`}>{money(o.paid)}</td>
                <td className={`${td} num text-right font-extrabold`}>{money(o.due)}</td>
                <td className={`${td} whitespace-nowrap`}><PayBadge o={o} /></td>
                <td className={`${td} sticky right-0 bg-background`}><span className="flex justify-end gap-1.5"><Button size="sm" variant="outline" aria-label={`Payment history of ${o.invoiceNo}`} title="Payment history" onClick={() => setPast(o.id)}><History /></Button>{o.due > 0 && !cloud && <Button size="sm" variant="accent" onClick={() => setTaking(o)}><IndianRupee /> Collect</Button>}</span></td>
              </tr>
            ))}</tbody>
          </table></div>
        ))}
        {tab === 'people' && (!data.people.length ? <Empty title="Nobody owes anything" /> : (
          <ul className="divide-y px-5 pb-3">{data.people.map((p) => (
            <li key={p.customerId} className="flex items-center gap-3 py-3">
              <span className="min-w-0 flex-1"><b className={cn(!p.customerId && 'text-muted-foreground')}>{p.name}</b><span className="num block text-sm text-muted-foreground">{[p.mobile, `${p.bills} ${p.bills === 1 ? 'bill' : 'bills'}`, `since ${dayLabel(p.oldest)}`].filter(Boolean).join(', ')}</span></span>
              <b className="num text-lg">{rupees(p.due)}</b>
              <Button size="sm" variant="outline" onClick={() => (setTab('bills'), setShow('open'), setQ(p.customerId ? p.mobile || p.name : ''))}>Bills</Button>
            </li>
          ))}</ul>
        ))}
        {tab === 'received' && (
          <div className="space-y-5 px-5 pb-5">
            <div className="grid gap-5 sm:grid-cols-2">{([['By cashier', data.cashiers, (n: string) => n], ['By method', data.methods, label]] as const).map(([title, rows, name]) => (
              <section key={title}><h2 className="mb-1.5 text-sm font-bold">{title}</h2>{!rows.length ? <p className="text-sm text-muted-foreground">Nothing in this period.</p> : <dl className="num space-y-1 text-sm">{rows.map((r) => <div key={r.name} className="flex justify-between gap-3"><dt className="text-muted-foreground">{name(r.name)}, {r.count}</dt><dd className="font-semibold">{money(r.amount)}</dd></div>)}</dl>}</section>
            ))}</div>
            {data.received.length > 0 && (
              <div><CardTitle title="Payments" />
                <ul className="-mt-2 divide-y">{data.received.map((p) => (
                  <li key={p.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2.5 text-sm">
                    <b className="num w-24">{rupees(p.amount)}</b><span className="w-20 font-semibold">{label(p.method)}</span>
                    <span className="num min-w-48 flex-1 text-muted-foreground">{p.bills.map((b) => b.invoiceNo).join(', ') || 'Older balance'}{p.customer && `, ${p.customer}`}<span className="block">{p.when}, {p.user}{p.note && `, ${p.note}`}</span></span>
                    {!cloud && p.bills.length === 1 && canOpen && <Button size="sm" variant="ghost" disabled={busy} aria-label="Print the payment receipt" title="Print the payment receipt" onClick={() => submit(() => call('orders.print', { kind: 'payment', orderId: p.bills[0].id, ref: p.ref }))}><Printer /></Button>}
                    {!cloud && p.canVoid && can(user, 'expenses.void') && <Button size="sm" variant="ghost" disabled={busy} aria-label="Remove this payment" title="Entered by mistake" onClick={() => window.confirm(`Remove the payment of ${rupees(p.amount)}? The bill is open again by that amount.`) && submit(() => call('payments.void', { id: p.id }), 'Payment removed').then(reload)}><Trash2 /></Button>}
                  </li>
                ))}</ul>
              </div>
            )}
          </div>
        )}
      </Card>
      {past && <PayHistory id={past} print={!cloud && canOpen} onClose={() => setPast(null)} />}
      {taking && <CollectDialog order={taking} onClose={() => setTaking(null)} onDone={() => (setTaking(null), void reload())} />}
    </>
  )
}

/** Every payment for one bill, from the moment it was made. */
function PayHistory({ id, print, onClose }: { id: number; print: boolean; onClose: () => void }) {
  const { data, error } = useAction('pending.history', { id })
  const { busy, submit } = useSubmit()
  const { label } = useMethods()
  return (
    <Dialog open onClose={onClose} title={data ? `Payments for ${data.invoiceNo}` : 'Payments'} className="sm:max-w-md">
      <div className="space-y-4 overflow-y-auto p-6">
        {!data ? (error ? <Empty title="Could not load the payments">{error}</Empty> : <Loading />) : (
          <>
            {!data.rows.length ? <p className="text-sm text-muted-foreground">Nothing has been paid yet.</p> : (
              <ul className="divide-y">{data.rows.map((p) => (
                <li key={p.key} className="flex items-center gap-3 py-2.5 text-sm">
                  <span className="min-w-0 flex-1"><b>{p.kind}, {label(p.method)}</b>{p.removed && <span className="font-semibold text-danger"> (removed)</span>}<span className="num block text-muted-foreground">{p.when}, {p.user}{p.note && `, ${p.note}`}</span></span>
                  <b className={cn('num', p.removed && 'line-through opacity-60')}>{money(p.amount)}</b>
                  {print && p.ref && !p.removed && <Button size="sm" variant="ghost" disabled={busy} aria-label="Print the payment receipt" title="Print the payment receipt" onClick={() => submit(() => call('orders.print', { kind: 'payment', orderId: id, ref: p.ref! }))}><Printer /></Button>}
                </li>
              ))}</ul>
            )}
            <dl className="num space-y-1 border-t pt-3 text-sm">
              {([['Invoice amount', data.total], ['Refunded', -data.refunded], ['Amount paid', data.paid]] as [string, number][]).filter(([l, v]) => v || l !== 'Refunded').map(([l, v]) => <div key={l} className="flex justify-between"><dt className="text-muted-foreground">{l}</dt><dd className="font-semibold">{money(v)}</dd></div>)}
              <div className="flex justify-between text-lg font-extrabold"><dt>Outstanding</dt><dd>{rupees(data.due)}</dd></div>
            </dl>
          </>
        )}
      </div>
    </Dialog>
  )
}

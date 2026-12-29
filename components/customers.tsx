'use client'
import { Pencil, Plus, Search } from 'lucide-react'
import Link from 'next/link'
import { useState } from 'react'
import { call } from '@/lib/client'
import { can } from '@/lib/perms'
import { rupees } from '@/lib/pricing'
import type { OutputOf } from '@/lib/server/actions'
import { useAction, useDebounced, useSubmit } from './hooks'
import { StatusBadge } from './orders'
import { Button } from './ui/button'
import { Badge, Card, Empty, Loading, PageHead, td, th } from './ui/card'
import { Dialog } from './ui/dialog'
import { Field, Input, Textarea } from './ui/form'
import { useUser } from './user'

type Customer = OutputOf<'customers.get'>['customer']

export function Customers({ loyalty, cloud }: { loyalty: boolean; cloud: boolean }) {
  const [q, setQ] = useState('')
  const { data, error, reload } = useAction('customers.list', { q: useDebounced(q.trim()) })
  const [open, setOpen] = useState<number | null>(null)
  const [edit, setEdit] = useState<Customer | 'new' | null>(null)
  return (
    <>
      <PageHead title="Customers" hint="Saved from billing, with their orders">{!cloud && <Button onClick={() => setEdit('new')}><Plus /> Add customer</Button>}</PageHead>
      <Card className="p-0">
        <div className="relative m-4 max-w-md"><Search className="absolute top-3.5 left-4 size-4 text-muted-foreground" /><Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Name or mobile" aria-label="Search customers" className="rounded-full pl-11" /></div>
        {error ? <Empty title="Could not load customers">{error}</Empty> : !data ? <Loading /> : !data.length ? <Empty title={q ? 'Nobody found' : 'No customers yet'}>{!q && 'Add a name and mobile number while billing, and the customer is saved here.'}</Empty> : (
          <div className="overflow-x-auto px-2 pb-2"><table className="w-full min-w-[40rem] text-sm">
            <thead><tr className="border-b">{['Name', 'Mobile', 'Bills', 'Spent', ...(loyalty ? ['Points'] : []), 'Last visit', ''].map((h) => <th key={h} className={th}>{h}</th>)}</tr></thead>
            <tbody>{data.map((c) => (
              <tr key={c.id} className="cursor-pointer border-b last:border-0 hover:bg-muted" onClick={() => setOpen(c.id)}>
                <td className={td}><button className="font-bold">{c.name}</button></td><td className={`${td} num`}>{c.mobile}</td><td className={`${td} num`}>{c.bills}</td><td className={`${td} num font-bold`}>{rupees(c.total)}</td>
                {loyalty && <td className={`${td} num`}>{c.points}</td>}<td className={`${td} num`}>{c.last ?? ''}</td><td className={td}>{c.discountBps > 0 && <Badge tone="lavender">{c.discountBps / 100}% off</Badge>}</td>
              </tr>
            ))}</tbody>
          </table></div>
        )}
      </Card>
      {open && !edit && <Profile id={open} loyalty={loyalty} cloud={cloud} onClose={() => setOpen(null)} onEdit={setEdit} />}
      {edit && <EditCustomer c={edit === 'new' ? null : edit} onClose={() => setEdit(null)} onDone={() => (setEdit(null), void reload())} />}
    </>
  )
}

function Profile({ id, loyalty, cloud, onClose, onEdit }: { id: number; loyalty: boolean; cloud: boolean; onClose: () => void; onEdit: (c: Customer) => void }) {
  const { data } = useAction('customers.get', { id })
  if (!data) return <Dialog open onClose={onClose} title="Customer"><Loading /></Dialog>
  const c = data.customer
  return (
    <Dialog open onClose={onClose} title={c.name} className="sm:max-w-2xl">
      <div className="space-y-5 overflow-y-auto p-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <p className="text-sm"><b className="num text-base">{c.mobile}</b><span className="block text-muted-foreground">{c.address}</span>{c.gstin && <span className="block">GSTIN {c.gstin}</span>}{c.note && <span className="block">{c.note}</span>}</p>
          <div className="flex items-center gap-2">{loyalty && <Badge tone="lavender">{c.points} points</Badge>}{!cloud && <Button size="sm" variant="outline" onClick={() => onEdit(c)}><Pencil /> Edit</Button>}</div>
        </div>
        {data.favourites.length > 0 && <div><h3 className="mb-2 text-sm font-bold">Orders most often</h3><div className="flex flex-wrap gap-2">{data.favourites.map((f) => <Badge key={f.name}>{f.name}, {f.qty}</Badge>)}</div></div>}
        <div>
          <h3 className="mb-1 text-sm font-bold">Orders</h3>
          {!data.orders.length ? <p className="text-sm text-muted-foreground">None yet.</p> : (
            <ul className="divide-y">{data.orders.map((o) => <li key={o.id}><Link href={`/orders?open=${o.id}`} className="flex items-center gap-3 py-2.5 text-sm hover:underline"><span className="num w-36 shrink-0 text-muted-foreground">{o.when}</span><span className="min-w-0 flex-1 truncate">{o.summary}</span><StatusBadge o={o} /><b className="num">{rupees(o.total)}</b></Link></li>)}</ul>
          )}
        </div>
        {loyalty && data.points.length > 0 && <div><h3 className="mb-1 text-sm font-bold">Points</h3><ul className="num space-y-1 text-sm">{data.points.map((p) => <li key={p.id} className="flex justify-between"><span>{p.reason} <span className="text-muted-foreground">{p.when}</span></span><b>{p.points > 0 ? '+' : ''}{p.points}</b></li>)}</ul></div>}
      </div>
    </Dialog>
  )
}

function EditCustomer({ c, onClose, onDone }: { c: Customer | null; onClose: () => void; onDone: () => void }) {
  const user = useUser()
  const [x, setX] = useState({ name: c?.name ?? '', mobile: c?.mobile ?? '', address: c?.address ?? '', gstin: c?.gstin ?? '', note: c?.note ?? '' })
  const [off, setOff] = useState(c?.discountBps ? String(c.discountBps / 100) : '')
  const { busy, submit } = useSubmit()
  const input = (k: 'name' | 'mobile' | 'gstin' | 'note', max: number) => ({ value: x[k], maxLength: max, onChange: (e: React.ChangeEvent<HTMLInputElement>) => setX({ ...x, [k]: e.target.value }) })
  return (
    <Dialog open onClose={onClose} title={c ? 'Edit customer' : 'Add customer'}>
      <form className="space-y-4 overflow-y-auto p-6" onSubmit={async (e) => (e.preventDefault(), (await submit(() => call('customers.save', { id: c?.id ?? null, ...x, discountBps: Math.round(Number(off || 0) * 100) }), 'Customer saved')) && onDone())}>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Name"><Input required autoFocus {...input('name', 60)} /></Field>
          <Field label="Mobile"><Input required inputMode="tel" {...input('mobile', 15)} /></Field>
        </div>
        <Field label="Address"><Textarea value={x.address} maxLength={200} onChange={(e) => setX({ ...x, address: e.target.value })} /></Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="GSTIN" hint="For business customers"><Input {...input('gstin', 15)} /></Field>
          <Field label="Standing discount, %" hint={can(user.role, 'customers.edit') ? 'Offered on every bill' : 'Only a manager can change this'}><Input inputMode="decimal" disabled={!can(user.role, 'customers.edit')} value={off} onChange={(e) => setOff(e.target.value)} /></Field>
        </div>
        <Field label="Note"><Input {...input('note', 200)} /></Field>
        <Button type="submit" className="w-full" disabled={busy}>Save</Button>
      </form>
    </Dialog>
  )
}

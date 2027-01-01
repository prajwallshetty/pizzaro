'use client'
import { FileText, MessageCircle, Pencil, Plus, Search, UserMinus, UserPlus } from 'lucide-react'
import Link from 'next/link'
import { useState } from 'react'
import { toast } from 'sonner'
import { call } from '@/lib/client'
import { can } from '@/lib/perms'
import { rupees } from '@/lib/pricing'
import type { OutputOf } from '@/lib/server/actions'
import { useAction, useDebounced, useSubmit } from './hooks'
import { PayBadge, StatusBadge } from './orders'
import { Button } from './ui/button'
import { Badge, Card, Empty, Loading, PageHead, td, th } from './ui/card'
import { Dialog } from './ui/dialog'
import { Field, Input, Segmented, Select, Textarea } from './ui/form'
import { DuePayment } from './payments'
import { useUser } from './user'

type Customer = OutputOf<'customers.get'>['customer']

export function Customers({ loyalty, cloud }: { loyalty: boolean; cloud: boolean }) {
  const [q, setQ] = useState('')
  const [inactive, setInactive] = useState(false)
  const { data, error, reload } = useAction('customers.list', { q: useDebounced(q.trim()), inactive }, 60_000)
  const [open, setOpen] = useState<number | null>(null)
  const [edit, setEdit] = useState<Customer | 'new' | null>(null)
  return (
    <>
      <PageHead title="Customers" hint="Saved from billing, with their orders">{!cloud && <Button onClick={() => setEdit('new')}><Plus /> Add customer</Button>}</PageHead>
      <Card className="p-0">
        <div className="flex flex-wrap items-center justify-between gap-3 p-4"><div className="relative w-full max-w-md"><Search className="absolute top-3.5 left-4 size-4 text-muted-foreground" /><Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Name or mobile" aria-label="Search customers" className="rounded-full pl-11" /></div><Segmented label="Which customers" value={inactive ? 'no' : 'yes'} onChange={(v) => setInactive(v === 'no')} options={[{ value: 'yes', label: 'Active' }, { value: 'no', label: 'Removed' }]} /></div>
        {error ? <Empty title="Could not load customers">{error}</Empty> : !data ? <Loading /> : !data.length ? <Empty title={q ? 'Nobody found' : inactive ? 'Nobody was removed' : 'No customers yet'}>{!q && !inactive && 'Add a name and mobile number while billing or after it, and the customer is saved here. Bills work without a customer too.'}</Empty> : (
          <div className="overflow-x-auto px-2 pb-2"><table className="w-full min-w-[40rem] text-sm">
            <thead><tr className="border-b">{['Name', 'Mobile', 'Bills', 'Spent', 'Average bill', 'Still owes', ...(loyalty ? ['Points'] : []), 'Last visit', ''].map((h) => <th key={h} className={th}>{h}</th>)}</tr></thead>
            <tbody>{data.map((c) => (
              <tr key={c.id} className="cursor-pointer border-b last:border-0 hover:bg-muted" onClick={() => setOpen(c.id)}>
                <td className={td}><button className="font-bold">{c.name}</button></td><td className={`${td} num`}>{c.mobile}</td><td className={`${td} num`}>{c.bills}</td><td className={`${td} num font-bold`}>{rupees(c.total)}</td><td className={`${td} num`}>{c.bills ? rupees(Math.round(c.total / c.bills)) : ''}</td><td className={`${td} num font-bold ${c.due > 0 ? 'text-danger' : ''}`}>{c.due ? rupees(c.due) : ''}</td>
                {loyalty && <td className={`${td} num`}>{c.points}</td>}<td className={`${td} num`}>{c.last ?? ''}</td><td className={td}>{c.discountBps > 0 && <Badge tone="lavender">{c.discountBps / 100}% off</Badge>}</td>
              </tr>
            ))}</tbody>
          </table></div>
        )}
      </Card>
      {open && !edit && <Profile id={open} loyalty={loyalty} cloud={cloud} onClose={() => (setOpen(null), void reload())} onEdit={setEdit} />}
      {edit && <EditCustomer c={edit === 'new' ? null : edit} onClose={() => setEdit(null)} onDone={() => (setEdit(null), void reload())} />}
    </>
  )
}

function Profile({ id, loyalty, cloud, onClose, onEdit }: { id: number; loyalty: boolean; cloud: boolean; onClose: () => void; onEdit: (c: Customer) => void }) {
  const user = useUser()
  const { data, reload } = useAction('customers.get', { id }, 60_000)
  const { busy, submit } = useSubmit()
  const [paying, setPaying] = useState(false)
  if (!data) return <Dialog open onClose={onClose} title="Customer"><Loading /></Dialog>
  const c = data.customer
  if (paying) return <DuePayment id={c.id} name={c.name} due={data.due} onClose={() => (setPaying(false), void reload())} />
  return (
    <Dialog open onClose={onClose} title={c.name} className="sm:max-w-2xl">
      <div className="space-y-5 overflow-y-auto p-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <p className="text-sm"><b className="num text-base">{c.mobile}</b><span className="block text-muted-foreground">{c.address}</span>{c.gstin && <span className="block">GSTIN {c.gstin}</span>}{c.birthday && <span className="block">Birthday {birthdayText(c.birthday)}</span>}{c.note && <span className="block">{c.note}</span>}</p>
          <div className="flex items-center gap-2">{loyalty && <Badge tone="lavender">{c.points} points</Badge>}{!cloud && <Button size="sm" variant="outline" onClick={() => onEdit(c)}><Pencil /> Edit</Button>}</div>
        </div>
        <dl className="num grid grid-cols-2 gap-2 sm:grid-cols-4">
          {([['Bills', data.sums.bills], ['Spent in all', rupees(data.sums.total)], ['Average bill', data.sums.bills ? rupees(Math.round(data.sums.total / data.sums.bills)) : '-'], ['Last visit', data.sums.last ?? '-']] as const).map(([k, v]) => <div key={k} className="rounded-2xl bg-muted px-4 py-3"><dt className="text-xs text-muted-foreground">{k}</dt><dd className="text-lg font-bold">{v}</dd></div>)}
        </dl>
        {data.due !== 0 && <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-warning-soft px-4 py-3 text-warning"><p>{data.due > 0 ? <>Still owes <b className="num">{rupees(data.due)}</b></> : <>Has <b className="num">{rupees(-data.due)}</b> of credit</>}</p>{data.due > 0 && !cloud && can(user, 'customers.due') && <Button size="sm" onClick={() => setPaying(true)}>Receive money</Button>}</div>}
        {data.favourites.length > 0 && <div><h3 className="mb-2 text-sm font-bold">Orders most often</h3><div className="flex flex-wrap gap-2">{data.favourites.map((f) => <Badge key={f.name}>{f.name}, {f.qty}</Badge>)}</div></div>}
        <div>
          <h3 className="mb-1 text-sm font-bold">Orders</h3>
          {!data.orders.length ? <p className="text-sm text-muted-foreground">None yet.</p> : (
            <ul className="divide-y">{data.orders.map((o) => <li key={o.id} className="flex items-center gap-1"><Link href={`/orders?open=${o.id}`} className="flex min-w-0 flex-1 items-center gap-3 py-2.5 text-sm hover:underline"><span className="num w-36 shrink-0 text-muted-foreground">{o.when}</span><span className="min-w-0 flex-1 truncate">{o.summary}</span>{o.status === 'confirmed' ? <PayBadge o={o} /> : <StatusBadge o={o} />}<b className="num">{rupees(o.total)}</b></Link>{o.invoiceNo && <a href={`/api/pdf/invoice/${o.id}`} target="_blank" aria-label={`PDF of ${o.invoiceNo}`} title="PDF" className="grid size-9 shrink-0 place-items-center rounded-full hover:bg-muted"><FileText className="size-4" /></a>}</li>)}</ul>
          )}
        </div>
        {data.shares.length > 0 && <div><h3 className="mb-1 text-sm font-bold">WhatsApp</h3><p className="mb-1 text-xs text-muted-foreground">When a message was opened here. Whether it was sent is only known in WhatsApp.</p><ul className="num space-y-1 text-sm">{data.shares.map((x) => <li key={x.id} className="flex items-center gap-2"><MessageCircle className="size-4 text-green" /> {x.when}<span className="text-muted-foreground">{x.invoiceNo} to {x.mobile}, by {x.user}</span></li>)}</ul></div>}
        {loyalty && data.points.length > 0 && <div><h3 className="mb-1 text-sm font-bold">Points</h3><ul className="num space-y-1 text-sm">{data.points.map((p) => <li key={p.id} className="flex justify-between"><span>{p.reason} <span className="text-muted-foreground">{p.when}</span></span><b>{p.points > 0 ? '+' : ''}{p.points}</b></li>)}</ul></div>}
        {!cloud && can(user, 'customers.edit') && (c.active
          ? <Button size="sm" variant="danger-outline" disabled={busy} onClick={async () => {
              if (!window.confirm(`Remove ${c.name}? ${data.sums.bills ? 'Their bills and history stay, and they can be brought back.' : 'They have no bills, so they are deleted.'}`)) return
              const r = await submit(() => call('customers.remove', { id: c.id }))
              if (r) (toast.success(r.deleted ? 'Customer deleted' : 'Customer removed'), onClose())
            }}><UserMinus /> Remove customer</Button>
          : <Button size="sm" variant="outline" disabled={busy} onClick={() => submit(() => call('customers.restore', { id: c.id }), 'Customer is back').then(reload)}><UserPlus /> Bring back</Button>)}
      </div>
    </Dialog>
  )
}

function EditCustomer({ c, onClose, onDone }: { c: Customer | null; onClose: () => void; onDone: () => void }) {
  const user = useUser()
  const [x, setX] = useState({ name: c?.name ?? '', mobile: c?.mobile ?? '', address: c?.address ?? '', gstin: c?.gstin ?? '', note: c?.note ?? '' })
  const [birthday, setBirthday] = useState(c?.birthday ?? '')
  const [off, setOff] = useState(c?.discountBps ? String(c.discountBps / 100) : '')
  const { busy, submit } = useSubmit()
  const input = (k: 'name' | 'mobile' | 'gstin' | 'note', max: number) => ({ value: x[k], maxLength: max, onChange: (e: React.ChangeEvent<HTMLInputElement>) => setX({ ...x, [k]: e.target.value }) })
  return (
    <Dialog open onClose={onClose} title={c ? 'Edit customer' : 'Add customer'}>
      <form className="space-y-4 overflow-y-auto p-6" onSubmit={async (e) => (e.preventDefault(), (await submit(() => call('customers.save', { id: c?.id ?? null, ...x, birthday: birthday || null, discountBps: Math.round(Number(off || 0) * 100) }), 'Customer saved')) && onDone())}>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Name"><Input required autoFocus {...input('name', 60)} /></Field>
          <Field label="Mobile"><Input required inputMode="tel" {...input('mobile', 15)} /></Field>
        </div>
        <Field label="Address"><Textarea value={x.address} maxLength={200} onChange={(e) => setX({ ...x, address: e.target.value })} /></Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="GSTIN" hint="For business customers"><Input {...input('gstin', 15)} /></Field>
          <Field label="Standing discount, %" hint={can(user, 'customers.edit') ? 'Offered on every bill' : 'Only a manager can change this'}><Input inputMode="decimal" disabled={!can(user, 'customers.edit')} value={off} onChange={(e) => setOff(e.target.value)} /></Field>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <Birthday value={birthday} onChange={setBirthday} />
          <Field label="Note"><Input {...input('note', 200)} /></Field>
        </div>
        <Button type="submit" className="w-full" disabled={busy}>Save</Button>
      </form>
    </Dialog>
  )
}

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
const birthdayText = (v: string) => `${Number(v.slice(3))} ${MONTHS[Number(v.slice(0, 2)) - 1]}`
/** Day and month only: nobody has to say how old they are. */
export function Birthday({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const [x, setX] = useState({ month: value.slice(0, 2), day: value.slice(3) })
  const set = (c: Partial<typeof x>) => {
    const n = { ...x, ...c }
    setX(n)
    onChange(n.month && n.day ? `${n.month}-${n.day}` : '')
  }
  const two = (n: number) => String(n).padStart(2, '0')
  const days = x.month === '02' ? 29 : ['04', '06', '09', '11'].includes(x.month) ? 30 : 31
  return (
    <fieldset>
      <legend className="mb-1.5 text-sm font-semibold">Birthday (optional)</legend>
      <div className="flex gap-2">
        <Select aria-label="Day" className="w-20" value={x.day} onChange={(e) => set({ day: e.target.value })}><option value="">Day</option>{Array.from({ length: days }, (_, i) => <option key={i} value={two(i + 1)}>{i + 1}</option>)}</Select>
        <Select aria-label="Month" className="flex-1" value={x.month} onChange={(e) => set({ month: e.target.value, ...(Number(x.day) > (e.target.value === '02' ? 29 : ['04', '06', '09', '11'].includes(e.target.value) ? 30 : 31) ? { day: '' } : {}) })}><option value="">Month</option>{MONTHS.map((m, i) => <option key={m} value={two(i + 1)}>{m}</option>)}</Select>
      </div>
    </fieldset>
  )
}

'use client'
import { Pencil, Plus, Search } from 'lucide-react'
import Link from 'next/link'
import { useState } from 'react'
import { call } from '@/lib/client'
import { can } from '@/lib/perms'
import type { OutputOf } from '@/lib/server/actions'
import { ROLE_LABEL, ROLES, type Role } from '@/lib/types'
import { useAction, useDebounced, useSubmit } from './hooks'
import { Button } from './ui/button'
import { Badge, Card, CardTitle, Empty, Loading, PageHead, td, th } from './ui/card'
import { Dialog } from './ui/dialog'
import { Field, Input, Select, Toggle } from './ui/form'
import { useUser } from './user'

type Person = OutputOf<'staff.list'>[number]
const ABOUT: Record<Role, string> = {
  super_admin: 'Everything, always. Decides what the other roles may do',
  owner: 'Everything except changing permissions',
  manager: 'Everything except settings and staff. Approves refunds, cancellations and large discounts',
  cashier: 'Billing, orders, customers, cash register and expenses',
  kitchen: 'Kitchen screen, and marking items sold out',
  inventory: 'Stock, purchases, suppliers and recipes',
}

export function Staff({ cloud }: { cloud: boolean }) {
  const user = useUser()
  return (
    <>
      <PageHead title="Staff and log" />
      <div className="space-y-3">{can(user, 'staff') && <People cloud={cloud} />}<Logins /><Log /></div>
    </>
  )
}

function People({ cloud }: { cloud: boolean }) {
  const { data, reload } = useAction('staff.list', {})
  const [edit, setEdit] = useState<Person | 'new' | null>(null)
  return (
    <Card>
      <CardTitle title="People">{!cloud && <Button size="sm" onClick={() => setEdit('new')}><Plus /> Add person</Button>}</CardTitle>
      {!data ? <Loading /> : <ul className="divide-y">{data.map((p) => <li key={p.id} className="flex items-center gap-3 py-3"><span className="grid size-10 place-items-center rounded-full bg-lavender-soft font-bold text-[#4c3ab8]">{p.name.slice(0, 1).toUpperCase()}</span><span className="min-w-0 flex-1"><b className="block">{p.name}</b><span className="text-sm text-muted-foreground">{ROLE_LABEL[p.role]}. {ABOUT[p.role]}.</span></span>{!p.active && <Badge>Switched off</Badge>}{!cloud && <Button size="icon" variant="ghost" aria-label={`Edit ${p.name}`} onClick={() => setEdit(p)}><Pencil /></Button>}</li>)}</ul>}
      {edit && <PersonForm row={edit === 'new' ? null : edit} onClose={() => setEdit(null)} onDone={() => (setEdit(null), void reload())} />}
    </Card>
  )
}

function PersonForm({ row, onClose, onDone }: { row: Person | null; onClose: () => void; onDone: () => void }) {
  const [x, setX] = useState({ name: row?.name ?? '', role: row?.role ?? ('cashier' as Role), active: row?.active ?? true })
  const [pin, setPin] = useState('')
  const user = useUser()
  const { busy, submit } = useSubmit()
  return (
    <Dialog open onClose={onClose} title={row ? `Edit ${row.name}` : 'Add person'}>
      <form className="space-y-4 p-6" onSubmit={async (e) => (e.preventDefault(), (await submit(() => call('staff.save', { id: row?.id ?? null, ...x, pin: pin || null }), 'Saved')) && onDone())}>
        <Field label="Name"><Input required autoFocus maxLength={40} value={x.name} onChange={(e) => setX({ ...x, name: e.target.value })} /></Field>
        <Field label="Role" hint={`${ABOUT[x.role]}. Permissions can be changed in Settings.`}><Select value={x.role} onChange={(e) => setX({ ...x, role: e.target.value as Role })}>{ROLES.filter((r) => user.role === 'super_admin' || r === row?.role || (r !== 'super_admin' && r !== 'owner')).map((r) => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}</Select></Field>
        <Field label={row ? 'New PIN' : 'PIN'} hint={row ? 'Leave empty to keep the current one' : '4 to 8 digits'}><Input type="password" inputMode="numeric" autoComplete="new-password" required={!row} pattern="\d{4,8}" value={pin} onChange={(e) => setPin(e.target.value)} /></Field>
        {row && <Toggle label="Can sign in" checked={x.active} onChange={(active) => setX({ ...x, active })} />}
        <Button type="submit" className="w-full" disabled={busy}>Save</Button>
      </form>
    </Dialog>
  )
}

/** Who signed in, over the last days. The full history is in Reports. */
function Logins() {
  const { data } = useAction('logins.list', {})
  return (
    <Card>
      <CardTitle title="Login history" hint="The last 30. Reports has all of them, by date.">{<Link href="/reports#logins" className="text-sm font-bold underline">Full report</Link>}</CardTitle>
      {!data ? <Loading /> : !data.length ? <Empty title="Nobody has signed in yet" /> : (
        <div className="max-h-72 overflow-auto"><table className="w-full min-w-[34rem] text-sm"><tbody>{data.map((l) => (
          <tr key={l.id} className="border-b last:border-0"><td className={`${td} num whitespace-nowrap text-muted-foreground`}>{l.when}</td><td className={`${td} font-bold`}>{l.name}</td><td className={td}><Badge tone={l.action === 'login.failed' ? 'bad' : l.action === 'login.ok' ? 'good' : 'neutral'}>{{ 'login.ok': 'Signed in', 'login.failed': 'Wrong PIN', 'login.out': 'Signed out' }[l.action]}</Badge></td><td className={`${td} text-muted-foreground`}>{[l.device, l.address].filter(Boolean).join(', ')}</td></tr>
        ))}</tbody></table></div>
      )}
    </Card>
  )
}

function Log() {
  const [q, setQ] = useState('')
  const { data, setData } = useAction('audit.list', { q: useDebounced(q.trim()), before: null })
  const { busy, submit } = useSubmit()
  return (
    <Card className="p-0">
      <div className="flex flex-wrap items-center justify-between gap-3 p-5 pb-3">
        <div><h2 className="font-bold">Activity log</h2><p className="text-sm text-muted-foreground">Cancellations, refunds, discounts, price and settings changes. Nobody can edit or delete entries.</p></div>
        <div className="relative w-72"><Search className="absolute top-3.5 left-4 size-4 text-muted-foreground" /><Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Person, action or order" aria-label="Search the log" className="rounded-full pl-11" /></div>
      </div>
      {!data ? <Loading /> : !data.length ? <Empty title="Nothing found" /> : (
        <div className="overflow-x-auto px-2 pb-3"><table className="w-full min-w-[36rem] text-sm">
          <thead><tr className="border-b">{['Time', 'Person', 'What happened', 'Approved by'].map((h) => <th key={h} className={th}>{h}</th>)}</tr></thead>
          <tbody>{data.map((l) => <tr key={l.id} className="border-b last:border-0"><td className={`${td} num whitespace-nowrap`}>{l.when}</td><td className={`${td} font-bold`}>{l.user}</td><td className={td}>{l.orderId ? <Link className="underline" href={`/orders?open=${l.orderId}`}>{l.summary}</Link> : l.summary}</td><td className={td}>{l.approvedBy && l.approvedBy !== l.user ? l.approvedBy : ''}</td></tr>)}</tbody>
        </table>
        {data.length % 100 === 0 && <div className="p-3 text-center"><Button variant="outline" disabled={busy} onClick={() => submit(async () => setData([...data, ...(await call('audit.list', { q, before: data.at(-1)!.id }))]))}>Load more</Button></div>}</div>
      )}
    </Card>
  )
}

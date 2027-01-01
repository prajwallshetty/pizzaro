'use client'
import Link from 'next/link'
import { useState } from 'react'
import { money, rupees } from '@/lib/pricing'
import type { OutputOf } from '@/lib/server/actions'
import { dayLabel } from '@/lib/time'
import { Bars } from './charts'
import { useAction } from './hooks'
import { Period } from './period'
import { buttonVariants } from './ui/button'
import { Badge, Card, CardTitle, Empty, Loading, PageHead, td, th } from './ui/card'
import { Segmented, Select } from './ui/form'

type Data = OutputOf<'complimentary.get'>
const APPROVAL = { pin: "With a manager's PIN", own: 'Allowed to give away', unknown: 'Not recorded' }
const UNIT = { day: 'Daily', week: 'Weekly', month: 'Monthly' }
const plural = (n: number, one: string) => `${n} ${n === 1 ? one : `${one}s`}`

export function Complimentary({ today }: { today: string }) {
  const [range, setRange] = useState({ from: `${today.slice(0, 7)}-01`, to: today })
  const [reason, setReason] = useState('')
  const [user, setUser] = useState('')
  const [productId, setProduct] = useState(0)
  const [approval, setApproval] = useState<keyof typeof APPROVAL | ''>('')
  const { data: d, error } = useAction('complimentary.get', { ...range, reason: reason || undefined, user: user || undefined, productId: productId || undefined, approval: approval || undefined }, 60_000)
  // What is chosen stays in its list, also when the days change and it is not there any more.
  const keep = (all: string[] | undefined, v: string) => (v && !all?.includes(v) ? [v, ...(all ?? [])] : (all ?? []))
  return (
    <>
      <PageHead title="Complimentary" hint="What was given away for free, what it sells for and what it cost"><Period value={range} today={today} onChange={setRange} /></PageHead>
      <div className="mb-3 flex flex-wrap gap-2">
        <Select aria-label="Reason" className="w-44" value={reason} onChange={(e) => setReason(e.target.value)}><option value="">All reasons</option>{keep(d?.options.reasons, reason).map((r) => <option key={r}>{r}</option>)}</Select>
        <Select aria-label="Staff" className="w-40" value={user} onChange={(e) => setUser(e.target.value)}><option value="">All staff</option>{keep(d?.options.staff, user).map((r) => <option key={r}>{r}</option>)}</Select>
        <Select aria-label="Product" className="w-44" value={productId} onChange={(e) => setProduct(Number(e.target.value))}><option value={0}>All products</option>{!!productId && !d?.options.products.some((p) => p.id === productId) && <option value={productId}>Chosen product</option>}{d?.options.products.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</Select>
        <Select aria-label="Approval" className="w-52" value={approval} onChange={(e) => setApproval(e.target.value as typeof approval)}><option value="">Any approval</option>{(Object.keys(APPROVAL) as (keyof typeof APPROVAL)[]).map((a) => <option key={a} value={a}>{APPROVAL[a]}</option>)}</Select>
        <Link href="/reports#free" className={buttonVariants({ variant: 'outline', className: 'ml-auto' })}>Reports and Excel</Link>
      </div>
      {!d ? (error ? <Empty title="Could not work this out">{error}</Empty> : <Loading />) : !d.totals.bills ? <Card><Empty title="Nothing was given away">{reason || user || productId || approval ? 'Choose other filters or days.' : 'Complimentary bills of these days show up here.'}</Empty></Card> : <Body d={d} />}
    </>
  )
}

function Body({ d }: { d: Data }) {
  const t = d.totals
  const single = t.bills - t.orders
  return (
    <div className="space-y-3">
      <section aria-label="Totals" className="num grid grid-cols-2 gap-4 rounded-card bg-background p-5 md:grid-cols-5">
        <Figure label="Complimentary orders" value={String(t.orders)} note={single ? `and free items on ${plural(single, 'paid bill')}` : plural(t.qty, 'item')} />
        <Figure label="Menu value given free" value={rupees(t.worth)} note="Not counted as sales" />
        <Figure label="Ingredient cost" value={rupees(t.ingredients)} />
        <Figure label="Packaging cost" value={rupees(t.packaging)} note={t.other ? `and ${rupees(t.other)} other costs` : undefined} />
        <Figure label="Actual cost" value={rupees(t.cost)} note="What the restaurant spent" />
      </section>
      {d.uncosted.qty > 0 && <p className="rounded-2xl bg-warning-soft px-4 py-3 text-sm text-warning">{plural(d.uncosted.qty, 'item')} with a menu value of {rupees(d.uncosted.worth)} had no recipe, so the actual cost is higher than shown. <Link href="/inventory" className="font-semibold underline">Set recipes in Inventory</Link>; bills made from then on have a cost.</p>}
      <Periods d={d} />
      <div className="grid gap-3 min-[1700px]:grid-cols-2">
        <Card><CardTitle title="By reason" /><Split rows={d.reasons} first="Reason" /></Card>
        <Card><CardTitle title="By staff" hint="Who made the bill" /><Split rows={d.staff} first="Staff" /></Card>
      </div>
      <Card><CardTitle title="By product" /><Split rows={d.products} first="Product" /></Card>
      <Card className="p-0">
        <div className="p-5 pb-0"><CardTitle title="Bills" hint={d.more ? `The latest 300. ${d.more} more are in the report.` : undefined} /></div>
        <div className="overflow-x-auto px-2 pb-2"><table className="num w-full min-w-[60rem] text-sm">
          <thead><tr className="border-b">{['Bill', 'Reason', 'Given to', 'Items', 'Created by', 'Approved by'].map((h) => <th key={h} className={th}>{h}</th>)}{['Menu value', 'Actual cost'].map((h) => <th key={h} className={`${th} text-right`}>{h}</th>)}</tr></thead>
          <tbody>{d.bills.map((b) => (
            <tr key={b.id} className="border-b last:border-0">
              <td className={`${td} whitespace-nowrap`}><Link href={`/orders?open=${b.id}`} className="font-bold underline">{b.invoiceNo}</Link><span className="block text-xs text-muted-foreground">{b.when}</span></td>
              <td className={td}><Badge tone={b.whole ? 'lavender' : 'neutral'}>{b.reason}</Badge>{b.note && <span className="mt-1 block text-xs text-muted-foreground">{b.note}</span>}</td>
              <td className={td}>{b.recipient || (b.mobile ? '' : '-')}{b.mobile && <span className="block text-xs text-muted-foreground">{b.mobile}</span>}</td>
              <td className={`${td} max-w-64`}>{b.items}</td>
              <td className={td}>{b.user}</td>
              <td className={td}>{b.by || 'Not recorded'}{b.approval === 'pin' && <span className="block text-xs text-muted-foreground">with PIN</span>}</td>
              <td className={`${td} text-right`}>{money(b.worth)}</td><td className={`${td} text-right font-bold`}>{money(b.cost)}</td>
            </tr>
          ))}</tbody>
        </table></div>
      </Card>
    </div>
  )
}

const Figure = ({ label, value, note }: { label: string; value: string; note?: string }) => (
  <div><span className="block text-sm font-semibold text-muted-foreground">{label}</span><b className="mt-1 block text-2xl font-extrabold tracking-tight">{value}</b>{note && <span className="block text-xs text-muted-foreground">{note}</span>}</div>
)

function Periods({ d }: { d: Data }) {
  const [unit, setUnit] = useState<keyof typeof UNIT>('day')
  const [what, setWhat] = useState<'cost' | 'worth'>(d.totals.cost ? 'cost' : 'worth')
  const rows = d.periods[unit]
  const label = (n: string) => unit === 'month' ? new Date(`${n}T00:00:00Z`).toLocaleDateString('en-GB', { month: 'short', year: 'numeric', timeZone: 'UTC' }) : unit === 'week' ? `Week of ${dayLabel(n)}` : dayLabel(n)
  const shown = rows.slice(-31)
  return (
    <Card>
      <CardTitle title={what === 'cost' ? 'Actual cost over time' : 'Menu value over time'} hint={rows.length > shown.length ? 'The last 31' : 'Only days on which something was given away'}>
        <div className="flex flex-wrap justify-end gap-2">
          <Segmented label="Figure" value={what} onChange={setWhat} options={[{ value: 'cost', label: 'Actual cost' }, { value: 'worth', label: 'Menu value' }]} />
          <Segmented label="Per" value={unit} onChange={setUnit} options={(Object.keys(UNIT) as (keyof typeof UNIT)[]).map((value) => ({ value, label: UNIT[value] }))} />
        </div>
      </CardTitle>
      <Bars caption={`${UNIT[unit]} figures`} every={shown.length > 10 ? 3 : 1} bars={shown.map((p) => ({ key: unit === 'month' ? label(p.name) : `${Number(p.name.slice(8))}/${Number(p.name.slice(5, 7))}`, label: label(p.name), value: p[what], detail: `menu value ${rupees(p.worth)}, cost ${rupees(p.cost)}, ${plural(p.bills, 'bill')}` }))} />
    </Card>
  )
}

function Split({ rows, first }: { rows: Data['reasons']; first: string }) {
  return (
    <div className="overflow-x-auto"><table className="num w-full min-w-[30rem] text-sm">
      <thead><tr className="border-b"><th className={th}>{first}</th>{['Bills', 'Items', 'Menu value', 'Ingredients', 'Packaging and other', 'Actual cost'].map((h) => <th key={h} className={`${th} text-right`}>{h}</th>)}</tr></thead>
      <tbody>{rows.map((r) => <tr key={r.name} className="border-b last:border-0"><td className={`${td} font-bold`}>{r.name}</td><td className={`${td} text-right`}>{r.bills}</td><td className={`${td} text-right`}>{r.qty}</td><td className={`${td} text-right`}>{money(r.worth)}</td><td className={`${td} text-right`}>{money(r.ingredients)}</td><td className={`${td} text-right`}>{money(r.packaging + r.other)}</td><td className={`${td} text-right font-bold`}>{money(r.cost)}</td></tr>)}</tbody>
    </table></div>
  )
}

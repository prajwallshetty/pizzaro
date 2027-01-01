'use client'
import { ArrowDownRight, ArrowUpRight, Banknote, Star, BadgePercent, Landmark, Plus, Receipt, TrendingUp, Wallet, XCircle } from 'lucide-react'
import Link from 'next/link'
import { useState } from 'react'
import type { ReactNode } from 'react'
import { rupees } from '@/lib/pricing'
import type { OutputOf } from '@/lib/server/actions'
import { dayLabel } from '@/lib/time'
import { TYPE_LABEL } from '@/lib/types'
import { cn } from '@/lib/utils'
import { Bars, Parts, SERIES } from './charts'
import { useAction } from './hooks'
import { PayBadge, StatusBadge } from './orders'
import { buttonVariants } from './ui/button'
import { Badge, Card, CardTitle, Empty, Loading, PageHead } from './ui/card'
import { Segmented } from './ui/form'
import { useMethods } from './user'

const SPAN = { day: ['Today', 'Today'], week: ['This week', 'This week'], month: ['This month', 'This month'] } as const

export function Dashboard({ first, cloud }: { first: OutputOf<'dashboard.get'>; cloud: boolean }) {
  const [span, setSpan] = useState<keyof typeof SPAN>('day')
  const { label } = useMethods()
  const d = useAction('dashboard.get', { span }, 15_000).data ?? first
  const recent = useAction('orders.list', {}, 15_000).data
  const versus = { day: `last ${dayLabel(d.today).slice(0, 3)}`, week: 'the week before', month: 'the month before' }[d.span]
  const now = SPAN[d.span][1]
  const hours = d.hours.length ? Array.from({ length: Math.max(...d.hours.map((h) => h.hour)) - Math.min(...d.hours.map((h) => h.hour)) + 1 }, (_, i) => i + Math.min(...d.hours.map((h) => h.hour))) : []
  const name = (h: number) => `${h % 12 || 12} ${h < 12 ? 'am' : 'pm'}`
  return (
    <>
      <PageHead title={now} hint={(d.span === 'day' ? '' : `${dayLabel(d.from)} to `) + new Date(`${d.today}T00:00:00Z`).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })}>
        <Segmented label="Period" className="bg-background" value={span} onChange={setSpan} options={[{ value: 'day', label: 'Today' }, { value: 'week', label: 'This week' }, { value: 'month', label: 'This month' }]} />
        <Link href="/reports" className={buttonVariants({ variant: 'outline' })}>All reports</Link>
        {!cloud && <Link href="/pos?new=1" className={buttonVariants()}><Plus /> New order</Link>}
      </PageHead>
      <div className="grid gap-3 xl:grid-cols-[1fr_20rem]">
        <div className="min-w-0 space-y-3">
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <Kpi icon={<TrendingUp />} tone="bg-orange-soft text-orange" label="Net sales" value={rupees(d.now.net)} now={d.now.net} before={d.before.net} versus={versus} />
            <Kpi icon={<Receipt />} tone="bg-blue-soft text-blue" label="Bills" value={String(d.now.bills)} now={d.now.bills} before={d.before.bills} versus={versus} />
            <Kpi icon={<Wallet />} tone="bg-lavender-soft text-[#5b48d0]" label="Average bill" value={rupees(d.now.average)} now={d.now.average} before={d.before.average} versus={versus} />
            <Kpi icon={<Banknote />} tone="bg-green-soft text-green" label="Profit, estimated" value={rupees(d.profit.profit)} note={d.profit.food || !d.now.bills ? 'After ingredients and expenses' : 'Without ingredient cost: set recipes in Inventory'} />
          </div>
          <section aria-label="Orders and collections" className="num grid grid-cols-2 gap-x-4 gap-y-4 rounded-card bg-background p-5 sm:grid-cols-3 2xl:grid-cols-6">
            <Count label="Closed orders" value={String(d.bills.closed)} note={d.bills.refunded ? `${d.bills.refunded} refunded` : now} />
            <Count label="Paid invoices" value={String(d.bills.paid)} />
            <Count label="Partially paid" value={String(d.bills.partial)} />
            <Count label="Unpaid invoices" value={String(d.bills.unpaid)} />
            <Count label="Outstanding, all dates" value={rupees(d.due.total)} note={`${d.due.count} ${d.due.count === 1 ? 'invoice' : 'invoices'}`} href="/payments" />
            <Count label={d.span === 'day' ? "Today's collections" : `Collections ${now.toLowerCase()}`} value={rupees(d.collected.total)} note={d.collected.later ? `${rupees(d.collected.later)} of it for Pay later` : 'Money that came in'} />
          </section>
          <div className="num flex flex-wrap gap-x-8 gap-y-2 rounded-card bg-background px-5 py-3.5 text-sm">
            <Fact icon={<BadgePercent />} label="Discounts" value={rupees(d.now.discount)} />
            <Fact icon={<Landmark />} label="GST collected" value={rupees(d.now.gst)} />
            <Fact icon={<ArrowDownRight />} label="Refunds" value={rupees(d.now.refunds)} />
            <Fact icon={<XCircle />} label="Cancelled" value={`${d.cancelled.count}, ${rupees(d.cancelled.total)}`} />
          </div>
          <Given g={d.given} span={now} />
          <div className="grid gap-3 lg:grid-cols-2">
            <Card>
              <CardTitle title={d.span === 'month' ? 'Sales this month' : 'Sales, last 14 days'} hint={`${rupees(d.trend.reduce((a, t) => a + t.total, 0))} in total`} />
              <Bars caption="Sales per day" every={d.trend.length > 20 ? 4 : d.trend.length > 8 ? 2 : 1} bars={d.trend.map((t) => ({ key: String(Number(t.date.slice(8))), label: t.label, value: t.total, detail: `${rupees(t.total)}, ${t.bills} bills` }))} />
            </Card>
            <Card>
              <CardTitle title="Sales by hour" hint={now} />
              {hours.length ? (
                <Bars caption="Sales per hour" every={hours.length > 8 ? 2 : 1} bars={hours.map((h) => {
                  const x = d.hours.find((y) => y.hour === h)
                  return { key: name(h), label: `${name(h)} to ${name((h + 1) % 24)}`, value: x?.total ?? 0, detail: `${rupees(x?.total ?? 0)}, ${x?.bills ?? 0} bills` }
                })} />
              ) : <Empty title="No sales yet">The first bill shows up here.</Empty>}
            </Card>
            <Card>
              <CardTitle title="Payments received" hint={`${now}, before refunds`} />
              <Parts slices={d.payments.map((p, i) => ({ key: p.method, label: label(p.method), value: p.amount, color: SERIES[i] ?? '#8a93a6', note: p.count ? `${p.count}` : '' }))} />
              {d.now.refunds > 0 && <p className="num mt-3 border-t pt-3 text-sm">Refunded: <b>{rupees(d.now.refunds)}</b></p>}
            </Card>
            <Card>
              <CardTitle title="Order types" hint={`${now}, by sales`} />
              <Parts slices={d.types.map((t, i) => ({ key: t.type, label: TYPE_LABEL[t.type], value: t.total, color: SERIES[i], note: t.count ? `${t.count}` : '' }))} />
            </Card>
          </div>
          <div className="grid gap-3 lg:grid-cols-2">
            <Card><CardTitle title="Categories" hint={now} /><Rank rows={d.categories.map((c) => ({ name: c.name, value: c.total, note: `${c.qty} sold` }))} /></Card>
            <Card><CardTitle title="Cashiers" hint={now} /><Rank rows={d.cashiers.map((c) => ({ name: c.name, value: c.total, note: `${c.bills} bills` }))} /></Card>
          </div>
          <Card>
            <CardTitle title="Latest orders"><Link href="/orders" className="text-sm font-bold underline">See all</Link></CardTitle>
            {!recent ? <Loading /> : !recent.orders.length ? <Empty title="No orders yet" /> : (
              <ul className="divide-y">
                {recent.orders.slice(0, 6).map((o) => (
                  <li key={o.id}>
                    <Link href={`/orders?open=${o.id}`} className="-mx-2 flex items-center gap-3 rounded-xl px-2 py-3 hover:bg-muted">
                      <b className="num w-14">{o.orderNo}</b>
                      <span className="min-w-0 flex-1 truncate text-sm text-muted-foreground">{o.summary}</span>
                      <span className="hidden text-sm text-muted-foreground sm:block">{TYPE_LABEL[o.type]}</span>
                      {o.status === 'confirmed' ? <PayBadge o={o} /> : <StatusBadge o={o} />}
                      <b className="num w-20 text-right">{rupees(o.total)}</b>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>
        <div className="grid content-start gap-3 md:grid-cols-2 xl:grid-cols-1">
          <section className="rounded-card bg-gradient-to-br from-[#cfc6ff] via-[#f3d3e6] to-[#ffc3a3] p-5">
            <p className="font-bold">Cash register</p>
            {d.shift ? (
              <>
                <p className="num mt-3 text-4xl font-extrabold tracking-tight">{rupees(d.shift.summary.expectedCash)}</p>
                <p className="text-sm">should be in the drawer</p>
                <p className="mt-3 text-sm">Open since {d.shift.openedWhen}, {d.shift.openedBy}</p>
              </>
            ) : <p className="mt-3 text-xl font-bold">Closed</p>}
            <Link href="/register" className={cn(buttonVariants({ size: 'sm' }), 'mt-4')}>{d.shift || cloud ? 'Go to register' : 'Open or review'}</Link>
          </section>
          <Ratings f={d.feedback} span={now} />
          <Card>
            <CardTitle title="Best sellers" hint={now} />
            {!d.top.length ? <p className="text-sm text-muted-foreground">Nothing sold yet.</p> : (
              <ol className="space-y-3">
                {d.top.map((p) => (
                  <li key={p.name} className="flex items-center gap-3">
                    {p.image ? <img src={p.image} alt="" className="size-12 rounded-xl object-cover" /> : <span aria-hidden className="grid size-12 place-items-center rounded-xl bg-muted font-extrabold text-muted-foreground/60">{p.name.slice(0, 2)}</span>}
                    <span className="min-w-0 flex-1"><span className="block truncate font-bold">{p.name}</span><span className="num text-sm text-muted-foreground">{rupees(p.total)}</span></span>
                    <b className="num">{p.qty} sold</b>
                  </li>
                ))}
              </ol>
            )}
          </Card>
          <Card>
            <CardTitle title="Least sold" hint={now}><Link href="/reports#slow" className="text-sm font-bold underline">All</Link></CardTitle>
            {!d.now.bills ? <p className="text-sm text-muted-foreground">Nothing sold yet.</p> : <ul className="num space-y-2 text-sm">{d.least.map((p) => <li key={p.name} className="flex justify-between gap-3"><span className="truncate font-semibold">{p.name}</span><span className="text-muted-foreground">{p.qty} sold</span></li>)}</ul>}
          </Card>
          {d.drafts.count > 0 && (
            <Card><CardTitle title="Orders on hold" hint={`${d.drafts.count} worth ${rupees(d.drafts.total)}`} /><Link href="/orders?status=draft" className={buttonVariants({ variant: 'outline', size: 'sm' })}>Show them</Link></Card>
          )}
          <Card>
            <CardTitle title="Stock running low"><Link href="/inventory" className="text-sm font-bold underline">Inventory</Link></CardTitle>
            {!d.lowStock.length ? <p className="text-sm text-muted-foreground">Nothing is below its limit.</p> : (
              <ul className="space-y-2.5 text-sm">
                {d.lowStock.slice(0, 8).map((s) => <li key={s.id} className="flex items-center justify-between gap-2"><span className="font-semibold">{s.name}</span><Badge tone={s.total <= 0 ? 'bad' : 'warn'} className="num">{s.total <= 0 ? 'Out of stock' : `${s.total} ${s.unit} left`}</Badge></li>)}
              </ul>
            )}
          </Card>
        </div>
      </div>
    </>
  )
}

const Fact = ({ icon, label, value }: { icon: ReactNode; label: string; value: string }) => <span className="flex items-center gap-2 [&_svg]:size-4 [&_svg]:text-muted-foreground">{icon}<span className="text-muted-foreground">{label}</span><b>{value}</b></span>

function Count({ label, value, note, href }: { label: string; value: string; note?: string; href?: string }) {
  const body = <><span className="block text-sm leading-tight font-semibold text-muted-foreground">{label}</span><b className="mt-1 block text-xl font-extrabold tracking-tight">{value}</b>{note && <span className={cn('block text-xs text-muted-foreground', href && 'underline')}>{note}</span>}</>
  return href ? <Link href={href}>{body}</Link> : <div>{body}</div>
}

/** Food given away: never part of the sales or of what customers owe. */
function Given({ g, span }: { g: OutputOf<'dashboard.get'>['given']; span: string }) {
  return (
    <Card>
      <CardTitle title="Complimentary" hint={`${span}, not counted as sales`}><Link href="/complimentary" className="text-sm font-bold underline">Details</Link></CardTitle>
      <div className="num grid grid-cols-2 gap-4 sm:grid-cols-4">
        <Count label="Complimentary orders" value={String(g.orders)} note={g.bills > g.orders ? `and free items on ${g.bills - g.orders} ${g.bills - g.orders === 1 ? 'paid bill' : 'paid bills'}` : undefined} />
        <Count label="Free food, menu value" value={rupees(g.worth)} />
        <Count label="Actual cost" value={rupees(g.cost)} note={g.uncosted ? `${g.uncosted} ${g.uncosted === 1 ? 'item has' : 'items have'} no recipe, so it is more` : undefined} />
        <Count label="Ingredients / packaging" value={`${rupees(g.ingredients)} / ${rupees(g.packaging + g.other)}`} />
      </div>
      {g.bills > 0 && (
        <div className="num mt-4 grid gap-x-8 gap-y-4 border-t pt-4 text-sm sm:grid-cols-2">
          <div><p className="mb-2 font-bold">Given most often</p><ul className="space-y-1.5">{g.top.map((p) => <li key={p.name} className="flex justify-between gap-3"><span className="truncate">{p.name}</span><b>{p.qty}</b></li>)}</ul></div>
          <div><p className="mb-2 font-bold">Cost by reason</p><ul className="space-y-1.5">{g.reasons.map((r) => <li key={r.name} className="flex justify-between gap-3"><span className="truncate">{r.name} <span className="text-muted-foreground">menu value {rupees(r.worth)}</span></span><b>{rupees(r.cost)}</b></li>)}</ul></div>
        </div>
      )}
    </Card>
  )
}

/** One measure, largest first. */
function Rank({ rows }: { rows: { name: string; value: number; note: string }[] }) {
  if (!rows.length) return <p className="text-sm text-muted-foreground">Nothing sold yet.</p>
  return (
    <ul className="space-y-3">{rows.slice(0, 6).map((r) => (
      <li key={r.name} className="text-sm">
        <span className="flex justify-between gap-3"><span className="truncate font-semibold">{r.name} <span className="num font-medium text-muted-foreground">{r.note}</span></span><b className="num">{rupees(r.value)}</b></span>
        <span className="mt-1.5 block h-1.5 rounded-full bg-muted"><span className="block h-full rounded-full bg-lavender" style={{ width: `${rows[0].value ? (r.value / rows[0].value) * 100 : 0}%` }} /></span>
      </li>
    ))}</ul>
  )
}

function Kpi({ icon, tone, label, value, now, before, versus, note }: { icon: ReactNode; tone: string; label: string; value: string; now?: number; before?: number; versus?: string; note?: string }) {
  const change = before ? Math.round(((now! - before) / before) * 100) : null
  return (
    <Card className="p-4">
      <div className="flex items-center gap-2.5"><span className={cn('grid size-10 shrink-0 place-items-center rounded-full [&_svg]:size-5', tone)}>{icon}</span><span className="text-sm leading-tight font-semibold text-muted-foreground">{label}</span></div>
      <p className="num mt-3 text-2xl font-extrabold tracking-tight sm:text-3xl">{value}</p>
      <p className="mt-1 text-xs text-muted-foreground">
        {change !== null ? <span className={cn('inline-flex items-center gap-0.5 font-bold', change >= 0 ? 'text-green-ink' : 'text-danger')}>{change >= 0 ? <ArrowUpRight className="size-3.5" /> : <ArrowDownRight className="size-3.5" />}{Math.abs(change)}% <span className="font-medium text-muted-foreground">vs {versus}</span></span> : (note ?? `No sales ${versus}`)}
      </p>
    </Card>
  )
}

/** What customers said through the QR code on the bill. */
function Ratings({ f, span }: { f: OutputOf<'dashboard.get'>['feedback']; span: string }) {
  const most = Math.max(1, ...f.spread.map((s) => s.count))
  return (
    <Card>
      <CardTitle title="Customer ratings" hint={span}><Link href="/feedback" className="text-sm font-bold underline">All</Link></CardTitle>
      {!f.count ? <p className="text-sm text-muted-foreground">No ratings yet. Customers scan the QR code on their bill. <Link href="/settings#feedback" className="font-semibold underline">Set it up</Link></p> : (
        <>
          <div className="flex items-end gap-3">
            <p className="num flex items-center gap-1.5 text-4xl font-extrabold tracking-tight">{f.overall!.toFixed(1)}<Star className="size-7 fill-orange text-orange" /></p>
            <p className="num pb-1 text-sm text-muted-foreground">of 5, from {f.count} {f.count === 1 ? 'rating' : 'ratings'}</p>
          </div>
          <dl className="num mt-3 grid grid-cols-2 gap-2 text-sm">{([['Food', f.food], ['Service', f.service]] as const).map(([l, v]) => <div key={l} className="flex justify-between rounded-xl bg-muted px-3 py-2"><dt className="text-muted-foreground">{l}</dt><dd className="font-bold">{v === null ? '-' : v.toFixed(1)}</dd></div>)}</dl>
          <ul className="num mt-3 space-y-1.5 text-sm">{f.spread.map((s) => (
            <li key={s.stars} className="flex items-center gap-2"><span className="w-12 text-muted-foreground">{s.stars} {s.stars === 1 ? 'star' : 'stars'}</span><span className="h-2 flex-1 rounded-full bg-muted"><span className="block h-full rounded-full bg-lavender" style={{ width: `${(s.count / most) * 100}%` }} /></span><b className="w-6 text-right">{s.count}</b></li>
          ))}</ul>
          {f.latest.length > 0 && <ul className="mt-3 divide-y border-t text-sm">{f.latest.map((x) => (
            <li key={x.id}><Link href={`/orders?open=${x.id}`} className="block py-2.5 hover:underline"><span className={cn('num font-bold', x.overall <= 2 && 'text-danger')}>{x.overall} of 5</span> <span className="break-words">{x.comment}</span><span className="num block text-xs text-muted-foreground">Order {x.orderNo}, {x.when}</span></Link></li>
          ))}</ul>}
        </>
      )}
    </Card>
  )
}

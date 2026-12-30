'use client'
import { Check, Phone, Search, Star } from 'lucide-react'
import Link from 'next/link'
import { useRouter, useSearchParams } from 'next/navigation'
import { useEffect, useState } from 'react'
import { call } from '@/lib/client'
import { can } from '@/lib/perms'
import { rupees } from '@/lib/pricing'
import type { FeedbackFilter, FeedbackRow } from '@/lib/server/feedback'
import { addDays } from '@/lib/time'
import { cn } from '@/lib/utils'
import { useAction, useDebounced, useSubmit } from './hooks'
import { Period } from './period'
import { Button, buttonVariants } from './ui/button'
import { Badge, Card, CardTitle, Empty, Loading, PageHead } from './ui/card'
import { Dialog } from './ui/dialog'
import { Field, Input, Segmented, Select, Textarea, Toggle } from './ui/form'
import { useUser } from './user'

const one = (n: number | null) => (n === null ? '-' : n.toFixed(1))
/** What customers said through the QR code on their bill, and what was done about it. */
export function FeedbackPage({ today, cloud }: { today: string; cloud: boolean }) {
  const params = useSearchParams()
  const router = useRouter()
  const [range, setRange] = useState({ from: addDays(today, -29), to: today })
  const [rating, setRating] = useState<FeedbackFilter['rating']>('all')
  const [state, setState] = useState<FeedbackFilter['state']>('all')
  const [q, setQ] = useState('')
  const [open, setOpen] = useState<number | null>(Number(params.get('open')) || null)
  const { data, error, reload } = useAction('feedback.list', { ...range, rating, state, q: useDebounced(q.trim()) }, 30_000)
  useEffect(() => {
    if (params.get('open')) (setOpen(Number(params.get('open'))), router.replace('/feedback'))
  }, [params, router])
  if (!data) return error ? <Empty title="Could not load the feedback">{error}</Empty> : <Loading />
  const s = data.stats
  const most = Math.max(1, ...s.spread.map((x) => x.count))
  return (
    <>
      <PageHead title="Feedback" hint="From the QR code on the bill"><Period value={range} today={today} onChange={setRange} /></PageHead>
      <div className="mb-3 grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        {([['Ratings', String(s.count), s.low ? `${s.low} low` : 'None low'], ['Average of all stars', one(s.average), 'of 5'], ['Overall', one(s.overall), 'of 5'], ['Food', one(s.food), 'of 5'], ['Service', one(s.service), 'of 5'], ['Satisfied', s.satisfied === null ? '-' : `${s.satisfied}%`, 'gave 4 or 5 stars']] as const).map(([l, v, hint]) => (
          <Card key={l} className="p-4"><p className="text-sm font-semibold text-muted-foreground">{l}</p><p className="num mt-1 text-2xl font-extrabold tracking-tight">{v}</p><p className="num text-xs text-muted-foreground">{hint}</p></Card>
        ))}
      </div>
      {s.count > 0 && (
        <div className="mb-3 grid gap-3 lg:grid-cols-[1.6fr_1fr]">
          <Card><CardTitle title="Overall rating over time" hint="Average per day or group of days" /><Trend points={s.trend} /></Card>
          <Card><CardTitle title="Stars given" /><ul className="num space-y-2.5 text-sm">{s.spread.map((x) => <li key={x.stars} className="flex items-center gap-2"><span className="w-12 text-muted-foreground">{x.stars} {x.stars === 1 ? 'star' : 'stars'}</span><span className="h-2 flex-1 rounded-full bg-muted"><span className="block h-full rounded-full bg-lavender" style={{ width: `${(x.count / most) * 100}%` }} /></span><b className="w-8 text-right">{x.count}</b></li>)}</ul></Card>
        </div>
      )}
      <Card className="p-0">
        <div className="flex flex-wrap items-center gap-2 p-4">
          <div className="relative min-w-48 flex-1"><Search className="absolute top-3.5 left-4 size-4 text-muted-foreground" /><Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Bill or order number" aria-label="Search by bill" className="rounded-full pl-11" /></div>
          <Select aria-label="Rating" className="w-36" value={rating} onChange={(e) => setRating(e.target.value as typeof rating)}><option value="all">All ratings</option><option value="low">Low ratings</option>{[5, 4, 3, 2, 1].map((n) => <option key={n} value={n}>{n} {n === 1 ? 'star' : 'stars'}</option>)}</Select>
          <Segmented label="Follow-up" value={state} onChange={setState} options={[{ value: 'all', label: 'All' }, { value: 'open', label: 'Open' }, { value: 'resolved', label: 'Resolved' }]} />
        </div>
        {!data.rows.length ? <Empty title="No feedback here">{s.count ? 'Change the filters to see more.' : 'Customers scan the QR code on their bill to rate a visit.'}</Empty> : (
          <ul className="divide-y">{data.rows.map((f) => (
            <li key={f.id}><button className="flex w-full flex-wrap items-start gap-x-4 gap-y-1 px-5 py-3.5 text-left hover:bg-muted" onClick={() => setOpen(f.id)}>
              <Stars n={f.overall} low={f.low} />
              <span className="min-w-48 flex-1"><span className="block break-words">{f.comment || <span className="text-muted-foreground">No comment</span>}</span><span className="num block text-sm text-muted-foreground">{[f.invoiceNo, f.when, f.food && `food ${f.food}`, f.service && `service ${f.service}`, f.name].filter(Boolean).join(', ')}</span></span>
              <span className="flex flex-wrap gap-1">{f.assignedTo && !f.resolved && <Badge tone="blue">{f.assignedTo}</Badge>}{f.resolved ? <Badge tone="good"><Check />Resolved</Badge> : f.low && <Badge tone="bad">Needs a reply</Badge>}</span>
            </button></li>
          ))}</ul>
        )}
      </Card>
      {open && <Follow key={open} id={open} range={range} listed={data.rows.find((r) => r.id === open)} staff={data.staff} cloud={cloud} onClose={() => (setOpen(null), void reload())} />}
    </>
  )
}

const Stars = ({ n, low }: { n: number; low: boolean }) => <span role="img" aria-label={`${n} of 5 stars`} className="flex pt-0.5">{[1, 2, 3, 4, 5].map((i) => <Star key={i} className={cn('size-4', i > n ? 'text-border' : low ? 'fill-danger text-danger' : 'fill-orange text-orange')} />)}</span>

/** One line from 1 to 5. Days without a rating leave a gap instead of pulling it down. */
function Trend({ points }: { points: { day: string; label: string; count: number; average: number | null }[] }) {
  const [at, setAt] = useState<number | null>(null)
  const [W, H] = [600, 150]
  const x = (i: number) => (points.length === 1 ? W / 2 : 8 + (i / (points.length - 1)) * (W - 16))
  const y = (v: number) => H - 8 - ((v - 1) / 4) * (H - 16)
  const rated = points.flatMap((p, i) => (p.average === null ? [] : [{ ...p, i, average: p.average }]))
  const shown = at === null ? null : points[at]
  return (
    <figure>
      <div className="flex gap-2">
        <div className="num relative w-3 text-xs text-muted-foreground" aria-hidden>{[5, 3, 1].map((v) => <span key={v} className="absolute -translate-y-1/2" style={{ top: `${(y(v) / H) * 100}%` }}>{v}</span>)}</div>
        <div className="relative flex-1" onMouseLeave={() => setAt(null)}>
          <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className="h-40 w-full" aria-hidden>
            {[1, 3, 5].map((v) => <line key={v} x1={0} x2={W} y1={y(v)} y2={y(v)} stroke="var(--color-border)" vectorEffect="non-scaling-stroke" />)}
            <polyline points={rated.map((p) => `${x(p.i)},${y(p.average)}`).join(' ')} fill="none" stroke="var(--color-blue)" strokeWidth={2} strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
          </svg>
          {rated.map((p) => <span key={p.day} className="pointer-events-none absolute size-2.5 -translate-1/2 rounded-full bg-blue ring-2 ring-white" style={{ left: `${(x(p.i) / W) * 100}%`, top: `${(y(p.average) / H) * 100}%` }} />)}
          <div className="absolute inset-0 flex">{points.map((p, i) => <button key={p.day} type="button" className="h-full flex-1 cursor-default" aria-label={`${p.label}: ${p.average === null ? 'no ratings' : `${one(p.average)} of 5 from ${p.count}`}`} onMouseEnter={() => setAt(i)} onFocus={() => setAt(i)} onBlur={() => setAt(null)} onClick={() => setAt(i)} />)}</div>
          {shown && <div role="tooltip" className="num pointer-events-none absolute top-0 z-10 -translate-x-1/2 rounded-xl bg-primary px-3 py-2 text-xs whitespace-nowrap text-white" style={{ left: `clamp(4rem, ${(x(at!) / W) * 100}%, calc(100% - 4rem))` }}><b className="block">{shown.label}</b>{shown.average === null ? 'No ratings' : `${one(shown.average)} of 5, ${shown.count} ${shown.count === 1 ? 'rating' : 'ratings'}`}</div>}
        </div>
      </div>
      <div className="mt-1 flex justify-between pl-5 text-xs text-muted-foreground" aria-hidden><span>{points[0]?.label}</span>{points.length > 1 && <span>{points.at(-1)!.label}</span>}</div>
      <details className="mt-3 text-sm"><summary className="w-fit cursor-pointer font-semibold text-muted-foreground">Show as table</summary><table className="num mt-2 w-full"><caption className="sr-only">Average rating over time</caption><tbody>{rated.map((p) => <tr key={p.day} className="border-t"><td className="py-1.5">{p.label}</td><td className="text-right">{one(p.average)} from {p.count}</td></tr>)}</tbody></table></details>
    </figure>
  )
}

function Follow({ id, range, listed, staff, cloud, onClose }: { id: number; range: { from: string; to: string }; listed: FeedbackRow | undefined; staff: string[]; cloud: boolean; onClose: () => void }) {
  // Opened from a notification, it may be outside the days on screen.
  const asked = useAction('feedback.list', { ...range, rating: 'all', state: 'all', open: id }, 0, !listed)
  const f = listed ?? asked.data?.rows[0]
  if (!f) return <Dialog open onClose={onClose} title="Feedback">{asked.data ? <Empty title="This feedback was not found" /> : asked.error ? <Empty title="Could not open it">{asked.error}</Empty> : <Loading />}</Dialog>
  return <FollowForm f={f} staff={staff} cloud={cloud} onClose={onClose} />
}
function FollowForm({ f, staff, cloud, onClose }: { f: FeedbackRow; staff: string[]; cloud: boolean; onClose: () => void }) {
  const [x, setX] = useState({ note: f.note, assignedTo: f.assignedTo, resolved: !!f.resolved })
  const { busy, submit } = useSubmit()
  const user = useUser()
  return (
    <Dialog open onClose={onClose} title={`Feedback for ${f.invoiceNo}`}>
      <form className="space-y-4 overflow-y-auto p-6" onSubmit={async (e) => (e.preventDefault(), (await submit(async () => (await call('feedback.follow', { id: f.id, ...x }), true), 'Saved')) && onClose())}>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1"><Stars n={f.overall} low={f.low} /><span className="num text-sm text-muted-foreground">{[f.food && `Food ${f.food}`, f.service && `Service ${f.service}`, f.when].filter(Boolean).join(', ')}</span></div>
        {f.comment && <p className="rounded-2xl bg-muted px-4 py-3 break-words">{f.comment}</p>}
        <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
          <span>{f.name || f.mobile ? <><b>{f.name}</b> <span className="num">{f.mobile}</span></> : <span className="text-muted-foreground">No name or number left</span>}</span>
          <span className="flex gap-2">{f.mobile && <a href={`tel:${f.mobile.replace(/ /g, '')}`} className={buttonVariants({ size: 'sm', variant: 'outline' })}><Phone /> Call</a>}{can(user, 'pos') && <Link href={`/orders?open=${f.id}`} className={buttonVariants({ size: 'sm', variant: 'outline' })}>Bill, {rupees(f.total)}</Link>}</span>
        </div>
        <Field label="Follow-up by"><Select disabled={cloud} value={x.assignedTo} onChange={(e) => setX({ ...x, assignedTo: e.target.value })}><option value="">Nobody yet</option>{[...new Set([...staff, ...(f.assignedTo ? [f.assignedTo] : [])])].map((n) => <option key={n}>{n}</option>)}</Select></Field>
        <Field label="Internal note" hint="Customers never see this"><Textarea disabled={cloud} rows={3} maxLength={500} value={x.note} onChange={(e) => setX({ ...x, note: e.target.value })} /></Field>
        <Toggle label="Resolved" hint={f.resolved ? `By ${f.resolved.by}, ${f.resolved.when}` : 'Nothing more has to be done'} checked={x.resolved} onChange={(resolved) => setX({ ...x, resolved })} />
        {!cloud && <Button type="submit" className="w-full" disabled={busy}>Save</Button>}
      </form>
    </Dialog>
  )
}

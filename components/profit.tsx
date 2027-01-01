'use client'
import { ArrowDownRight, ArrowUpRight, Pencil, Search } from 'lucide-react'
import Link from 'next/link'
import { useState } from 'react'
import { call } from '@/lib/client'
import { can } from '@/lib/perms'
import { money, rupees } from '@/lib/pricing'
import type { OutputOf } from '@/lib/server/actions'
import type { CostRow, Earned } from '@/lib/server/costing'
import { dayLabel } from '@/lib/time'
import { cn } from '@/lib/utils'
import { useAction, useSubmit } from './hooks'
import { Period } from './period'
import { Button } from './ui/button'
import { Badge, Card, CardTitle, Empty, Loading, PageHead, td, th } from './ui/card'
import { Dialog } from './ui/dialog'
import { Input, MoneyInput, Segmented } from './ui/form'
import { useUser } from './user'

type Data = OutputOf<'profit.get'>
const pc = (n: number | null) => (n === null ? '-' : `${n.toFixed(1)}%`)
const full = (p: { name: string; size: string }) => [p.name, p.size].filter(Boolean).join(', ')

export function Profit({ today, cloud }: { today: string; cloud: boolean }) {
  const [tab, setTab] = useState<'overview' | 'products' | 'changes' | 'costs'>('overview')
  const [range, setRange] = useState({ from: `${today.slice(0, 7)}-01`, to: today })
  const { data, error } = useAction('profit.get', range, 60_000)
  return (
    <>
      <PageHead title="Profitability" hint="What products leave over after their own costs">{tab !== 'costs' && <Period value={range} today={today} onChange={setRange} />}</PageHead>
      <Segmented label="Section" className="mb-3 w-fit max-w-full bg-background" value={tab} onChange={setTab} options={[{ value: 'overview', label: 'Overview' }, { value: 'products', label: 'Products sold' }, { value: 'changes', label: 'Cost changes' }, { value: 'costs', label: 'Product costs' }]} />
      {tab === 'costs' ? <Costs cloud={cloud} /> : !data ? (error ? <Empty title="Could not work this out">{error}</Empty> : <Loading />) : tab === 'overview' ? <Overview d={data} /> : tab === 'products' ? <Products d={data} /> : <Changes d={data} />}
    </>
  )
}

function Overview({ d }: { d: Data }) {
  const t = d.totals
  const known = d.products.filter((p) => p.costed)
  const by = (k: 'contribution' | 'margin') => [...known].sort((a, b) => (b[k] ?? 0) - (a[k] ?? 0))
  const given = d.given.worth > 0 && <p className="num rounded-2xl bg-lavender-soft px-4 py-3 text-sm">Not in these figures: food given away with a menu value of {rupees(d.given.worth)}, which cost {rupees(d.given.cost)}. <Link href="/complimentary" className="font-semibold underline">See Complimentary</Link></p>
  if (!d.products.length) return <Card><Empty title="Nothing sold in this period">Choose other days.</Empty></Card>
  if (!known.length) return <Card><Empty title="No costs yet">Products need a recipe before their contribution can be worked out. <Link className="font-semibold underline" href="/inventory">Set recipes in Inventory</Link>. Bills made before that stay without a cost.</Empty></Card>
  const steps: [string, number, string?][] = [['Sales without GST', t.revenue], ['Ingredients', -t.ingredients], ['Packaging', -t.packaging], ['Other costs per piece', -t.other]]
  return (
    <div className="space-y-3">
      {given}
      {d.uncosted.count > 0 && <p className="rounded-2xl bg-warning-soft px-4 py-3 text-sm text-warning">Sales of {rupees(d.uncosted.revenue)} from {d.uncosted.count} {d.uncosted.count === 1 ? 'product is' : 'products are'} left out here: there was no recipe when those bills were made. See Products sold.</p>}
      <div className="grid gap-3 lg:grid-cols-2">
        <Card>
          <CardTitle title="Contribution" hint="Products with a known cost" />
          <p className="num text-4xl font-extrabold tracking-tight">{rupees(t.contribution)} <span className="text-lg font-bold text-muted-foreground">{pc(t.margin)} margin</span></p>
          <dl className="num mt-4 space-y-1.5 text-sm">{steps.map(([l, v]) => <div key={l} className="flex justify-between"><dt className="text-muted-foreground">{l}</dt><dd className="font-semibold">{money(v)}</dd></div>)}<div className="flex justify-between border-t pt-1.5 font-bold"><dt>Contribution</dt><dd>{money(t.contribution)}</dd></div></dl>
        </Card>
        <Card>
          <CardTitle title="Running costs" hint="Contribution has to pay for these. It is not profit." />
          <dl className="num space-y-1.5 text-sm">
            {d.overheads.items.slice(0, 7).map((o) => <div key={o.name} className="flex justify-between gap-3"><dt className="text-muted-foreground">{o.name}</dt><dd className="font-semibold">{money(o.amount)}</dd></div>)}
            {!d.overheads.items.length && <p className="text-muted-foreground">No expenses or salaries recorded in this period.</p>}
            {d.overheads.items.length > 7 && <div className="flex justify-between"><dt className="text-muted-foreground">Others</dt><dd className="font-semibold">{money(d.overheads.items.slice(7).reduce((a, o) => a + o.amount, 0))}</dd></div>}
            <div className="flex justify-between border-t pt-1.5"><dt className="text-muted-foreground">Ingredients wasted</dt><dd className="font-semibold">{money(d.waste.total)}</dd></div>
            <div className="flex justify-between border-t pt-1.5 font-bold"><dt>Together</dt><dd>{money(d.overheads.total + d.waste.total)}</dd></div>
          </dl>
          <p className="mt-3 text-xs text-muted-foreground">Regular ingredient purchases should not be recorded as expenses too, or they count twice. For profit, see <Link href="/reports#profit" className="font-semibold underline">Profit estimate</Link>.</p>
        </Card>
      </div>
      <div className="grid gap-3 lg:grid-cols-2">
        <Card><CardTitle title="Leave the most" hint="Total contribution in this period" /><Rank rows={by('contribution').slice(0, 6).map((p) => ({ name: full(p), value: p.contribution, note: `${p.qty} sold`, text: rupees(p.contribution) }))} /></Card>
        <Card><CardTitle title="Leave the least" hint="Total contribution in this period" /><Rank rows={by('contribution').reverse().slice(0, 6).map((p) => ({ name: full(p), value: p.contribution, note: `${p.qty} sold`, text: rupees(p.contribution) }))} /></Card>
        <Card><CardTitle title="Highest margin" hint="Share of the price that is left" /><Rank max={100} rows={by('margin').slice(0, 6).map((p) => ({ name: full(p), value: p.margin ?? 0, note: `${rupees(p.perPiece)} each`, text: pc(p.margin) }))} /></Card>
        <Card><CardTitle title="Lowest margin" hint="Share of the price that is left" /><Rank max={100} rows={by('margin').reverse().slice(0, 6).map((p) => ({ name: full(p), value: p.margin ?? 0, note: `${rupees(p.perPiece)} each`, text: pc(p.margin) }))} /></Card>
      </div>
      <Card><CardTitle title="Categories" />
        <div className="overflow-x-auto"><table className="num w-full min-w-[36rem] text-sm">
          <thead><tr className="border-b"><th className={th}>Category</th>{['Sold', 'Sales without GST', 'Costs', 'Contribution', 'Margin'].map((h) => <th key={h} className={`${th} text-right`}>{h}</th>)}</tr></thead>
          <tbody>{d.categories.map((c) => <tr key={c.name} className="border-b last:border-0"><td className={`${td} font-bold`}>{c.name}</td><td className={`${td} text-right`}>{c.qty}</td><td className={`${td} text-right`}>{money(c.revenue)}</td><td className={`${td} text-right`}>{money(c.revenue - c.contribution)}</td><td className={`${td} text-right font-bold`}>{money(c.contribution)}</td><td className={`${td} text-right`}>{pc(c.margin)}</td></tr>)}</tbody>
        </table></div>
      </Card>
    </div>
  )
}

function Rank({ rows, max }: { rows: { name: string; value: number; note: string; text: string }[]; max?: number }) {
  const top = max ?? Math.max(1, ...rows.map((r) => r.value))
  return (
    <ul className="space-y-3">{rows.map((r) => (
      <li key={r.name} className="text-sm">
        <span className="flex justify-between gap-3"><span className="truncate font-semibold">{r.name} <span className="num font-medium text-muted-foreground">{r.note}</span></span><b className={cn('num', r.value < 0 && 'text-danger')}>{r.text}</b></span>
        <span className="mt-1.5 block h-1.5 rounded-full bg-muted"><span className="block h-full rounded-full bg-lavender" style={{ width: `${Math.max(0, Math.min(100, (r.value / top) * 100))}%` }} /></span>
      </li>
    ))}</ul>
  )
}

/** Next to how much of it is sold: a product can sell well and leave little. */
function Products({ d }: { d: Data }) {
  const [sort, setSort] = useState<'contribution' | 'qty' | 'margin' | 'revenue'>('contribution')
  const rows = [...d.products].sort((a, b) => Number(b.costed) - Number(a.costed) || (b[sort] ?? 0) - (a[sort] ?? 0) || b.without.revenue - a.without.revenue)
  const share = (n: number, all: number) => (all > 0 ? `${((n / all) * 100).toFixed(1)}%` : '-')
  const cell = (p: Earned, n: number) => (p.costed ? money(n) : '')
  return (
    <Card className="p-0">
      <div className="flex flex-wrap items-center gap-3 p-4"><span className="text-sm font-semibold">Order by</span><Segmented label="Order by" value={sort} onChange={setSort} options={[{ value: 'contribution', label: 'Contribution' }, { value: 'margin', label: 'Margin' }, { value: 'qty', label: 'Sold' }, { value: 'revenue', label: 'Sales' }]} /></div>
      {!rows.length ? <Empty title="Nothing sold in this period" /> : (
        <div className="overflow-x-auto px-2 pb-2"><table className="num w-full min-w-[60rem] text-sm">
          <thead><tr className="border-b"><th className={th}>Product</th>{['Sold', 'Sales without GST', 'Ingredients', 'Packaging, other', 'Contribution', 'Margin', 'Each', 'Share of sales', 'Share of contribution'].map((h) => <th key={h} className={`${th} text-right`}>{h}</th>)}</tr></thead>
          <tbody>{rows.map((p) => (
            <tr key={`${p.productId} ${p.size}`} className="border-b last:border-0">
              <td className={td}><b>{p.name}</b> {p.size}<span className="block text-xs text-muted-foreground">{p.category}</span></td>
              {p.costed ? <><td className={`${td} text-right`}>{p.qty}{p.without.qty > 0 && <span className="block text-xs text-muted-foreground">and {p.without.qty} without cost</span>}</td><td className={`${td} text-right`}>{money(p.revenue)}</td><td className={`${td} text-right`}>{cell(p, p.ingredients)}</td><td className={`${td} text-right`}>{cell(p, p.packaging + p.other)}</td><td className={cn(td, 'text-right font-bold', p.contribution < 0 && 'text-danger')}>{cell(p, p.contribution)}</td><td className={`${td} text-right`}>{pc(p.margin)}</td><td className={`${td} text-right`}>{money(p.perPiece)}</td><td className={`${td} text-right`}>{share(p.revenue, d.totals.revenue)}</td><td className={`${td} text-right`}>{share(p.contribution, d.totals.contribution)}</td></>
                : <><td className={`${td} text-right`}>{p.without.qty}</td><td className={`${td} text-right`}>{money(p.without.revenue)}</td><td className={`${td} text-muted-foreground`} colSpan={7}>Cost not known: no recipe when these bills were made</td></>}
            </tr>
          ))}</tbody>
          <tfoot><tr className="font-bold"><td className={td}>With known cost</td><td className={`${td} text-right`}>{d.totals.qty}</td><td className={`${td} text-right`}>{money(d.totals.revenue)}</td><td className={`${td} text-right`}>{money(d.totals.ingredients)}</td><td className={`${td} text-right`}>{money(d.totals.packaging + d.totals.other)}</td><td className={`${td} text-right`}>{money(d.totals.contribution)}</td><td className={`${td} text-right`}>{pc(d.totals.margin)}</td><td colSpan={3} /></tr></tfoot>
        </table></div>
      )}
      <p className="border-t px-5 py-3 text-xs text-muted-foreground">After discounts and refunds. Costs are the ones of the day each bill was made. Contribution is not profit: rent, salaries and other running costs come off it.</p>
    </Card>
  )
}

const Move = ({ percent }: { percent: number | null }) => percent === null ? <Badge>New</Badge> : <Badge tone={percent > 0 ? 'bad' : 'good'}>{percent > 0 ? <ArrowUpRight /> : <ArrowDownRight />}{Math.abs(percent).toFixed(1)}%</Badge>
function Changes({ d }: { d: Data }) {
  const each = (v: number, unit: string) => `₹${(v / 100).toFixed(v < 1000 ? 3 : 2)} / ${unit}`
  return (
    <div className="grid items-start gap-3 lg:grid-cols-2">
      <Card><CardTitle title="Ingredient prices" hint="Average cost, start to end of the period" />
        {!d.ingredientChanges.length ? <p className="text-sm text-muted-foreground">No price changed.</p> : <ul className="divide-y">{d.ingredientChanges.map((x) => <li key={x.name} className="flex items-center gap-3 py-2.5 text-sm"><span className="min-w-0 flex-1"><b>{x.name}</b><span className="num block text-muted-foreground">{each(x.before, x.unit)} to {each(x.after, x.unit)}, last on {dayLabel(x.at)}</span></span><Move percent={x.percent} /></li>)}</ul>}
      </Card>
      <Card><CardTitle title="What that did to products" hint="Ingredient cost of one, with today's recipes" />
        {!d.productChanges.length ? <p className="text-sm text-muted-foreground">No product got dearer or cheaper to make.</p> : <ul className="divide-y">{d.productChanges.slice(0, 30).map((x) => <li key={full(x)} className="flex items-center gap-3 py-2.5 text-sm"><span className="min-w-0 flex-1"><b>{x.name}</b> {x.size}<span className="num block text-muted-foreground">{money(x.before)} to {money(x.after)}, margin now {pc(x.margin)}</span></span><Move percent={x.percent} /></li>)}</ul>}
      </Card>
      <Card><CardTitle title="Wastage" hint={`${rupees(d.waste.total)} in this period`} />
        {!d.waste.items.length ? <p className="text-sm text-muted-foreground">Nothing was recorded as wasted.</p> : <ul className="num space-y-2 text-sm">{d.waste.items.map((w) => <li key={w.name} className="flex justify-between gap-3"><span><b>{w.name}</b> <span className="text-muted-foreground">{w.qty.toLocaleString('en-IN', { maximumFractionDigits: 3 })} {w.unit}</span></span><span className="font-semibold">{money(w.value)}</span></li>)}</ul>}
      </Card>
    </div>
  )
}

/** What every product costs today, and the costs that are not ingredients. */
function Costs({ cloud }: { cloud: boolean }) {
  const { data, error, reload } = useAction('costs.sheet', {}, 60_000)
  const [q, setQ] = useState('')
  const [edit, setEdit] = useState<number | null>(null)
  const user = useUser()
  if (!data) return error ? <Empty title="Could not load the costs">{error}</Empty> : <Loading />
  const rows = data.rows.filter((r) => `${r.name} ${r.category}`.toLowerCase().includes(q.trim().toLowerCase()))
  const may = !cloud && can(user, 'inventory')
  return (
    <Card className="p-0">
      <div className="flex flex-wrap items-center gap-3 p-4">
        <div className="relative min-w-56 flex-1"><Search className="absolute top-3.5 left-4 size-4 text-muted-foreground" /><Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search products" aria-label="Search products" className="rounded-full pl-11" /></div>
        <p className="text-sm text-muted-foreground">Ingredients come from the <Link href="/inventory" className="font-semibold underline">recipes</Link>. Combos depend on what is chosen, so they are only under Products sold.</p>
      </div>
      {!rows.length ? <Empty title="No products here" /> : (
        <div className="overflow-x-auto px-2 pb-2"><table className="num w-full min-w-[58rem] text-sm">
          <thead><tr className="border-b"><th className={th}>Product</th>{['Selling price', 'Without GST', 'Ingredients', 'Packaging', 'Other', 'Contribution', 'Margin'].map((h) => <th key={h} className={`${th} text-right`}>{h}</th>)}<th /></tr></thead>
          <tbody>{rows.map((r) => (
            <tr key={`${r.productId} ${r.sizeId}`} className="border-b last:border-0">
              <td className={td}><b>{r.name}</b> {r.size}</td>
              <td className={`${td} text-right`}>{money(r.price)}{r.originalPrice !== null && r.originalPrice > r.price && <s className="block text-xs text-muted-foreground">{money(r.originalPrice)}</s>}</td>
              <td className={`${td} text-right`}>{money(r.net)}</td>
              <td className={`${td} text-right`}>{r.costed ? money(r.ingredients) : <Badge>No recipe</Badge>}</td>
              <td className={`${td} text-right`}>{money(r.packaging)}</td><td className={`${td} text-right`}>{money(r.other)}</td>
              <td className={cn(td, 'text-right font-bold', r.costed && r.contribution < 0 && 'text-danger')}>{r.costed ? money(r.contribution) : ''}</td>
              <td className={`${td} text-right`}>{r.costed ? pc(r.margin) : ''}</td>
              <td className="w-12">{may && <button aria-label={`Costs of ${full(r)}`} className="grid size-10 place-items-center rounded-full hover:bg-muted" onClick={() => setEdit(r.productId)}><Pencil className="size-4" /></button>}</td>
            </tr>
          ))}</tbody>
        </table></div>
      )}
      {edit && <CostForm rows={data.rows.filter((r) => r.productId === edit)} onClose={() => setEdit(null)} onDone={() => (setEdit(null), void reload())} />}
    </Card>
  )
}

function CostForm({ rows, onClose, onDone }: { rows: CostRow[]; onClose: () => void; onDone: () => void }) {
  const [x, setX] = useState(rows.map((r) => ({ sizeId: r.sizeId, originalPrice: r.originalPrice, packaging: r.packaging || null, other: r.other || null })))
  const { busy, submit } = useSubmit()
  const set = (i: number, c: Partial<(typeof x)[number]>) => setX(x.map((y, n) => (n === i ? { ...y, ...c } : y)))
  return (
    <Dialog open onClose={onClose} title={`Costs of ${rows[0].name}`} className="sm:max-w-2xl">
      <form className="space-y-4 overflow-y-auto p-6" onSubmit={async (e) => (e.preventDefault(), (await submit(async () => (await call('costs.save', { productId: rows[0].productId, rows: x.map((y) => ({ ...y, packaging: y.packaging ?? 0, other: y.other ?? 0 })) }), true), 'Costs saved')) && onDone())}>
        <p className="text-sm text-muted-foreground">For one piece, from the next bill on. Bills already made keep the costs they had.</p>
        {rows.map((r, i) => {
          const left = r.net - r.ingredients - (x[i].packaging ?? 0) - (x[i].other ?? 0)
          return (
            <fieldset key={r.sizeId ?? 0} className="space-y-3 rounded-2xl bg-muted p-4">
              <legend className="sr-only">{r.size || r.name}</legend>
              <p className="num flex flex-wrap justify-between gap-2 font-bold"><span>{r.size || 'Every piece'}</span><span className="font-medium text-muted-foreground">Sold at {rupees(r.price)}, {rupees(r.net)} without GST</span></p>
              <div className="grid gap-3 sm:grid-cols-3">{([['packaging', 'Packaging'], ['other', 'Other costs'], ['originalPrice', 'Original price']] as const).map(([k, l]) => <label key={k} className="block text-sm font-semibold">{l}<MoneyInput className="mt-1.5" value={x[i][k]} placeholder="0" onChange={(v) => set(i, { [k]: v })} /></label>)}</div>
              <p className="num text-sm">{r.costed ? <>Ingredients {rupees(r.ingredients)}. Contribution <b className={cn(left < 0 && 'text-danger')}>{rupees(left)}</b>, {pc(r.net ? (left / r.net) * 100 : null)}</> : 'No recipe yet, so the contribution is not known.'}</p>
            </fieldset>
          )
        })}
        <p className="text-xs text-muted-foreground">Other costs are ones you pay again for every piece, such as a delivery app&apos;s fee. Rent, gas and salaries belong under Expenses. The original price is before a permanent price cut, only for comparison.</p>
        <Button type="submit" className="w-full" disabled={busy}>Save</Button>
      </form>
    </Dialog>
  )
}

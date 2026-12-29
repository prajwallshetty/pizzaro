import Link from 'next/link'
import { PinGate } from '@/components/pin-gate'
import { CloseDay, DatePick } from '@/components/report-actions'
import { isDate } from '@/lib/api'
import { isAdmin } from '@/lib/auth'
import { getDb } from '@/lib/db'
import { money, pct, rupees } from '@/lib/pricing'
import { dayReport, lastClosing, today } from '@/lib/reports'
import { PAYMENT_LABEL, PRINT_KIND_LABEL } from '@/lib/types'

export default async function Page({ searchParams }: { searchParams: Promise<{ date?: string }> }) {
  const db = getDb()
  if (!(await isAdmin(db))) return <PinGate />
  const asked = (await searchParams).date ?? null
  const now = today(db)
  const date = isDate(asked) ? asked : now
  const r = dayReport(db, date)
  const closing = lastClosing(db, date)
  const cash = r.payments.find((p) => p.method === 'cash')!.total

  return (
    <div className="h-full overflow-y-auto">
      <div className="num mx-auto max-w-5xl space-y-8 p-4 lg:p-8">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <h1 className="text-sm font-medium text-muted-foreground">Net sales</h1>
            <p className="text-5xl font-semibold tracking-tight">{rupees(r.total)}</p>
            <p className="mt-2 text-muted-foreground">
              {r.bills} bill{r.bills !== 1 && 's'}, {r.itemsSold} items{r.bills > 0 && `, ${rupees(Math.round(r.total / r.bills / 100) * 100)} average`}
            </p>
          </div>
          <DatePick date={date} max={now} />
        </div>

        <div className="grid gap-6 md:grid-cols-2">
          <Block title="How customers paid">
            {r.payments.map((p) => (
              <Line key={p.method} label={PAYMENT_LABEL[p.method]} sub={`${p.bills} bill${p.bills !== 1 ? 's' : ''}`} value={money(p.total)} />
            ))}
          </Block>
          <Block title="Tax and discounts">
            <Line label="Item sales" value={money(r.subtotal)} />
            <Line label="Discounts" value={money(-r.discount)} />
            <Line label="Taxable value" value={money(r.taxable)} />
            {r.taxGroups.map((g) => (
              <Line key={g.bps} label={`GST ${pct(g.bps)}`} sub={`CGST ${money(g.cgst)} + SGST ${money(g.sgst)}`} value={money(g.cgst + g.sgst)} />
            ))}
            <Line label="Round off" value={money(r.roundOff)} />
          </Block>
        </div>

        <Block title="Day closing">
          <CloseDay date={date} expectedCash={cash} />
          {closing && (
            <p className="py-3 text-sm">
              Closed {closing.closedAt} with net sales {rupees(closing.report.total)}.
              {closing.countedCash !== null && ` Cash counted ${rupees(closing.countedCash)}, expected ${rupees(closing.report.payments[0].total)}.`}
              {closing.note && ` Note: ${closing.note}`}
              {closing.report.total !== r.total && <b className="text-warning"> Bills changed after closing. Close again to update it.</b>}
            </p>
          )}
        </Block>

        <Block title="Items sold">
          {r.topItems.map((i) => <Line key={i.name} label={i.name} sub={`${i.qty} sold`} value={money(i.total)} />)}
          {!r.topItems.length && <Empty>No sales on this day.</Empty>}
        </Block>
        <div className="grid gap-6 md:grid-cols-2">
          <Block title="Cancelled bills">
            {r.cancelled.map((c) => (
              <Line key={c.id} label={<Link className="underline" href={`/bills?order=${c.id}`}>Order {c.orderNo}</Link>} sub={`${c.reason}, ${c.when}`} value={money(c.total)} />
            ))}
            {!r.cancelled.length && <Empty>None.</Empty>}
          </Block>
          <Block title="Reprints">
            {r.reprints.map((c) => (
              <Line key={c.id} label={<Link className="underline" href={`/bills?order=${c.orderId}`}>Order {c.orderNo}</Link>} sub={c.when} value={PRINT_KIND_LABEL[c.kind]} />
            ))}
            {!r.reprints.length && <Empty>None.</Empty>}
          </Block>
        </div>
      </div>
    </div>
  )
}

const Block = ({ title, children }: { title: string; children: React.ReactNode }) => (
  <section><h2 className="border-b border-foreground pb-2 font-semibold">{title}</h2><div className="divide-y">{children}</div></section>
)
const Line = ({ label, sub, value }: { label: React.ReactNode; sub?: string; value: string }) => (
  <div className="flex items-baseline justify-between gap-4 py-2.5">
    <span>{label}{sub && <span className="ml-2 text-sm text-muted-foreground">{sub}</span>}</span>
    <span className="font-medium whitespace-nowrap">{value}</span>
  </div>
)
const Empty = ({ children }: { children: React.ReactNode }) => <p className="py-3 text-sm text-muted-foreground">{children}</p>

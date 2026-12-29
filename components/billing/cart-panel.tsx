'use client'
import { ChevronDown, ChevronUp, Loader2, Minus, Plus, Printer, Trash2 } from 'lucide-react'
import type { RefObject } from 'react'
import { toast } from 'sonner'
import type { ResolvedLine } from '@/lib/cart'
import { api } from '@/lib/client'
import { money, pct, rupees, type TaxRules, type Totals } from '@/lib/pricing'
import { PAYMENT_LABEL, type CartLine, type Order, type PrintJob } from '@/lib/types'
import { cn } from '@/lib/utils'
import { JobBadge, usePrintStatus } from '../print-status'
import { Button } from '../ui/button'
import { Input } from '../ui/form'
import type { Cart } from './use-cart'

type Props = {
  cart: Cart
  lines: { line: CartLine; item: ResolvedLine | null }[]
  totals: Totals
  tax: TaxRules
  count: number
  ready: boolean
  discountBad: boolean
  lastOrder: Order | null
  receiptOn: boolean
  open: boolean
  setOpen: (o: boolean) => void
  discountRef: RefObject<HTMLInputElement | null>
  onPatch: (p: Partial<Cart>) => void
  onStep: (i: number, by: number) => void
  onRemove: (i: number) => void
  onClear: () => void
  onEdit: (i: number) => void
  onCharge: () => void
}

export function CartPanel(p: Props) {
  const { cart, totals: t, count, open } = p
  return (
    <aside aria-label="Cart" className={cn('flex min-h-0 shrink-0 flex-col border-t bg-background md:h-full md:border-t-0 md:border-l', open && 'max-md:h-[78%]')}>
      {/* On small screens the cart is a bar at the bottom that opens up. */}
      <button
        className="flex items-center justify-between px-4 pt-3 pb-1 md:hidden"
        aria-expanded={open}
        onClick={() => p.setOpen(!open)}
      >
        <span className="font-semibold">{count ? `${count} item${count > 1 ? 's' : ''} in cart` : p.lastOrder ? `Order ${p.lastOrder.orderNo} saved` : 'Cart is empty'}</span>
        {open ? <ChevronDown className="size-5" /> : <ChevronUp className="size-5" />}
      </button>
      <div className={cn('min-h-0 flex-1 flex-col md:flex', open ? 'flex' : 'hidden')}>
        <div className="hidden h-14 shrink-0 items-center justify-between pr-2 pl-4 md:flex">
          <h1 className="text-lg font-semibold">Current bill</h1>
          {count > 0 && (
            <Button variant="ghost" size="sm" className="text-muted-foreground" onClick={p.onClear}>Clear</Button>
          )}
        </div>

        <ul className="min-h-0 flex-1 divide-y overflow-y-auto border-t px-4">
          {p.lines.map(({ line, item }, i) => (
            <li key={i} className="py-3">
              <div className="flex gap-3">
                <button onClick={() => p.onEdit(i)} className="min-w-0 flex-1 text-left" aria-label={item ? `Edit ${item.name}` : 'Unavailable item'}>
                  {item ? (
                    <>
                      <span className="block leading-snug font-semibold">{item.name}</span>
                      <span className="block text-sm break-words text-muted-foreground">
                        {[item.size, item.crust?.name].filter(Boolean).join(', ')}
                        {item.toppings.map((x) => ` + ${x.name}`).join('')}
                      </span>
                      {line.note && <span className="block text-sm font-medium break-words text-warning">{line.note}</span>}
                    </>
                  ) : (
                    <span className="font-medium text-danger">No longer on the menu. Remove it to continue.</span>
                  )}
                </button>
                <span className="num font-semibold">{item && rupees(item.unit * line.qty)}</span>
              </div>
              <div className="mt-2 flex items-center justify-between">
                <div className="flex items-center rounded-lg border">
                  <button aria-label="One less" onClick={() => p.onStep(i, -1)} className="grid size-9 place-items-center rounded-l-lg hover:bg-muted"><Minus className="size-4" /></button>
                  <span className="num w-9 text-center font-semibold">{line.qty}</span>
                  <button aria-label="One more" onClick={() => p.onStep(i, 1)} className="grid size-9 place-items-center rounded-r-lg hover:bg-muted"><Plus className="size-4" /></button>
                </div>
                <button aria-label="Remove" onClick={() => p.onRemove(i)} className="grid size-9 place-items-center rounded-lg text-muted-foreground hover:bg-danger-soft hover:text-danger">
                  <Trash2 className="size-4" />
                </button>
              </div>
            </li>
          ))}
          {!count && (p.lastOrder ? <LastOrder order={p.lastOrder} receiptOn={p.receiptOn} /> : (
            <li className="py-16 text-center text-sm text-muted-foreground">Tap a size to add a pizza.<br />Tap its picture for toppings and crust.</li>
          ))}
        </ul>

        {count > 0 && (
          <div className="space-y-2 border-t px-4 pt-3">
            <Input
              value={cart.note} maxLength={200} aria-label="Order instructions" placeholder="Instructions for the whole order"
              onChange={(e) => p.onPatch({ note: e.target.value })}
            />
            <div className="flex gap-2">
              <Input
                ref={p.discountRef} inputMode="decimal" value={cart.discountText} aria-invalid={p.discountBad}
                aria-label="Discount" placeholder="Discount (F4)"
                className={cn('num', p.discountBad && 'border-danger')}
                onChange={(e) => p.onPatch({ discountText: e.target.value })}
                onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
              />
              <div className="flex shrink-0 rounded-lg border p-0.5">
                {(['percent', 'flat'] as const).map((d) => (
                  <button
                    key={d} aria-pressed={cart.discountType === d} aria-label={d === 'flat' ? 'Discount in rupees' : 'Discount in percent'}
                    onClick={() => p.onPatch({ discountType: d })}
                    className={cn('w-10 rounded-md font-semibold', cart.discountType === d ? 'bg-foreground text-white' : 'text-muted-foreground')}
                  >
                    {d === 'flat' ? '₹' : '%'}
                  </button>
                ))}
              </div>
            </div>
            {p.discountBad && <p className="text-sm text-danger">Enter a discount like 10 or 49.50{cart.discountType === 'percent' && ', up to 100%'}.</p>}
            <dl className="num space-y-1 pt-1 text-sm">
              <Sum label="Subtotal" value={money(t.subtotal)} />
              {t.discount > 0 && <Sum label="Discount" value={`-${money(t.discount)}`} />}
              {t.groups.map((g) => (
                <Sum key={g.bps} label={`GST ${pct(g.bps)}${p.tax.inclusive ? ' (included)' : ''}`} value={money(g.cgst + g.sgst)} />
              ))}
              {t.roundOff !== 0 && <Sum label="Round off" value={money(t.roundOff)} />}
            </dl>
          </div>
        )}
      </div>
      <div className="p-3 lg:p-4">
        <Button size="lg" className="num h-16 w-full justify-between text-xl" disabled={!p.ready} onClick={p.onCharge}>
          <span>Charge <kbd className="ml-1 hidden rounded border border-white/40 px-1.5 py-0.5 font-sans text-xs font-medium lg:inline">F9</kbd></span>
          <span>{rupees(t.total)}</span>
        </Button>
      </div>
    </aside>
  )
}

const Sum = ({ label, value }: { label: string; value: string }) => (
  <div className="flex justify-between"><dt className="text-muted-foreground">{label}</dt><dd>{value}</dd></div>
)

/** Shown after each sale until the next one starts: what was billed and whether it printed. */
function LastOrder({ order, receiptOn }: { order: Order; receiptOn: boolean }) {
  const { report, refresh } = usePrintStatus()
  const jobs = (report?.jobs ?? []).filter((j) => j.orderId === order.id)
  const latest = (kind: PrintJob['kind']) => jobs.filter((j) => j.kind === kind).at(-1)
  const kot = latest('kot')
  const receipt = latest('receipt')
  const print = async (kind: 'kot' | 'receipt') => {
    try {
      await api('POST', `/api/orders/${order.id}/print`, { kind })
      refresh()
    } catch (e) {
      toast.error((e as Error).message)
    }
  }
  return (
    <li className="py-6">
      <p className="text-sm text-muted-foreground">Bill saved</p>
      <p className="num text-3xl font-semibold">Order {order.orderNo}</p>
      <p className="num mt-1 text-muted-foreground">{rupees(order.total)} by {PAYMENT_LABEL[order.paymentMethod]}</p>
      <dl className="mt-5 divide-y rounded-xl border">
        <div className="flex h-12 items-center justify-between px-4">
          <dt className="font-medium">Kitchen KOT</dt>
          <dd aria-live="polite">{kot ? <JobBadge status={kot.status} /> : <Loader2 className="size-4 animate-spin" />}</dd>
        </div>
        <div className="flex h-12 items-center justify-between px-4">
          <dt className="font-medium">Customer bill</dt>
          <dd>{receipt ? <JobBadge status={receipt.status} /> : <span className="text-sm text-muted-foreground">{receiptOn ? 'Not printed' : 'No printer set'}</span>}</dd>
        </div>
      </dl>
      <div className="mt-3 grid grid-cols-2 gap-2">
        <Button variant="outline" onClick={() => print('kot')}><Printer />Print KOT</Button>
        <Button variant="outline" disabled={!receiptOn} onClick={() => print('receipt')}><Printer />Print bill</Button>
      </div>
    </li>
  )
}

'use client'
import { FileText, IndianRupee, Pencil, Printer, RotateCcw, Search, Trash2, Undo2, XCircle } from 'lucide-react'
import Link from 'next/link'
import { useRouter, useSearchParams } from 'next/navigation'
import { useEffect, useState } from 'react'
import { call, newRef } from '@/lib/client'
import { can } from '@/lib/perms'
import { money, rupees } from '@/lib/pricing'
import type { OutputOf } from '@/lib/server/actions'
import type { OrderRow } from '@/lib/server/orders'
import { LATER, ORDER_TYPES, orderState, PAY_LABEL, payStatus, PRINT_LABEL, received, STATE_LABEL, TYPE_LABEL, type OrderDTO, type OrderType, type PayStatus } from '@/lib/types'
import { useApproval } from './approval'
import { CollectDialog } from './collect'
import { useAction, useDebounced, useSubmit } from './hooks'
import { Stepper } from './pos/customizer'
import { JobBadge } from './print-status'
import { BillCustomer, ShareBill } from './share'
import { Button, buttonVariants } from './ui/button'
import { Badge, Card, Empty, Loading, PageHead, td, th, type Tone } from './ui/card'
import { Dialog } from './ui/dialog'
import { useMethods, useUser } from './user'
import { Field, Input, Segmented, Select, Toggle } from './ui/form'

const PAY_TONE: Record<PayStatus, Tone> = { paid: 'good', partial: 'warn', unpaid: 'bad', refunded: 'warn', free: 'lavender' }
type Paying = Pick<OrderRow, 'status' | 'refunded' | 'total' | 'due'> & { compReason?: string | null }
/** Whether the money is in. */
export function PayBadge({ o }: { o: Paying }) {
  const p = payStatus(o)
  return p && <Badge tone={PAY_TONE[p]}>{p === 'paid' && o.refunded ? 'Part refunded' : PAY_LABEL[p]}</Badge>
}
/** Whether the order is closed. Never depends on the money. */
export function StatusBadge({ o }: { o: Pick<OrderRow, 'status' | 'mergedIntoId'> & { deleted?: boolean } }) {
  if (o.deleted) return <Badge tone="bad">Deleted</Badge>
  if (o.status === 'open') return <Badge tone="warn">Not billed</Badge>
  const s = orderState(o)
  return o.mergedIntoId ? <Badge>Joined</Badge> : <Badge tone={s === 'cancelled' ? 'bad' : s === 'closed' ? 'blue' : 'neutral'}>{STATE_LABEL[s]}</Badge>
}

type Status = '' | 'closed' | 'draft' | 'cancelled' | 'deleted'

export function Orders({ today, reasons, cloud }: { today: string; reasons: string[]; cloud: boolean }) {
  const params = useSearchParams()
  const router = useRouter()
  const [q, setQ] = useState('')
  const [status, setStatus] = useState<Status>((params.get('status') as Status) ?? '')
  const [pay, setPay] = useState<PayStatus | ''>((params.get('pay') as PayStatus) ?? '')
  const [type, setType] = useState<OrderType | ''>('')
  const [from, setFrom] = useState(params.get('open') ? '' : today)
  const [to, setTo] = useState('')
  const [open, setOpen] = useState<number | null>(Number(params.get('open')) || null)
  const filter = { q: useDebounced(q.trim()) || undefined, status: status || undefined, pay: pay || undefined, type: type || undefined, from: (!q.trim() && status !== 'draft' && pay !== 'unpaid' && pay !== 'partial' && from) || undefined, to: (!q.trim() && to) || undefined }
  const { data, error, reload, setData } = useAction('orders.list', filter, 15_000)
  const { busy, submit } = useSubmit()
  const { label } = useMethods()
  const user = useUser()
  useEffect(() => {
    if (params.get('open')) (setOpen(Number(params.get('open'))), router.replace('/orders'))
  }, [params, router])

  return (
    <>
      <PageHead title="Orders" hint="Every order, bill, cancellation and refund" />
      <Card className="flex min-h-0 flex-col p-0">
        <div className="flex flex-wrap items-center gap-2 p-4">
          <div className="relative min-w-56 flex-1">
            <Search className="absolute top-3.5 left-4 size-4 text-muted-foreground" />
            <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Order, bill number, mobile, name or table" aria-label="Search orders" className="rounded-full pl-11" />
          </div>
          <Segmented label="Status" value={status} onChange={setStatus} options={[{ value: '', label: 'All' }, { value: 'closed', label: 'Closed' }, { value: 'cancelled', label: 'Cancelled' }, { value: 'draft', label: 'On hold' }, ...(can(user, 'bill.delete') ? [{ value: 'deleted' as const, label: 'Deleted' }] : [])]} />
          <Select aria-label="Payment status" value={pay} onChange={(e) => setPay(e.target.value as PayStatus)} className="w-40"><option value="">Any payment</option>{(['paid', 'partial', 'unpaid', 'refunded', 'free'] as const).map((x) => <option key={x} value={x}>{PAY_LABEL[x]}</option>)}</Select>
          <Select aria-label="Order type" value={type} onChange={(e) => setType(e.target.value as OrderType)} className="w-36"><option value="">All types</option>{ORDER_TYPES.map((t) => <option key={t} value={t}>{TYPE_LABEL[t]}</option>)}</Select>
          <Input type="date" aria-label="From date" className="w-40" value={from} onChange={(e) => setFrom(e.target.value)} />
          <Input type="date" aria-label="To date" className="w-40" value={to} onChange={(e) => setTo(e.target.value)} />
        </div>
        {error ? <Empty title="Could not load orders">{error}</Empty> : !data ? <Loading /> : !data.orders.length ? <Empty title="No orders here">{q ? 'Search looks through all dates. Check the number.' : 'Change the dates or filters to see more.'}</Empty> : (
          <div className="overflow-x-auto px-2 pb-2">
            <table className="w-full min-w-[52rem] text-sm">
              <thead><tr className="border-b">{['Order', 'Bill', 'Time', 'Type', 'Items', 'Paid by', 'Payment', 'Status'].map((h) => <th key={h} className={th}>{h}</th>)}<th className={`${th} text-right`}>Total</th></tr></thead>
              <tbody>
                {data.orders.map((o) => (
                  <tr key={o.id} className="cursor-pointer border-b last:border-0 hover:bg-muted" onClick={() => setOpen(o.id)}>
                    <td className={td}><button className="num text-base font-extrabold">{o.orderNo}</button></td>
                    <td className={`${td} num whitespace-nowrap text-muted-foreground`}>{o.invoiceNo ?? ''}</td>
                    <td className={`${td} num whitespace-nowrap`}>{o.when}</td>
                    <td className={`${td} whitespace-nowrap`}>{TYPE_LABEL[o.type]}{o.tableName && ` ${o.tableName}`}</td>
                    <td className={`${td} max-w-64 truncate`} title={o.summary}>{o.customerName && <b>{o.customerName}: </b>}{o.summary}</td>
                    <td className={`${td} whitespace-nowrap`}>{o.paidBy.map((m) => label(m)).join(', ')}</td>
                    <td className={td}>{!o.deleted && <PayBadge o={o} />}</td>
                    <td className={td}><StatusBadge o={o} /></td>
                    <td className={`${td} num text-right font-bold`}>{rupees(o.total)}{o.compReason && <span className="block text-xs font-medium whitespace-nowrap text-muted-foreground">worth {rupees(o.worth)}</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {data.more && <div className="p-3 text-center"><Button variant="outline" disabled={busy} onClick={() => submit(async () => {
              const next = await call('orders.list', { ...filter, before: data.orders.at(-1)!.id })
              setData({ more: next.more, orders: [...data.orders, ...next.orders] })
            })}>Load more</Button></div>}
          </div>
        )}
      </Card>
      {open && <OrderDialog id={open} reasons={reasons} cloud={cloud} onClose={() => (setOpen(null), void reload())} />}
    </>
  )
}

type Detail = OutputOf<'orders.detail'>

export function OrderDialog({ id, reasons, cloud, onClose }: { id: number; reasons: string[]; cloud: boolean; onClose: () => void }) {
  const { data, error, reload } = useAction('orders.detail', { id }, 3000)
  const { busy, submit } = useSubmit()
  const { label } = useMethods()
  const [mode, setMode] = useState<null | 'cancel' | 'refund' | 'delete' | 'collect'>(null)
  const user = useUser()
  if (!data) return <Dialog open onClose={onClose} title="Order">{error ? <Empty title="Could not open this order">{error}</Empty> : <Loading />}</Dialog>
  const o = data.order
  const back = () => (setMode(null), void reload())
  if (mode === 'collect') return <CollectDialog order={o} onClose={back} onDone={back} />
  if (mode === 'cancel') return <CancelDialog o={o} reasons={reasons} onClose={back} />
  if (mode === 'refund') return <RefundDialog o={o} onClose={back} />
  if (mode === 'delete') return <DeleteDialog o={o} reasons={reasons} onClose={back} onDone={onClose} />
  const print = (what: Parameters<typeof call<'orders.print'>>[1]) => submit(() => call('orders.print', what)).then(reload)
  const draft = o.status === 'held' || o.status === 'open'
  return (
    <Dialog open onClose={onClose} title={`Order ${o.orderNo}${o.tableName ? `, table ${o.tableName}` : ''}`} className="sm:max-w-3xl">
      <div className="grid gap-6 overflow-y-auto p-6 md:grid-cols-[1.3fr_1fr]">
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-2 text-sm"><StatusBadge o={{ ...o, deleted: !!o.deletedWhen }} />{!o.deletedWhen && <PayBadge o={o} />}<Badge>{TYPE_LABEL[o.type]}</Badge>{o.invoiceNo && <span className="num font-semibold">{o.invoiceNo}</span>}<span className="text-muted-foreground">{o.confirmedWhen ?? o.createdWhen}, {o.userName}</span></div>
          {(o.customerName || o.mobile) && <p className="text-sm"><b>{o.customerName}</b> {o.mobile}{o.address && <span className="block text-muted-foreground">{o.address}</span>}</p>}
          <ul className="divide-y border-y">
            {o.items.map((i) => (
              <li key={i.id} className="flex justify-between gap-3 py-2.5 text-sm">
                <span><b>{i.qty} x {i.name}</b> {i.size}<span className="block text-muted-foreground">{[...(i.config.choices.length ? i.parts.map((p) => p.name) : []), ...i.mods.map((m) => `+ ${m.name}`), i.note].filter(Boolean).join(', ')}</span>{i.freeValue > 0 && !o.compReason && <span className="font-semibold text-green-ink">Complimentary, worth {money(i.freeValue)}</span>}{i.refundedQty > 0 && <span className="font-semibold text-warning">{i.refundedQty} refunded</span>}</span>
                <span className="num font-bold">{money(o.compReason ? i.freeValue * i.qty : i.lineTotal)}</span>
              </li>
            ))}
          </ul>
          <dl className="num space-y-1 text-sm">
            {((o.compReason ? [['Original menu value', o.worth], ['Complimentary discount', -o.worth]] : [['Subtotal', o.subtotal], [`${o.discountLabel || 'Discount'}${o.couponCode && ` (${o.couponCode})`}`, -o.billDiscount], ['Loyalty points', -o.pointsDiscount], ['CGST', o.cgst], ['SGST', o.sgst], ['Round off', o.roundOff]]) as [string, number][]).filter(([l, v]) => v || l === 'Subtotal').map(([l, v]) => <div key={l} className="flex justify-between"><dt className="text-muted-foreground">{l}</dt><dd>{money(v)}</dd></div>)}
            <div className="flex justify-between text-lg font-extrabold"><dt>{o.compReason ? 'Amount payable' : 'Total'}</dt><dd>{rupees(o.total)}</dd></div>
            {o.payments.filter((p) => p.method !== LATER).map((p, i) => <div key={i} className="flex justify-between"><dt className="text-muted-foreground">{label(p.method)} {p.ref}</dt><dd>{money(p.amount)}</dd></div>)}
            {o.collected.map((c) => (
              <div key={c.id} className="flex items-center justify-between gap-2"><dt className="text-muted-foreground">{label(c.method)}, {c.when}, {c.user}{c.note && `, ${c.note}`}</dt><dd className="flex items-center gap-1">{money(c.amount)}{!cloud && o.status === 'confirmed' && <button aria-label="Print the payment receipt" title="Print the payment receipt" className="grid size-8 place-items-center rounded-full hover:bg-muted" onClick={() => print({ kind: 'payment', orderId: o.id, ref: c.ref })}><Printer className="size-3.5" /></button>}</dd></div>
            ))}
            {o.due > 0 && <div className="flex justify-between text-lg font-extrabold text-danger"><dt>Still to be paid</dt><dd>{rupees(o.due)}</dd></div>}
          </dl>
          {o.worth > 0 && o.status === 'confirmed' && (
            <div className="num rounded-xl bg-lavender-soft px-3 py-2 text-sm">
              <p className="font-bold">{o.compReason ? `Complimentary: ${o.compReason}` : `Items worth ${rupees(o.worth)} given free`}{o.compNote && <span className="font-medium">, {o.compNote}</span>}</p>
              <p>Created by {o.userName}, {o.freeBy ? `approved by ${o.freeBy}` : 'approval not recorded'}, {o.confirmedWhen}</p>
              {data.given && <p>Actual cost {rupees(data.given.ingredients + data.given.packaging)}: ingredients {rupees(data.given.ingredients)}, packaging and other {rupees(data.given.packaging)}{data.given.uncosted && '. Some items had no recipe, so it is more than this'}</p>}
            </div>
          )}
          {o.note && <p className="rounded-xl bg-muted px-3 py-2 text-sm">Note: {o.note}</p>}
          {o.cancelledWhen && <p className="rounded-xl bg-danger-soft px-3 py-2 text-sm text-danger">Cancelled {o.cancelledWhen} by {o.cancelledBy}: {o.cancelReason}</p>}
          {o.deletedWhen && <p className="rounded-xl bg-danger-soft px-3 py-2 text-sm text-danger">Deleted {o.deletedWhen} by {o.deletedBy}. It is not in the lists any more.</p>}
          {o.mergedIntoId && <Link href={`/orders?open=${o.mergedIntoId}`} className="block text-sm font-bold underline">Open the order it was joined with</Link>}
          {o.refunds.map((r) => (
            <div key={r.id} className="flex items-center justify-between gap-2 rounded-xl bg-warning-soft px-3 py-2 text-sm text-warning">
              <span>{rupees(r.amount)} refunded{r.amount > r.offDue && ` by ${label(r.method)}`}{r.offDue > 0 && `, ${rupees(r.offDue)} of it off what was open`}, {r.when}: {r.reason}</span>
              {!cloud && <Button size="sm" variant="ghost" aria-label="Print refund slip" onClick={() => print({ kind: 'refund', orderId: o.id, refundId: r.id })}><Printer /></Button>}
            </div>
          ))}
        </div>
        <div className="space-y-5">
          {!cloud && o.due > 0 && can(user, 'customers.due') && <Button size="lg" variant="accent" className="w-full" onClick={() => setMode('collect')}><IndianRupee /> Collect {rupees(o.due)}</Button>}
          {!cloud && (
            <div className="grid grid-cols-2 gap-2">
              {o.status === 'cancelled' && !o.mergedIntoId && <Button variant="outline" className="col-span-2" disabled={busy} onClick={() => print({ kind: 'cancel', orderId: o.id })}><Printer /> Cancellation slip</Button>}
              {draft && <Link href={`/pos?order=${o.id}`} className={buttonVariants({ className: 'col-span-2' })}><Pencil /> Open in billing</Link>}
              <Button variant="outline" disabled={busy} onClick={() => print({ kind: 'receipt', orderId: o.id })}><Printer /> {o.invoiceNo ? 'Bill' : 'Estimate'}</Button>
              <Button variant="outline" disabled={busy || !data.kots.length || o.status === 'cancelled'} onClick={() => print({ kind: 'kot', orderId: o.id })}><RotateCcw /> KOT</Button>
              {o.status === 'confirmed' && o.refunded < o.total && <Button variant="danger-outline" onClick={() => setMode('refund')}><Undo2 /> Refund</Button>}
              {(draft || (o.status === 'confirmed' && o.shiftOpen && !o.refunded)) && <Button variant="danger-outline" onClick={() => setMode('cancel')}><XCircle /> Cancel</Button>}
              {can(user, 'bill.delete') && !o.deletedWhen && <Button variant="danger" className="col-span-2" onClick={() => setMode('delete')}><Trash2 /> Delete</Button>}
            </div>
          )}
          <div className="grid grid-cols-2 gap-2">
            <a href={`/print/${o.id}`} target="_blank" rel="noreferrer" className={buttonVariants({ variant: 'outline' })}><Printer /> Print bill (browser)</a>
            <a href={`/print/${o.id}?kind=kot`} target="_blank" rel="noreferrer" className={buttonVariants({ variant: 'outline' })}><Printer /> Print KOT (browser)</a>
          </div>
          {o.invoiceNo && <a href={`/api/pdf/invoice/${o.id}`} target="_blank" className={buttonVariants({ variant: 'outline', className: 'w-full' })}><FileText /> A4 invoice (PDF)</a>}
          {o.status === 'confirmed' && !cloud && <div className="space-y-2"><h3 className="text-sm font-bold">Customer and WhatsApp</h3>{!o.compReason && <BillCustomer key={o.customer?.id ?? 0} order={o} onChange={() => void reload()} />}<ShareBill order={o} onShared={() => void reload()} /><Shares orderId={o.id} log={data.log.length} /></div>}
          <Printing data={data} />
          <div>
            <h3 className="mb-2 text-sm font-bold">History</h3>
            <ul className="space-y-1.5 text-sm">
              {data.log.map((l) => <li key={l.id}><span className="num text-muted-foreground">{l.when}, {l.user}</span><span className="block">{l.text}</span></li>)}
              {!data.log.length && <li className="text-muted-foreground">Nothing unusual happened with this order.</li>}
            </ul>
          </div>
        </div>
      </div>
    </Dialog>
  )
}

/** When WhatsApp was opened for this bill. It is not known whether the message was sent. */
function Shares({ orderId, log }: { orderId: number; log: number }) {
  const user = useUser()
  const { data, reload } = useAction('orders.shares', { id: orderId }, 0)
  const { busy, submit } = useSubmit()
  useEffect(() => void reload(), [log, reload])
  if (!data?.shares.length) return null
  return (
    <div className="text-sm">
      <ul className="space-y-1">{data.shares.map((x) => <li key={x.id} className="num">WhatsApp opened for {x.mobile}<span className="block text-muted-foreground">{x.when}, {x.user}</span></li>)}</ul>
      {data.links > 0 && can(user, 'bill.cancel') && <button disabled={busy} className="mt-1 font-semibold text-danger underline" onClick={() => window.confirm('Links to this bill that were shared before will stop working. Continue?') && submit(() => call('orders.unshare', { id: orderId }), 'Links withdrawn').then(reload)}>Withdraw {data.links === 1 ? 'the link' : `${data.links} links`} to this bill</button>}
    </div>
  )
}

const KIND = { new: 'New order', change: 'Changed', cancel: 'Cancelled' }
function Printing({ data }: { data: Detail }) {
  return (
    <div>
      <h3 className="mb-2 text-sm font-bold">KOT and printing</h3>
      <ul className="space-y-2 text-sm">
        {data.kots.map((k) => <li key={`k${k.id}`}><b>KOT {k.number}</b>, {KIND[k.kind]}: <span className="text-muted-foreground">{k.lines.map((l) => `${l.qty} x ${l.name}`).join(', ')}</span></li>)}
        {data.jobs.map((j) => <li key={j.id} className="flex items-center justify-between gap-2"><span>{PRINT_LABEL[j.kind]}{j.isReprint && ' (copy)'}{j.printer && `, ${j.printer}`}</span><JobBadge job={j} /></li>)}
        {!data.kots.length && !data.jobs.length && <li className="text-muted-foreground">Nothing printed yet.</li>}
      </ul>
    </div>
  )
}

function CancelDialog({ o, reasons, onClose }: { o: OrderDTO; reasons: string[]; onClose: () => void }) {
  const [reason, setReason] = useState('')
  const [made, setMade] = useState(false)
  const approval = useApproval('bill.cancel')
  const { busy, submit } = useSubmit()
  const ask = o.status !== 'held'
  return (
    <Dialog open onClose={onClose} title={`Cancel order ${o.orderNo}`}>
      <form className="space-y-4 overflow-y-auto p-6" onSubmit={async (e) => {
        e.preventDefault()
        if (await submit(() => call('orders.cancel', { orderId: o.id, reason, restock: !made, pin: ask ? approval.pin : undefined }), 'Order cancelled')) onClose()
      }}>
        {o.status === 'confirmed' && <p className="rounded-2xl bg-warning-soft px-4 py-3 text-sm text-warning">{o.total > o.due ? `Give the customer ${rupees(o.total - o.due)} back. ` : 'Nothing was paid, so nothing has to go back. '}The bill stays in the records as cancelled.</p>}
        <div className="flex flex-wrap gap-2">{reasons.map((r) => <button type="button" key={r} aria-pressed={reason === r} onClick={() => setReason(r)} className="h-10 rounded-full border px-4 text-sm font-semibold aria-pressed:bg-primary aria-pressed:text-white">{r}</button>)}</div>
        <Field label="Reason"><Input required minLength={3} maxLength={140} value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
        {ask && <Toggle label="The food was already made" hint="Its ingredients count as used" checked={made} onChange={setMade} />}
        {ask && approval.field}
        <Button type="submit" variant="danger" className="w-full" disabled={busy || reason.trim().length < 3 || (ask && !approval.ready)}>Cancel this order</Button>
      </form>
    </Dialog>
  )
}

function DeleteDialog({ o, reasons, onClose, onDone }: { o: OrderDTO; reasons: string[]; onClose: () => void; onDone: () => void }) {
  const user = useUser()
  const [reason, setReason] = useState('')
  const [pin, setPin] = useState('')
  const [made, setMade] = useState(false)
  const { busy, submit } = useSubmit()
  const what = o.invoiceNo ? `bill ${o.invoiceNo}` : `order ${o.orderNo}`
  const paid = o.status === 'confirmed' && o.refunded < o.total
  const refundFirst = paid && (!o.shiftOpen || o.refunded > 0)
  return (
    <Dialog open onClose={onClose} title={`Delete ${what}`}>
      {refundFirst ? (
        <div className="space-y-4 p-6">
          <p>{o.refunded ? 'Part of this bill is refunded already.' : 'The cash register was closed after this bill, so its money is already counted.'} Refund all of it first, then you can delete it.</p>
          <Button className="w-full" onClick={onClose}>Back to the bill</Button>
        </div>
      ) : (
        <form className="space-y-4 overflow-y-auto p-6" onSubmit={async (e) => {
          e.preventDefault()
          if (await submit(async () => (await call('orders.delete', { orderId: o.id, reason, restock: !made, pin }), true), o.invoiceNo ? 'Bill deleted' : 'Order deleted')) onDone()
          else setPin('')
        }}>
          <p className="rounded-2xl bg-warning-soft px-4 py-3 text-sm text-warning">{paid && o.total > o.due && <>Give the customer {rupees(o.total - o.due)} back. </>}It leaves the lists and the sales. {o.invoiceNo ? 'Its number is not used again, and the activity log keeps who deleted it.' : 'The activity log keeps who deleted it.'} This cannot be undone.</p>
          <div className="flex flex-wrap gap-2">{reasons.map((r) => <button type="button" key={r} aria-pressed={reason === r} onClick={() => setReason(r)} className="h-10 rounded-full border px-4 text-sm font-semibold aria-pressed:bg-primary aria-pressed:text-white">{r}</button>)}</div>
          <Field label="Reason"><Input required minLength={3} maxLength={140} value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
          {(paid || o.status === 'open') && <Toggle label="The food was already made" hint="Its ingredients count as used" checked={made} onChange={setMade} />}
          <Field label={`Your login PIN, ${user.name}`} hint="The PIN you sign in with"><Input required type="password" inputMode="numeric" autoComplete="off" maxLength={12} value={pin} onChange={(e) => setPin(e.target.value)} /></Field>
          <Button type="submit" variant="danger" size="lg" className="w-full" disabled={busy || reason.trim().length < 3 || pin.length < 4}><Trash2 /> Delete {what}</Button>
        </form>
      )}
    </Dialog>
  )
}

function RefundDialog({ o, onClose }: { o: OrderDTO; onClose: () => void }) {
  const left = o.items.filter((i) => i.qty > i.refundedQty)
  const [qty, setQty] = useState<Record<number, number>>({})
  const { methods } = useMethods()
  const first = received(o)[0]?.method
  const [method, setMethod] = useState(methods.some((m) => m.id === first) ? first : 'cash')
  const [reason, setReason] = useState('')
  const [made, setMade] = useState(true)
  const [clientRef] = useState(newRef)
  const approval = useApproval('bill.refund')
  const { busy, submit } = useSubmit()
  const share = (i: (typeof left)[number], n: number) => Math.round((i.netTotal * n) / i.qty)
  const amount = left.reduce((a, i) => a + share(i, i.refundedQty + (qty[i.id] ?? 0)) - share(i, i.refundedQty), 0)
  // What is still owed goes down first. Only the rest is money to hand back.
  const off = Math.min(amount, o.due)
  return (
    <Dialog open onClose={onClose} title={`Refund order ${o.orderNo}`}>
      <form className="space-y-4 overflow-y-auto p-6" onSubmit={async (e) => {
        e.preventDefault()
        const items = Object.entries(qty).filter(([, n]) => n).map(([id, n]) => ({ itemId: Number(id), qty: n }))
        if (await submit(() => call('orders.refund', { clientRef, orderId: o.id, items, method, reason, restock: !made, pin: approval.pin }), `${rupees(amount)} refund saved`)) onClose()
      }}>
        <div className="flex items-center justify-between"><p className="text-muted-foreground">How many of each?</p><Button size="sm" variant="outline" onClick={() => setQty(Object.fromEntries(left.map((i) => [i.id, i.qty - i.refundedQty])))}>Everything</Button></div>
        {left.map((i) => (
          <div key={i.id} className="flex items-center gap-3">
            <p className="min-w-0 flex-1"><b>{i.name}</b> <span className="text-sm text-muted-foreground">{i.size} {i.qty - i.refundedQty} left</span></p>
            <Stepper qty={qty[i.id] ?? 0} onChange={(n) => setQty({ ...qty, [i.id]: Math.max(0, Math.min(i.qty - i.refundedQty, n)) })} />
          </div>
        ))}
        {off > 0 && <p className="rounded-2xl bg-warning-soft px-4 py-3 text-sm text-warning">{rupees(off)} comes off what is still to be paid.{amount > off && ` ${rupees(amount - off)} goes back to the customer.`}</p>}
        {amount > off && <Segmented label="Paid back by" value={method} onChange={setMethod} options={methods.map((m) => ({ value: m.id, label: m.label }))} />}
        <Field label="Reason"><Input required minLength={3} maxLength={140} value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
        <Toggle label="The food was already made" hint="Its ingredients count as used" checked={made} onChange={setMade} />
        {approval.field}
        <Button type="submit" variant="danger" size="lg" className="w-full" disabled={busy || !amount || reason.trim().length < 3 || !approval.ready}>{amount > off || !amount ? `I paid back ${rupees(amount - off)}` : `Take ${rupees(off)} off the bill`}</Button>
      </form>
    </Dialog>
  )
}

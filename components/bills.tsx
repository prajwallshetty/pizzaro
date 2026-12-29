'use client'
import { Printer, Search } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { api, ApiError } from '@/lib/client'
import type { OrderSummary } from '@/lib/orders'
import { rupees } from '@/lib/pricing'
import { PAYMENT_LABEL, PRINT_KIND_LABEL, type Order, type PrintJob, type PrintStatus } from '@/lib/types'
import { cn } from '@/lib/utils'
import { PinForm } from './pin-gate'
import { JobBadge, usePrintStatus } from './print-status'
import { Button } from './ui/button'
import { Dialog } from './ui/dialog'
import { Field, Input, Select } from './ui/form'

type List = { orders: OrderSummary[]; more: boolean }
type Detail = { order: Order; jobs: PrintJob[]; receiptText: string; kotText: string }

export function Bills({ today, initial, openId }: { today: string; initial: List; openId: number | null }) {
  const [filter, setFilter] = useState({ q: '', from: today, to: today, status: '' })
  const [list, setList] = useState(initial)
  const [selected, setSelected] = useState<number | null>(openId)
  const round = useRef(0)

  const load = useCallback(
    async (before?: number) => {
      const mine = ++round.current
      const p = new URLSearchParams(Object.entries(filter).filter(([, v]) => v))
      if (before) p.set('before', String(before))
      try {
        const next = await api<List>('GET', `/api/orders?${p}`)
        if (mine !== round.current) return
        setList((old) => (before ? { orders: [...old.orders, ...next.orders], more: next.more } : next))
      } catch (e) {
        toast.error((e as Error).message)
      }
    },
    [filter],
  )
  const first = useRef(true)
  useEffect(() => {
    if (first.current) return void (first.current = false)
    const t = setTimeout(() => load(), 150)
    return () => clearTimeout(t)
  }, [load])
  const set = (p: Partial<typeof filter>) => setFilter((f) => ({ ...f, ...p }))

  return (
    <div className="flex h-full">
      <section className={cn('min-w-0 flex-1 flex-col', selected ? 'hidden lg:flex' : 'flex')}>
        <div className="flex flex-wrap items-center gap-2 border-b p-3 lg:px-4">
          <div className="relative min-w-52 flex-1">
            <Search className="pointer-events-none absolute top-3 left-3 size-4 text-muted-foreground" />
            <Input autoFocus className="pl-9" value={filter.q} placeholder="Order or invoice number" aria-label="Search bills" onChange={(e) => set({ q: e.target.value })} />
          </div>
          <Input type="date" className="w-auto" aria-label="From date" value={filter.from} max={filter.to || undefined} onChange={(e) => set({ from: e.target.value })} />
          <span className="text-sm text-muted-foreground">to</span>
          <Input type="date" className="w-auto" aria-label="To date" value={filter.to} min={filter.from || undefined} onChange={(e) => set({ to: e.target.value })} />
          <Select className="w-auto" aria-label="Status" value={filter.status} onChange={(e) => set({ status: e.target.value })}>
            <option value="">All bills</option>
            <option value="confirmed">Paid</option>
            <option value="cancelled">Cancelled</option>
          </Select>
          <Button variant="ghost" onClick={() => setFilter({ q: '', from: '', to: '', status: '' })}>All dates</Button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto">
          <table className="w-full text-sm">
            <thead className="sticky top-0 bg-background text-left text-muted-foreground shadow-[0_1px_0_var(--color-border)]">
              <tr className="[&_th]:px-4 [&_th]:py-2.5 [&_th]:font-medium">
                <th>Order</th>
                <th className="hidden md:table-cell">Invoice</th>
                <th>Time</th>
                <th className="hidden sm:table-cell">Paid by</th>
                <th className="hidden sm:table-cell">KOT</th>
                <th className="text-right">Total</th>
              </tr>
            </thead>
            <tbody className="num divide-y">
              {list.orders.map((o) => (
                <tr
                  key={o.id}
                  onClick={() => setSelected(o.id)}
                  className={cn('cursor-pointer hover:bg-muted [&_td]:px-4 [&_td]:py-3', selected === o.id && 'bg-primary-soft hover:bg-primary-soft')}
                >
                  <td className="font-semibold"><button onClick={() => setSelected(o.id)}>{o.orderNo}</button></td>
                  <td className="hidden text-muted-foreground md:table-cell">{o.invoiceNo}</td>
                  <td>{o.when}</td>
                  <td className="hidden sm:table-cell">{PAYMENT_LABEL[o.paymentMethod]}</td>
                  <td className="hidden sm:table-cell">{o.kotStatus && <JobBadge status={o.kotStatus as PrintStatus} />}</td>
                  <td className="text-right font-semibold">
                    {o.status === 'cancelled' ? <><span className="mr-2 font-medium text-danger">Cancelled</span><s className="text-muted-foreground">{rupees(o.total)}</s></> : rupees(o.total)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {!list.orders.length && <p className="py-16 text-center text-muted-foreground">No bills match. Try other dates or a shorter number.</p>}
          {list.more && (
            <div className="p-4 text-center"><Button variant="outline" onClick={() => load(list.orders.at(-1)!.id)}>Show older bills</Button></div>
          )}
        </div>
      </section>
      {selected && <BillDetail key={selected} id={selected} onClose={() => setSelected(null)} onChanged={() => load()} />}
    </div>
  )
}

function BillDetail({ id, onClose, onChanged }: { id: number; onClose: () => void; onChanged: () => void }) {
  const { follow, report } = usePrintStatus()
  const [d, setD] = useState<Detail | null>(null)
  const [tab, setTab] = useState<'receipt' | 'kot'>('receipt')
  const [cancelling, setCancelling] = useState(false)

  const load = useCallback(async () => {
    try {
      setD(await api<Detail>('GET', `/api/orders/${id}`))
    } catch (e) {
      toast.error((e as Error).message)
      onClose()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id])
  useEffect(() => {
    load()
    follow(id)
  }, [load, follow, id])

  const live = report?.jobs.length && report.jobs[0].orderId === id ? report.jobs : null
  const jobs = live ?? d?.jobs ?? []
  const print = async (kind: 'kot' | 'receipt') => {
    try {
      const { result } = await api<{ result: string }>('POST', `/api/orders/${id}/print`, { kind })
      if (result === 'already_queued') toast.info('Already waiting to print.')
      follow(id)
    } catch (e) {
      toast.error((e as Error).message)
    }
  }
  if (!d) return <aside className="w-full border-l lg:w-[440px]" />
  const { order } = d
  return (
    <aside className="flex w-full shrink-0 flex-col overflow-y-auto lg:w-[440px] lg:border-l">
      <div className="flex items-start justify-between p-4">
        <div>
          <h1 className="num text-2xl font-semibold">Order {order.orderNo}</h1>
          <p className="num text-sm text-muted-foreground">{order.invoiceNo}</p>
        </div>
        <Button variant="ghost" onClick={onClose}>Close</Button>
      </div>
      {order.status === 'cancelled' && (
        <p className="mx-4 mb-3 rounded-lg bg-danger-soft p-3 text-sm text-danger"><b>Cancelled</b> {order.cancelledAt}. {order.cancelReason}</p>
      )}
      <div className="grid grid-cols-2 gap-2 px-4">
        <Button variant="outline" disabled={order.status === 'cancelled'} onClick={() => print('kot')}><Printer />Reprint KOT</Button>
        <Button variant="outline" onClick={() => print('receipt')}><Printer />Reprint bill</Button>
      </div>
      <div className="mx-4 mt-4 rounded-xl border">
        <div role="tablist" className="flex border-b">
          {(['receipt', 'kot'] as const).map((t) => (
            <button key={t} role="tab" aria-selected={tab === t} onClick={() => setTab(t)} className={cn('h-10 flex-1 text-sm font-medium', tab === t ? 'shadow-[inset_0_-2px_0_var(--color-primary)]' : 'text-muted-foreground')}>
              {t === 'receipt' ? 'Customer bill' : 'Kitchen KOT'}
            </button>
          ))}
        </div>
        <div className="overflow-x-auto p-4"><pre className="paper mx-auto w-max">{tab === 'receipt' ? d.receiptText : d.kotText}</pre></div>
      </div>
      <h2 className="px-4 pt-5 pb-1 font-semibold">Print history</h2>
      <ul className="divide-y px-4 text-sm">
        {jobs.map((j) => (
          <li key={j.id} className="flex items-center justify-between gap-3 py-2.5">
            <span>
              {PRINT_KIND_LABEL[j.kind]}{j.isReprint && ' (reprint)'}
              <span className="block text-xs text-muted-foreground">{j.when}{j.error && `. ${j.error}`}</span>
            </span>
            <JobBadge status={j.status} />
          </li>
        ))}
        {!jobs.length && <li className="py-2.5 text-muted-foreground">Nothing printed for this bill.</li>}
      </ul>
      {order.status === 'confirmed' && (
        <div className="p-4"><Button variant="danger-outline" className="w-full" onClick={() => setCancelling(true)}>Cancel this bill</Button></div>
      )}
      {cancelling && (
        <CancelDialog
          order={order}
          onClose={() => setCancelling(false)}
          onDone={() => {
            setCancelling(false)
            load()
            follow(id)
            onChanged()
          }}
        />
      )}
    </aside>
  )
}

function CancelDialog({ order, onClose, onDone }: { order: Order; onClose: () => void; onDone: () => void }) {
  const [reason, setReason] = useState('')
  const [needPin, setNeedPin] = useState(false)
  const [busy, setBusy] = useState(false)
  const submit = async () => {
    setBusy(true)
    try {
      await api('POST', `/api/orders/${order.id}/cancel`, { reason })
      toast.success(`Order ${order.orderNo} cancelled`)
      onDone()
    } catch (e) {
      if ((e as ApiError).code === 'ADMIN_REQUIRED') setNeedPin(true)
      else toast.error((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  return (
    <Dialog open onClose={onClose} title={`Cancel order ${order.orderNo}?`}>
      <div className="p-5">
        {needPin ? (
          <PinForm label="Admin PIN" onDone={() => (setNeedPin(false), submit())} />
        ) : (
          <form className="space-y-4" onSubmit={(e) => (e.preventDefault(), submit())}>
            <p className="text-sm text-muted-foreground">
              The bill stays in the records as cancelled and leaves the sales total. If the KOT has printed, the kitchen gets a cancel ticket. Refund {rupees(order.total)} yourself.
            </p>
            <Field label="Reason"><Input autoFocus maxLength={140} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Customer changed their mind" /></Field>
            <div className="flex justify-end gap-2">
              <Button variant="outline" onClick={onClose}>Keep bill</Button>
              <Button type="submit" variant="danger" disabled={busy || reason.trim().length < 3}>Cancel bill</Button>
            </div>
          </form>
        )}
      </div>
    </Dialog>
  )
}

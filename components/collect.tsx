'use client'
import { Plus, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { call, newRef } from '@/lib/client'
import { rupees } from '@/lib/pricing'
import { useSubmit } from './hooks'
import { Button } from './ui/button'
import { Dialog } from './ui/dialog'
import { Field, Input, MoneyInput, Select } from './ui/form'
import { useMethods } from './user'

/** Money for a bill that was left open. The cashier confirms what came in; nothing is charged by this program. */
export function CollectDialog({ order, onClose, onDone }: { order: { id: number; invoiceNo: string | null; total: number; due: number }; onClose: () => void; onDone: () => void }) {
  const { methods } = useMethods()
  const [rows, setRows] = useState<{ method: string; amount: number | null; ref: string }[]>([{ method: '', amount: order.due, ref: '' }])
  const [note, setNote] = useState('')
  const [clientRef] = useState(newRef)
  const { busy, submit } = useSubmit()
  const sum = rows.reduce((a, r) => a + (r.amount ?? 0), 0)
  const ready = sum > 0 && sum <= order.due && rows.every((r) => r.method && r.amount)
  const set = (i: number, c: Partial<(typeof rows)[number]>) => setRows(rows.map((r, n) => (n === i ? { ...r, ...c } : r)))
  return (
    <Dialog open onClose={() => !busy && onClose()} title={`Payment for ${order.invoiceNo}`}>
      <form className="space-y-4 overflow-y-auto p-6" onSubmit={async (e) => {
        e.preventDefault()
        if (await submit(() => call('pending.collect', { clientRef, orderId: order.id, payments: rows.map((r) => ({ ...r, amount: r.amount! })), note }), `${rupees(sum)} received`)) onDone()
      }}>
        <div className="text-center"><p className="text-muted-foreground">Still to be paid</p><p className="num text-4xl font-extrabold tracking-tight">{rupees(order.due)}</p>{order.due < order.total && <p className="num text-sm text-muted-foreground">of a bill of {rupees(order.total)}</p>}</div>
        {rows.map((r, i) => (
          <div key={i} className="space-y-3 rounded-2xl bg-muted p-3">
            <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="How was it paid?">{methods.map((m) => <button key={m.id} type="button" role="radio" aria-checked={r.method === m.id} onClick={() => set(i, { method: m.id })} className="h-10 flex-1 rounded-full border bg-background px-4 text-sm font-bold whitespace-nowrap aria-checked:border-primary aria-checked:bg-primary aria-checked:text-white">{m.label}</button>)}</div>
            <div className="flex items-center gap-2">
              <MoneyInput className="flex-1" aria-label="Amount" value={r.amount} onChange={(amount) => set(i, { amount })} />
              {r.method && r.method !== 'cash' && <Input className="flex-1" aria-label="Reference" placeholder="Reference (optional)" maxLength={60} value={r.ref} onChange={(e) => set(i, { ref: e.target.value })} />}
              {rows.length > 1 && <Button size="icon" variant="ghost" aria-label="Remove this part" onClick={() => setRows(rows.filter((_, n) => n !== i))}><Trash2 /></Button>}
            </div>
          </div>
        ))}
        {rows.length < 4 && <Button size="sm" variant="outline" onClick={() => setRows([...rows, { method: '', amount: Math.max(0, order.due - sum) || null, ref: '' }])}><Plus /> Another method</Button>}
        {sum > order.due ? <p role="alert" className="text-sm font-semibold text-danger">That is {rupees(sum - order.due)} more than is open.</p> : sum < order.due && sum > 0 && <p className="num text-sm">{rupees(order.due - sum)} stays open.</p>}
        <Field label="Note (optional)"><Input maxLength={140} value={note} onChange={(e) => setNote(e.target.value)} /></Field>
        <Button type="submit" size="lg" variant="accent" className="w-full" disabled={busy || !ready}>{busy ? 'Saving…' : `I received ${rupees(sum)}`}</Button>
      </form>
    </Dialog>
  )
}

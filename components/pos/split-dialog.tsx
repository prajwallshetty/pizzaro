'use client'
import { useState } from 'react'
import { call, newRef } from '@/lib/client'
import { rupees } from '@/lib/pricing'
import type { OrderDTO } from '@/lib/types'
import { useSubmit } from '../hooks'
import { Button } from '../ui/button'
import { Dialog } from '../ui/dialog'
import { Stepper } from './customizer'

/** Choose what goes on the second bill. */
export function SplitDialog({ order, onClose, onDone }: { order: OrderDTO; onClose: () => void; onDone: (first: OrderDTO, second: OrderDTO) => void }) {
  const [move, setMove] = useState<Record<number, number>>({})
  const [clientRef] = useState(newRef)
  const { busy, submit } = useSubmit()
  const items = Object.entries(move).filter(([, q]) => q > 0).map(([id, qty]) => ({ itemId: Number(id), qty }))
  const left = order.items.reduce((a, i) => a + i.qty - (move[i.id] ?? 0), 0)
  const value = order.items.reduce((a, i) => a + i.unitPrice * (move[i.id] ?? 0), 0)
  return (
    <Dialog open onClose={onClose} title={`Split order ${order.orderNo}`}>
      <div className="space-y-1 overflow-y-auto p-6">
        <p className="mb-3 text-muted-foreground">Set how many of each go on the second bill. Discounts are removed and can be given again on each bill.</p>
        {order.items.map((i) => (
          <div key={i.id} className="flex items-center gap-3 py-1.5">
            <p className="min-w-0 flex-1"><span className="font-bold">{i.qty} x {i.name}</span> <span className="text-sm text-muted-foreground">{i.size} {rupees(i.unitPrice)}</span></p>
            <Stepper qty={move[i.id] ?? 0} onChange={(q) => setMove({ ...move, [i.id]: Math.max(0, Math.min(i.qty, q)) })} />
          </div>
        ))}
        <p className="num flex justify-between border-t pt-3 font-bold"><span>Second bill, before tax</span><span>{rupees(value)}</span></p>
      </div>
      <div className="border-t p-4">
        <Button className="w-full" size="lg" disabled={busy || !items.length || !left} onClick={async () => {
          const r = await submit(() => call('orders.split', { orderId: order.id, version: order.version, clientRef, items }))
          if (r) onDone(r.first, r.second)
        }}>{left ? 'Split into two bills' : 'Leave something on the first bill'}</Button>
      </div>
    </Dialog>
  )
}

'use client'
import { Button } from '../ui/button'
import { Dialog } from '../ui/dialog'
import type { Till } from './use-till'

/**
 * Asked before food the kitchen already has is taken off an order, and before leaving one with
 * unsent changes. Without it, the next customer's items could quietly replace the last one's.
 */
export function ChangeDialog({ till, leaving, busy, onSend, onNew, onUndo, onClose }: { till: Till; leaving: boolean; busy: boolean; onSend: () => void; onNew: () => void; onUndo: () => void; onClose: () => void }) {
  const { added, removed } = till.changes
  const no = till.draft.saved!.orderNo
  const list = (verb: string, rows: { name: string; qty: number }[], tone: string) => rows.map((r, i) => <li key={verb + i} className="flex gap-2 py-1.5"><b className={`w-20 shrink-0 ${tone}`}>{verb}</b><span className="num">{r.qty} x {r.name}</span></li>)
  return (
    <Dialog open onClose={onClose} title={leaving ? `Order ${no} has unsent changes` : `Change order ${no}?`} className="sm:max-w-md">
      <div className="space-y-4 overflow-y-auto p-6">
        <p className="text-sm text-muted-foreground">The kitchen already has order {no}. This would change it:</p>
        <ul className="divide-y rounded-2xl bg-muted px-4 py-1.5">{list('Cancel', removed, 'text-danger')}{list('Add', added, 'text-green-ink')}</ul>
        <div className="space-y-2">
          {till.draft.lines.length > 0 && <Button className="w-full" disabled={busy || !!till.problem} onClick={onSend}>Same customer: change order {no}</Button>}
          {added.length > 0 && <Button variant="outline" className="w-full" disabled={busy} onClick={onNew}>Another customer: make it a new order</Button>}
          <Button variant="ghost" className="w-full" disabled={busy} onClick={onUndo}>Leave order {no} as it was</Button>
        </div>
      </div>
    </Dialog>
  )
}

'use client'
import { money, rupees } from '@/lib/pricing'
import { received, type JobDTO, type OrderDTO } from '@/lib/types'
import { cn } from '@/lib/utils'

const SHOWN = 5
/** The words follow the print job: paper moving on screen is not proof that paper came out. */
function state(job: JobDTO | undefined) {
  if (!job || job.status === 'cancelled') return { text: 'Bill not sent to a printer', light: 'bg-white/30' }
  if (job.status === 'printed') return { text: job.proof === 'submitted' ? 'Bill handed to Windows' : job.proof === 'sent' ? 'Bill sent to the printer' : 'Bill printed', light: 'bg-green' }
  if (job.status === 'failed') return { text: 'Bill did not print', light: 'bg-danger' }
  if (job.status === 'uncertain') return { text: 'Check the printer', light: 'bg-orange' }
  if (job.error) return { text: 'Waiting for the printer', light: 'bg-orange animate-pulse' }
  return { text: 'Printing bill…', light: 'bg-green animate-pulse' }
}

/** A receipt feeding out of a printer. It runs again for every new print of this bill. */
export function ReceiptFeed({ order, job, method }: { order: OrderDTO; job: JobDTO | undefined; method: (id: string) => string }) {
  const { text, light } = state(job)
  const more = order.items.length - SHOWN
  return (
    <div>
      <div className="relative z-10 rounded-2xl bg-primary px-4 pt-2.5 pb-2 text-white">
        <p role="status" className="flex items-center gap-2 text-sm font-bold"><span className={cn('size-2 rounded-full', light)} />{text}</p>
        <div className="mt-2 h-1.5 rounded-full bg-black/60" />
      </div>
      {/* Cut off at the slot, so the paper seems to come out of it. */}
      <div className="-mt-2.5 overflow-hidden px-3">
        <div key={job?.id ?? 0} className="receipt-feed receipt-edge num space-y-2 bg-white px-4 pt-4 pb-5 font-mono text-xs">
          <p className="text-center font-bold uppercase">{order.shop?.name}<span className="block font-normal normal-case">{order.invoiceNo}</span></p>
          <ul className="space-y-0.5 border-y border-dashed border-foreground/30 py-2">
            {order.items.slice(0, SHOWN).map((i) => <li key={i.id} className="flex gap-2"><span className="min-w-0 flex-1 truncate">{i.qty} x {i.name}</span><span>{money(order.compReason ? i.freeValue * i.qty : i.lineTotal)}</span></li>)}
            {more > 0 && <li>and {more} more</li>}
          </ul>
          {order.compReason && <p className="flex justify-between gap-3"><span>Complimentary discount</span><span>-{money(order.worth)}</span></p>}
          <p className="flex justify-between gap-3"><span>{received(order).length ? 'Paid by' : 'Payment'}</span><span>{[...new Set([...received(order).map((p) => method(p.method)), ...(order.due ? ['pending'] : [])])].join(' and ') || (order.compReason ? 'Not for payment' : 'Free')}</span></p>
          <p className="flex items-baseline justify-between gap-3 text-base font-bold"><span>{order.compReason ? 'PAYABLE' : 'TOTAL'}</span><span>{rupees(order.total)}</span></p>
        </div>
      </div>
    </div>
  )
}

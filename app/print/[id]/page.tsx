import { notFound, redirect } from 'next/navigation'
import { AutoPrint } from '@/components/print-button'
import { money, rupees } from '@/lib/pricing'
import { sessionUser } from '@/lib/server/auth'
import { getDb, getSettings } from '@/lib/server/db'
import { getOrder } from '@/lib/server/orders'
import { qrPath } from '@/lib/print/qr'
import { feedbackUrl } from '@/lib/server/feedback'
import { payLabel, payStatus, received, TYPE_LABEL } from '@/lib/types'

export default async function PrintPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>
  searchParams: Promise<{ kind?: string }>
}) {
  const db = getDb()
  const user = await sessionUser(db)
  if (!user) redirect('/login')
  const { id } = await params
  const { kind } = await searchParams
  if (!/^\d{1,9}$/.test(id)) notFound()
  const o = await getOrder(db, Number(id))
  const s = await getSettings(db)
  const isKot = kind === 'kot'
  const kot = isKot ? await db.kot.findFirst({ where: { orderId: o.id }, orderBy: { id: 'desc' } }) : null
  const pay = o.status === 'confirmed' ? payStatus(o) : null
  const link = isKot ? '' : await feedbackUrl(db, o.id, s)
  const qr = link ? qrPath(link) : null

  return (
    <main className="mx-auto max-w-[340px] bg-white p-4 font-mono text-xs text-black print:max-w-none print:p-0">
      <AutoPrint auto />
      <div className="space-y-2 border border-dashed border-black/30 p-3 print:border-0 print:p-0">
        <div className="text-center">
          <p className="text-base font-bold uppercase">{s.shop.name || 'PIZZARO'}</p>
          {!isKot && s.shop.address && <p>{s.shop.address}</p>}
          {!isKot && s.shop.phone && <p>Ph: {s.shop.phone}</p>}
          {!isKot && s.tax.enabled && s.shop.gstin && <p>GSTIN: {s.shop.gstin}</p>}
          <p className="mt-1 font-bold">{isKot ? `KITCHEN ORDER TICKET${kot ? ` ${kot.number}` : ''}` : o.compReason ? `COMPLIMENTARY ${o.invoiceNo}` : o.invoiceNo ? `BILL ${o.invoiceNo}` : 'ESTIMATE'}</p>
        </div>

        <div className="border-y border-dashed border-black py-1.5">
          <p>Order: <b>{o.orderNo}</b> · {TYPE_LABEL[o.type]}{o.tableName ? ` (${o.tableName})` : ''}</p>
          <p>{o.confirmedWhen ?? o.createdWhen}</p>
          {!isKot && o.customerName && <p>Customer: {o.customerName}{o.mobile ? ` (${o.mobile})` : ''}</p>}
        </div>

        <ul className="space-y-1 border-b border-dashed border-black pb-1.5">
          {o.items.map((i) => (
            <li key={i.id}>
              <div className="flex justify-between gap-2">
                <span className="font-bold">{i.qty} x {i.name}{i.size ? ` (${i.size})` : ''}</span>
                {!isKot && <span>{money(o.compReason ? i.freeValue * i.qty : i.lineTotal)}</span>}
              </div>
              {(i.mods.length > 0 || i.note) && (
                <p className="pl-3 text-[11px] opacity-80">
                  {[...i.mods.map((m) => `+ ${m.name}`), i.note].filter(Boolean).join(', ')}
                </p>
              )}
            </li>
          ))}
        </ul>

        {!isKot && (
          <div className="space-y-0.5">
            {o.compReason ? <><div className="flex justify-between"><span>Original menu value</span><span>{money(o.worth)}</span></div><div className="flex justify-between"><span>Complimentary discount</span><span>-{money(o.worth)}</span></div></> : <div className="flex justify-between"><span>Subtotal</span><span>{money(o.subtotal)}</span></div>}
            {o.billDiscount > 0 && <div className="flex justify-between"><span>{o.discountLabel || 'Discount'}</span><span>-{money(o.billDiscount)}</span></div>}
            {o.pointsDiscount > 0 && <div className="flex justify-between"><span>Loyalty points</span><span>-{money(o.pointsDiscount)}</span></div>}
            {o.cgst > 0 && <div className="flex justify-between"><span>CGST</span><span>{money(o.cgst)}</span></div>}
            {o.sgst > 0 && <div className="flex justify-between"><span>SGST</span><span>{money(o.sgst)}</span></div>}
            {o.roundOff !== 0 && <div className="flex justify-between"><span>Round off</span><span>{money(o.roundOff)}</span></div>}
            <div className="flex justify-between border-t border-dashed border-black pt-1 text-base font-bold">
              <span>{o.compReason ? 'AMOUNT PAYABLE' : 'TOTAL'}</span>
              <span>{rupees(o.total)}</span>
            </div>
            {received(o).length > 0 && (
              <div className="pt-1 text-[11px]">
                {received(o).map((p, idx) => (
                  <div key={idx} className="flex justify-between">
                    <span>Paid by {payLabel(s.payments, p.method)}</span>
                    <span>{money(p.amount)}</span>
                  </div>
                ))}
              </div>
            )}
            {o.due > 0 && <div className="flex justify-between font-bold"><span>TO BE PAID</span><span>{rupees(o.due)}</span></div>}
            {pay && <p className="pt-1 text-center text-sm font-bold">{{ paid: 'PAID', partial: 'PARTIALLY PAID', unpaid: 'PAYMENT PENDING', refunded: 'REFUNDED', free: 'COMPLIMENTARY - NOT FOR PAYMENT' }[pay]}</p>}
          </div>
        )}

        {o.note && <p className="border-t border-dashed border-black pt-1">Note: {o.note}</p>}
        {!isKot && o.quote && <p className="pt-2 text-center">&ldquo;{o.quote}&rdquo;</p>}
        {qr && <div className="pt-2 text-center text-[11px]"><p>{s.feedback.caption}</p><svg viewBox={`0 0 ${qr.size} ${qr.size}`} className="mx-auto my-1 size-28" shapeRendering="crispEdges" role="img" aria-label="Feedback QR code"><path d={qr.d} /></svg></div>}
        {!isKot && s.receipt.footer && <p className="pt-1 text-center text-[11px] whitespace-pre-line">{s.receipt.footer}</p>}
      </div>
    </main>
  )
}

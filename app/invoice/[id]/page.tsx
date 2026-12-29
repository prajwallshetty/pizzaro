import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import { PrintButton } from '@/components/print-button'
import { AppError } from '@/lib/errors'
import { inWords, money, pct } from '@/lib/pricing'
import { getDb, getSettings } from '@/lib/server/db'
import { getOrder } from '@/lib/server/orders'
import { guard } from '@/lib/server/page'
import { payLabel, TYPE_LABEL } from '@/lib/types'

export const metadata: Metadata = { title: 'Invoice' }

/** A4 invoice, to print or save as PDF from the browser. */
export default async function Invoice({ params }: { params: Promise<{ id: string }> }) {
  await guard('pos')
  const id = Number((await params).id)
  if (!Number.isSafeInteger(id) || id < 1) notFound()
  const o = await getOrder(getDb(), id).catch((e) => {
    if (e instanceof AppError) notFound()
    throw e
  })
  if (!o.invoiceNo) notFound()
  const s = await getSettings(getDb())
  const shop = o.shop ?? s.shop
  const taxed = o.taxGroups.length > 0
  return (
    <main className="mx-auto max-w-[210mm] p-4 print:p-0">
      <div className="no-print mb-4 flex justify-end"><PrintButton /></div>
      <article className="num relative rounded-card bg-white p-8 text-sm sm:p-12 print:rounded-none print:p-[12mm]">
        {o.status === 'cancelled' && <p className="absolute top-1/3 left-1/2 -translate-x-1/2 -rotate-12 rounded-xl border-4 border-danger px-8 py-2 text-5xl font-extrabold text-danger opacity-60">CANCELLED</p>}
        <header className="flex items-start justify-between gap-6 border-b-2 border-primary pb-6">
          <div>
            <img src={shop.logo || s.shop.logo || '/brand/logo.png'} alt={shop.name} className="mb-3 max-h-28 w-52 object-contain object-left" />
            <p className="text-base font-bold">{shop.name}</p>
            <p className="max-w-xs whitespace-pre-line text-muted-foreground">{shop.address}</p>
            {shop.phone && <p>Phone {shop.phone}</p>}
            {shop.gstin && <p>GSTIN {shop.gstin}</p>}
            {shop.fssai && <p>FSSAI {shop.fssai}</p>}
          </div>
          <div className="text-right">
            <h1 className="text-2xl font-extrabold">{shop.gstin && taxed ? 'Tax invoice' : 'Bill'}</h1>
            <p className="mt-2 text-base font-bold">{o.invoiceNo}</p>
            <p>{o.confirmedWhen}</p>
            <p>Order {o.orderNo}, {TYPE_LABEL[o.type]}{o.tableName && `, table ${o.tableName}`}</p>
          </div>
        </header>
        {(o.customerName || o.mobile) && (
          <section className="py-5"><p className="text-muted-foreground">Billed to</p><p className="font-bold">{o.customerName}</p><p>{o.mobile}</p>{o.address && <p className="max-w-sm">{o.address}</p>}{o.customer?.gstin && <p>GSTIN {o.customer.gstin}</p>}</section>
        )}
        <table className="mt-5 w-full">
          <thead><tr className="border-b text-left [&>th]:py-2 [&>th]:font-bold"><th>Item</th>{taxed && <><th>HSN</th><th className="text-right">GST</th></>}<th className="text-right">Qty</th><th className="text-right">Rate</th><th className="text-right">Amount</th></tr></thead>
          <tbody>{o.items.map((i) => (
            <tr key={i.id} className="break-inside-avoid border-b align-top [&>td]:py-2.5">
              <td><b>{i.name}</b> {i.size}<span className="block text-muted-foreground">{[...(i.config.choices.length ? i.parts.map((p) => p.name) : []), ...i.mods.map((m) => m.name), ...(i.freeValue ? [`complimentary, worth ${money(i.freeValue)}`] : [])].join(', ')}</span></td>
              {taxed && <><td>{i.hsn}</td><td className="text-right">{pct(i.gstBps)}</td></>}<td className="text-right">{i.qty}</td><td className="text-right">{money(i.unitPrice)}</td><td className="text-right">{money(i.lineTotal)}</td>
            </tr>
          ))}</tbody>
        </table>
        <div className="mt-6 flex flex-wrap justify-between gap-8 break-inside-avoid">
          <div className="space-y-3">
            {taxed && (
              <table className="text-xs"><thead><tr className="text-left text-muted-foreground [&>th]:pr-5 [&>th]:pb-1"><th>GST</th><th>Taxable</th><th>CGST</th><th>SGST</th></tr></thead>
                <tbody>{o.taxGroups.map((g) => <tr key={g.bps} className="[&>td]:pr-5"><td>{pct(g.bps)}</td><td>{money(g.taxable)}</td><td>{money(g.cgst)}</td><td>{money(g.sgst)}</td></tr>)}</tbody></table>
            )}
            <p className="max-w-xs"><span className="text-muted-foreground">In words:</span> {inWords(o.total)}</p>
            <p>Paid by {o.payments.map((p) => `${payLabel(s.payments, p.method)} ${money(p.amount)}${p.ref && ` (${p.ref})`}`).join(', ') || 'no payment'}</p>
            {o.refunds.map((r) => <p key={r.id}>Refunded {money(r.amount)} on {r.when}, credit note {r.number}</p>)}
          </div>
          <dl className="w-64 space-y-1.5">
            {([['Subtotal', o.subtotal], [o.discountLabel || 'Discount', -o.billDiscount], ['Loyalty points', -o.pointsDiscount], ...(taxed ? [['Taxable value', o.taxable], ['CGST', o.cgst], ['SGST', o.sgst]] : []), ['Round off', o.roundOff]] as [string, number][]).filter(([l, v]) => v || l === 'Subtotal').map(([l, v]) => <div key={l} className="flex justify-between"><dt className="text-muted-foreground">{l}</dt><dd>{money(v)}</dd></div>)}
            <div className="flex justify-between border-t-2 border-primary pt-2 text-lg font-extrabold"><dt>Total</dt><dd>₹{money(o.total)}</dd></div>
            {taxed && o.gstInclusive && <p className="text-xs text-muted-foreground">Prices include GST</p>}
          </dl>
        </div>
        <footer className="mt-12 flex items-end justify-between text-muted-foreground"><p>{s.receipt.footer}</p><p>Computer generated, no signature needed</p></footer>
      </article>
    </main>
  )
}

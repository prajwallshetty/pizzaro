import { AppError } from '@/lib/errors'
import { getSettings } from '@/lib/server/db'
import { getOrder } from '@/lib/server/orders'
import { invoicePdf } from '@/lib/server/pdf'
import { allow, download, route } from '@/lib/server/route'

/** ?save=1 downloads it, to attach in WhatsApp by hand. */
export const GET = route(async ({ req, db, params }) => {
  await allow(db, 'pos')
  if (!/^\d{1,9}$/.test(params.id)) throw new AppError(404, 'NOT_FOUND', 'Bill not found.')
  const o = await getOrder(db, Number(params.id))
  if (!o.invoiceNo) throw new AppError(404, 'NOT_FOUND', 'This order has no bill yet.')
  return download(await invoicePdf(o, await getSettings(db)), `${o.invoiceNo.replace(/[^A-Za-z0-9-]/g, '-')}.pdf`, !new URL(req.url).searchParams.has('save'))
})

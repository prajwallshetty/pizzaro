import { getDb, getSettings } from '@/lib/server/db'
import { feedbackUrl } from '@/lib/server/feedback'
import { logError } from '@/lib/server/log'
import { getOrder } from '@/lib/server/orders'
import { invoicePdf } from '@/lib/server/pdf'
import { openLink } from '@/lib/server/share'

export const dynamic = 'force-dynamic'
const HEADERS = { 'Cache-Control': 'private, no-store', 'X-Robots-Tag': 'noindex, nofollow', 'Referrer-Policy': 'no-referrer' }
const page = (status: number, title: string, text: string) =>
  new Response(`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${title}</title><body style="font:16px system-ui;color:#0a1a38;display:grid;place-content:center;min-height:90vh;text-align:center;padding:1rem"><h1 style="font-size:1.4rem">${title}</h1><p>${text}</p>`, { status, headers: { ...HEADERS, 'Content-Type': 'text/html; charset=utf-8' } })

/** The one address customers can open without signing in. Whoever has the link sees this one bill and nothing else. */
export async function GET(_: Request, { params }: { params: Promise<{ token: string }> }) {
  try {
    const db = getDb()
    const id = await openLink(db, (await params).token)
    if (!id) return page(404, 'This link does not work any more', 'Please ask the restaurant for a new copy of your bill.')
    const o = await getOrder(db, id)
    const s = await getSettings(db)
    const pdf = await invoicePdf(o, s, true, await feedbackUrl(db, id, s))
    return new Response(new Uint8Array(pdf), { headers: { ...HEADERS, 'Content-Type': 'application/pdf', 'Content-Disposition': `inline; filename="${o.invoiceNo!.replace(/[^A-Za-z0-9-]/g, '-')}.pdf"` } })
  } catch (e) {
    logError('invoice link', e)
    return page(500, 'Something went wrong', 'Please try again in a minute.')
  }
}

import { isDate, route } from '@/lib/api'
import { createOrder, listOrders } from '@/lib/orders'

export const POST = route(async ({ req, db }) => createOrder(db, await req.json()))

export const GET = route(({ req, db }) => {
  const p = new URL(req.url).searchParams
  const date = (k: string) => (isDate(p.get(k)) ? p.get(k)! : undefined)
  const status = p.get('status')
  return listOrders(db, {
    q: p.get('q')?.trim().slice(0, 40) || undefined,
    from: date('from'),
    to: date('to'),
    status: status === 'confirmed' || status === 'cancelled' ? status : undefined,
    before: Number(p.get('before')) || undefined,
  })
})

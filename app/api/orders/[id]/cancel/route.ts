import { z } from 'zod'
import { intParam, route } from '@/lib/api'
import { requireAdmin } from '@/lib/auth'
import { cancelOrder } from '@/lib/orders'

const body = z.object({ reason: z.string().trim().min(3, 'Give a reason for cancelling').max(140) })

export const POST = route(async ({ req, db, params }) => {
  await requireAdmin(db)
  return cancelOrder(db, intParam(params.id), body.parse(await req.json()).reason)
})

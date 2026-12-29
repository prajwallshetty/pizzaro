import { z } from 'zod'
import { route } from '@/lib/api'
import { requireAdmin } from '@/lib/auth'
import { closeDay } from '@/lib/reports'

const body = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  countedCash: z.number().int().min(0).max(100_000_000_00).nullable(),
  note: z.string().trim().max(200),
})

export const POST = route(async ({ req, db }) => {
  await requireAdmin(db)
  const { date, countedCash, note } = body.parse(await req.json())
  closeDay(db, date, countedCash, note)
})

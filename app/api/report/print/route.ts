import { z } from 'zod'
import { route } from '@/lib/api'
import { requireAdmin } from '@/lib/auth'
import { AppError } from '@/lib/errors'
import { enqueue } from '@/lib/print/jobs'
import { getSettings } from '@/lib/settings'

const body = z.object({ date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) })

export const POST = route(async ({ req, db }) => {
  await requireAdmin(db)
  const payload = body.parse(await req.json())
  if (getSettings(db).printers.customer.type === 'none')
    throw new AppError(409, 'NO_PRINTER', 'Set up the customer printer in Settings first.')
  enqueue(db, { kind: 'closing', payload })
})

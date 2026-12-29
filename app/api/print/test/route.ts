import { z } from 'zod'
import { route } from '@/lib/api'
import { requireAdmin } from '@/lib/auth'
import { AppError } from '@/lib/errors'
import { enqueue } from '@/lib/print/jobs'
import { getSettings } from '@/lib/settings'

const body = z.object({ role: z.enum(['kitchen', 'customer']) })

export const POST = route(async ({ req, db }) => {
  await requireAdmin(db)
  const { role } = body.parse(await req.json())
  if (getSettings(db).printers[role].type === 'none') throw new AppError(409, 'NO_PRINTER', 'Choose a printer first.')
  return { jobId: enqueue(db, { kind: 'test', role }) }
})

/** Result of one test print. */
export const GET = route(({ req, db }) => {
  const id = Number(new URL(req.url).searchParams.get('job'))
  return db.prepare(`SELECT status, error FROM print_jobs WHERE id = ? AND kind = 'test'`).get(id) ?? { status: 'failed', error: 'Not found' }
})

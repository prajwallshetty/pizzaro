import { z } from 'zod'
import { intParam, route } from '@/lib/api'
import { acknowledgeJob, retryJob } from '@/lib/print/jobs'

const body = z.object({ action: z.enum(['retry', 'printed', 'dismiss']) })

export const POST = route(async ({ req, db, params }) => {
  const id = intParam(params.id)
  const { action } = body.parse(await req.json())
  if (action === 'retry') retryJob(db, id)
  else acknowledgeJob(db, id, action === 'printed')
})

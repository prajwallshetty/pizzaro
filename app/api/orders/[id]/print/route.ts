import { z } from 'zod'
import { intParam, route } from '@/lib/api'
import { requestPrint } from '@/lib/print/jobs'

const body = z.object({ kind: z.enum(['kot', 'receipt']) })

export const POST = route(async ({ req, db, params }) => ({
  result: requestPrint(db, intParam(params.id), body.parse(await req.json()).kind),
}))

import { AppError } from '@/lib/errors'
import { feedbackSchema } from '@/lib/feedback'
import { giveFeedback } from '@/lib/server/feedback'
import { route } from '@/lib/server/route'

/** Open to anyone with the code from a bill, without signing in. */
export const POST = route(async ({ req, db, params }) => {
  const body = await req.text()
  if (body.length > 4000) throw new AppError(413, 'TOO_LONG', 'That is too long.')
  await giveFeedback(db, params.token, feedbackSchema.parse(JSON.parse(body)))
}, true)

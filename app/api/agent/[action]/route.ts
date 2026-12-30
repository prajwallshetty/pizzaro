import { z } from 'zod'
import { AppError } from '@/lib/errors'
import { openSession, pair, sync } from '@/lib/server/agents'
import { isCloudView } from '@/lib/server/auth'
import { route } from '@/lib/server/route'

/** For the print agent only: it signs in with its own secret, never with a cookie. */
export const POST = route(async ({ req, db, params }) => {
  if (isCloudView()) throw new AppError(403, 'READ_ONLY', 'The cloud copy does not print.')
  const text = await req.text()
  if (text.length > 100_000) throw new AppError(413, 'TOO_LONG', 'Too large.')
  const body = JSON.parse(text)
  if (params.action === 'pair') return pair(db, z.object({ code: z.string().max(40) }).parse(body).code)
  if (params.action === 'session') return openSession(db, z.object({ secret: z.string().max(100) }).parse(body).secret)
  if (params.action === 'sync') return sync(db, req.headers.get('authorization')?.replace(/^Bearer /, '') ?? '', body)
  throw new AppError(404, 'NOT_FOUND', 'Not found.')
}, true)

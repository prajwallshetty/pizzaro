import { ZodError } from 'zod'
import { AppError } from '../errors'
import { can, type Perm } from '../perms'
import { isCloudView, sessionUser, type SessionUser } from './auth'
import { getDb, type DB } from './db'
import { isOnline } from './device'
import { logError } from './log'

const fail = (status: number, code: string, message: string, data?: unknown) => Response.json({ error: { code, message, data } }, { status })

export async function allow(db: DB, perm: Perm): Promise<SessionUser> {
  const user = await sessionUser(db)
  if (!user) throw new AppError(401, 'SIGNED_OUT', 'Please sign in again.')
  if (!can(user, perm)) throw new AppError(403, 'FORBIDDEN', 'Your account is not allowed to do this.')
  return user
}
export const noWrites = () => {
  if (isCloudView()) throw new AppError(403, 'READ_ONLY', 'The cloud copy only shows data. Make changes at the shop.')
}

type Ctx = { params: Promise<Record<string, string>> }

/**
 * Shared route wrapper: same-origin check for writes, and errors as JSON the screens can show.
 * `open` skips the check, for a route that uses no sign-in and so has nothing another site could abuse.
 */
export function route(handler: (a: { req: Request; db: DB; params: Record<string, string> }) => unknown, open = false) {
  return async (req: Request, ctx: Ctx): Promise<Response> => {
    try {
      if (req.method !== 'GET' && !open) {
        const origin = req.headers.get('origin')
        const host = ((isCloudView() || isOnline()) && req.headers.get('x-forwarded-host')) || req.headers.get('host')
        if (origin && new URL(origin).host !== host) return fail(403, 'BAD_ORIGIN', 'Request from another site was blocked.')
      }
      const out = await handler({ req, db: getDb(), params: await ctx.params })
      return out instanceof Response ? out : Response.json(out ?? { ok: true })
    } catch (e) {
      if (e instanceof AppError) return fail(e.status, e.code, e.message, e.data)
      if (e instanceof ZodError) return fail(400, 'INVALID', e.issues[0]?.message ?? 'Invalid input')
      if (e instanceof SyntaxError) return fail(400, 'INVALID', 'Invalid request')
      if (e instanceof Error && (e.message === 'aborted' || (e as { code?: string }).code === 'ECONNRESET')) return new Response(null, { status: 499 })
      logError(`${req.method} ${new URL(req.url).pathname}`, e)
      return fail(500, 'SERVER', 'Something went wrong. Nothing was saved. Try again.')
    }
  }
}
export const download = (data: Buffer, name: string, show = false) =>
  new Response(new Uint8Array(data), {
    headers: { 'Content-Type': name.endsWith('.pdf') ? 'application/pdf' : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'Content-Disposition': `${show ? 'inline' : 'attachment'}; filename="${name}"`, 'Cache-Control': 'private, no-store' },
  })

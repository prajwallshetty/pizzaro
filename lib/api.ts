import { ZodError } from 'zod'
import { getDb, type DB } from './db'
import { AppError } from './errors'

type Ctx = { params: Promise<Record<string, string>> }
type Handler = (a: { req: Request; db: DB; params: Record<string, string> }) => unknown

const fail = (status: number, code: string, message: string, data?: unknown) =>
  Response.json({ error: { code, message, data } }, { status })

/** Shared route wrapper: same-origin check for writes, and errors as JSON the till can show. */
export function route(handler: Handler) {
  return async (req: Request, ctx: Ctx): Promise<Response> => {
    try {
      if (req.method !== 'GET') {
        const origin = req.headers.get('origin')
        if (origin && new URL(origin).host !== req.headers.get('host'))
          return fail(403, 'BAD_ORIGIN', 'Request from another site was blocked.')
      }
      const out = await handler({ req, db: getDb(), params: await ctx.params })
      return out instanceof Response ? out : Response.json(out ?? { ok: true })
    } catch (e) {
      if (e instanceof AppError) return fail(e.status, e.code, e.message, e.data)
      if (e instanceof ZodError) return fail(400, 'INVALID', e.issues[0]?.message ?? 'Invalid input')
      if (e instanceof SyntaxError) return fail(400, 'INVALID', 'Invalid request')
      console.error('[api]', req.method, new URL(req.url).pathname, e)
      return fail(500, 'SERVER', 'Something went wrong. Nothing was saved. Try again.')
    }
  }
}

export const intParam = (v: string) => {
  if (!/^\d{1,15}$/.test(v)) throw new AppError(404, 'NOT_FOUND', 'Not found.')
  return Number(v)
}
export const isDate = (v: string | null): v is string => !!v && /^\d{4}-\d{2}-\d{2}$/.test(v)

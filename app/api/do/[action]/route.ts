import { AppError } from '@/lib/errors'
import { actions } from '@/lib/server/actions'
import type { Action } from '@/lib/server/actions/define'
import type { SessionUser } from '@/lib/server/auth'
import { allow, noWrites, route } from '@/lib/server/route'

/** The one door for all actions: checks who is asking, what they send, and whether changes are allowed here. */
export const POST = route(async ({ req, db, params }) => {
  const action: Action | undefined = Object.hasOwn(actions, params.action) ? actions[params.action as keyof typeof actions] : undefined
  if (!action) throw new AppError(404, 'NOT_FOUND', 'Unknown action.')
  if (action.write) noWrites()
  const user = action.perm === 'public' ? (null as unknown as SessionUser) : await allow(db, action.perm)
  return action.run({ db, input: action.schema.parse(await req.json()), user, now: Date.now() })
})

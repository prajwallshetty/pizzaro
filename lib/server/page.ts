import { redirect } from 'next/navigation'
import { can, HOME, type Perm } from '../perms'
import { sessionUser, type SessionUser } from './auth'
import { getDb } from './db'

/** The signed-in person, or off to setup / sign-in / their own first page. */
export async function guard(perm: Perm): Promise<SessionUser> {
  const db = getDb()
  const user = await sessionUser(db)
  if (!user) redirect((await db.user.count()) ? '/login' : '/setup')
  if (!can(user.role, perm)) redirect(HOME[user.role])
  return user
}

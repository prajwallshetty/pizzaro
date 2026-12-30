import { redirect } from 'next/navigation'
import { cache } from 'react'
import { can, home, type Perm } from '../perms'
import { sessionUser, type SessionUser } from './auth'
import { getDb, getSettings } from './db'

// The layout and the page both need these; each is looked up once per request.
const currentUser = cache(() => sessionUser())
export const pageSettings = cache(() => getSettings(getDb()))

/** The signed-in person, or off to sign-in / their own first page. */
export async function guard(perm: Perm): Promise<SessionUser> {
  const user = await currentUser()
  if (!user) redirect('/login')
  if (!can(user, perm)) redirect(home(user))
  return user
}

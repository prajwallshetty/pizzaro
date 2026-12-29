import type { Metadata } from 'next'
import { redirect } from 'next/navigation'
import { LoginForm } from '@/components/login-form'
import { home } from '@/lib/perms'
import { isCloudView, sessionUser } from '@/lib/server/auth'
import { getDb, getSettings } from '@/lib/server/db'

export const metadata: Metadata = { title: 'Sign in' }
export default async function Login() {
  const db = getDb()
  const user = await sessionUser(db)
  if (user) redirect(home(user))
  const people = await db.user.findMany({ where: { active: true }, select: { id: true, name: true, role: true }, orderBy: { name: 'asc' } })
  if (!people.length && !isCloudView()) redirect('/setup')
  // The cloud address is public, so it does not list who works here.
  return <LoginForm people={isCloudView() ? null : people} logo={(await getSettings(db)).shop.logo} />
}

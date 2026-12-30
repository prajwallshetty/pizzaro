import type { Metadata } from 'next'
import { redirect } from 'next/navigation'
import { DeviceForm } from '@/components/device-form'
import { LoginForm } from '@/components/login-form'
import { home } from '@/lib/perms'
import { isCloudView, sessionUser } from '@/lib/server/auth'
import { getDb, getSettings } from '@/lib/server/db'
import { trusted } from '@/lib/server/device'

export const metadata: Metadata = { title: 'Sign in' }
export default async function Login() {
  const db = getDb()
  const user = await sessionUser(db)
  if (user) redirect(home(user))
  if (!(await trusted())) return <DeviceForm />
  const people = await db.user.findMany({ where: { active: true }, select: { id: true, name: true, role: true }, orderBy: { name: 'asc' } })
  if (!people.length && !isCloudView()) redirect('/setup')
  // The cloud address is public, so it does not list who works here.
  return <LoginForm people={isCloudView() ? null : people} logo={(await getSettings(db)).shop.logo} />
}

import type { Metadata } from 'next'
import { redirect } from 'next/navigation'
import { SetupForm } from '@/components/setup-form'
import { isCloudView } from '@/lib/server/auth'
import { getDb } from '@/lib/server/db'
import { trusted } from '@/lib/server/device'

export const metadata: Metadata = { title: 'Set up' }
export default async function Setup() {
  if (isCloudView() || (await getDb().user.count()) || !(await trusted())) redirect('/login')
  return <SetupForm />
}

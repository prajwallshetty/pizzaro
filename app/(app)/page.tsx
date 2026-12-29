import type { Metadata } from 'next'
import { Dashboard } from '@/components/dashboard'
import { actions } from '@/lib/server/actions'
import { isCloudView } from '@/lib/server/auth'
import { getDb } from '@/lib/server/db'
import { guard } from '@/lib/server/page'

export const metadata: Metadata = { title: 'Dashboard' }
export default async function Page() {
  const user = await guard('dashboard')
  return <Dashboard first={await actions['dashboard.get'].run({ db: getDb(), input: { span: 'day' }, user, now: Date.now() })} cloud={isCloudView()} />
}

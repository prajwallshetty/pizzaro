import type { Metadata } from 'next'
import { Staff } from '@/components/staff'
import { isCloudView } from '@/lib/server/auth'
import { guard } from '@/lib/server/page'

export const metadata: Metadata = { title: 'Staff and log' }
export default async function Page() {
  await guard('audit')
  return <Staff cloud={isCloudView()} />
}

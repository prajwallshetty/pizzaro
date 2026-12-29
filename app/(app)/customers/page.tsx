import type { Metadata } from 'next'

import { Customers } from '@/components/customers'
import { guard } from '@/lib/server/page'
import { isCloudView } from '@/lib/server/auth'
import { getDb, getSettings } from '@/lib/server/db'

export const metadata: Metadata = { title: 'Customers' }
export default async function Page() {
  await guard('customers')
  return <Customers loyalty={(await getSettings(getDb())).loyalty.enabled} cloud={isCloudView()} />
}

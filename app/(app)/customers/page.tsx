import type { Metadata } from 'next'

import { Customers } from '@/components/customers'
import { guard, pageSettings } from '@/lib/server/page'
import { isCloudView } from '@/lib/server/auth'

export const metadata: Metadata = { title: 'Customers' }
export default async function Page() {
  await guard('customers')
  return <Customers loyalty={(await pageSettings()).loyalty.enabled} cloud={isCloudView()} />
}

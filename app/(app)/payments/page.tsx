import type { Metadata } from 'next'
import { Pending } from '@/components/pending'
import { isCloudView } from '@/lib/server/auth'
import { guard, pageSettings } from '@/lib/server/page'
import { businessDate } from '@/lib/time'

export const metadata: Metadata = { title: 'Pending collections' }
export default async function Page() {
  await guard('customers.due')
  return <Pending today={businessDate(Date.now(), (await pageSettings()).numbering.dayStartHour)} cloud={isCloudView()} />
}

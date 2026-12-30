import type { Metadata } from 'next'
import { Inventory } from '@/components/inventory'
import { isCloudView } from '@/lib/server/auth'
import { guard, pageSettings } from '@/lib/server/page'
import { businessDate } from '@/lib/time'

export const metadata: Metadata = { title: 'Inventory' }
export default async function Page() {
  await guard('inventory')
  return <Inventory today={businessDate(Date.now(), (await pageSettings()).numbering.dayStartHour)} cloud={isCloudView()} />
}

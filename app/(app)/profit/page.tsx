import type { Metadata } from 'next'
import { Profit } from '@/components/profit'
import { isCloudView } from '@/lib/server/auth'
import { guard, pageSettings } from '@/lib/server/page'
import { businessDate } from '@/lib/time'

export const metadata: Metadata = { title: 'Profitability' }
export default async function Page() {
  await guard('reports')
  return <Profit today={businessDate(Date.now(), (await pageSettings()).numbering.dayStartHour)} cloud={isCloudView()} />
}

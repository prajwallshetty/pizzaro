import type { Metadata } from 'next'
import { Complimentary } from '@/components/complimentary'
import { guard, pageSettings } from '@/lib/server/page'
import { businessDate } from '@/lib/time'

export const metadata: Metadata = { title: 'Complimentary' }
export default async function Page() {
  await guard('reports')
  return <Complimentary today={businessDate(Date.now(), (await pageSettings()).numbering.dayStartHour)} />
}

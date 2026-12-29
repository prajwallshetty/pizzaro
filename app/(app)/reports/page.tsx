import type { Metadata } from 'next'
import { Reports } from '@/components/reports'
import { getDb, getSettings } from '@/lib/server/db'
import { guard } from '@/lib/server/page'
import { REPORTS } from '@/lib/server/reports'
import { businessDate } from '@/lib/time'

export const metadata: Metadata = { title: 'Reports' }
export default async function Page() {
  await guard('reports')
  return <Reports today={businessDate(Date.now(), (await getSettings(getDb())).numbering.dayStartHour)} defs={REPORTS.map(({ run: _, ...r }) => r)} />
}

import type { Metadata } from 'next'
import { Reports } from '@/components/reports'
import { getDb, getSettings } from '@/lib/server/db'
import { guard } from '@/lib/server/page'
import { allReports, mayRead } from '@/lib/server/reports'
import { businessDate } from '@/lib/time'

export const metadata: Metadata = { title: 'Reports' }
export default async function Page() {
  const user = await guard('reports')
  return <Reports today={businessDate(Date.now(), (await getSettings(getDb())).numbering.dayStartHour)} defs={allReports().filter(mayRead(user.perms)).map(({ run: _, ...r }) => r)} />
}

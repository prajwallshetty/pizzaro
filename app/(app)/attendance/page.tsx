import type { Metadata } from 'next'
import { AttendancePage } from '@/components/attendance'
import { isCloudView } from '@/lib/server/auth'
import { getDb, getSettings } from '@/lib/server/db'
import { guard } from '@/lib/server/page'
import { businessDate } from '@/lib/time'

export const metadata: Metadata = { title: 'Attendance and pay' }
export default async function Page() {
  await guard('attendance')
  return <AttendancePage today={businessDate(Date.now(), (await getSettings(getDb())).numbering.dayStartHour)} cloud={isCloudView()} />
}

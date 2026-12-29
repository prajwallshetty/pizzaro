import type { Metadata } from 'next'

import { Register } from '@/components/register'
import { guard } from '@/lib/server/page'
import { isCloudView } from '@/lib/server/auth'
import { getDb, getSettings } from '@/lib/server/db'
import { businessDate } from '@/lib/time'

export const metadata: Metadata = { title: 'Cash register' }
export default async function Page() {
  await guard('register')
  const s = await getSettings(getDb())
  const today = businessDate(Date.now(), s.numbering.dayStartHour)
  return <Register today={today} monthStart={`${today.slice(0, 7)}-01`} categories={s.pos.expenseCategories} cloud={isCloudView()} />
}

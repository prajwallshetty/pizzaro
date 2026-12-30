import type { Metadata } from 'next'
import { Expenses } from '@/components/expenses'
import { isCloudView } from '@/lib/server/auth'
import { guard, pageSettings } from '@/lib/server/page'
import { businessDate } from '@/lib/time'

export const metadata: Metadata = { title: 'Expenses' }
export default async function Page() {
  await guard('expenses')
  const s = await pageSettings()
  const today = businessDate(Date.now(), s.numbering.dayStartHour)
  return <Expenses today={today} monthStart={`${today.slice(0, 7)}-01`} categories={s.pos.expenseCategories} cloud={isCloudView()} />
}

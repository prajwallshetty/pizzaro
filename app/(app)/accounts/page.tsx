import type { Metadata } from 'next'
import { Accounts } from '@/components/accounts'
import { isCloudView } from '@/lib/server/auth'
import { guard, pageSettings } from '@/lib/server/page'
import { businessDate } from '@/lib/time'

export const metadata: Metadata = { title: 'Accounts' }
export default async function Page() {
  await guard('accounts')
  const s = await pageSettings()
  return <Accounts today={businessDate(Date.now(), s.numbering.dayStartHour)} lockedUntil={s.accounts.lockedUntil} cloud={isCloudView()} />
}

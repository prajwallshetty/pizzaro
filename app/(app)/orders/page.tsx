import type { Metadata } from 'next'
import { Suspense } from 'react'
import { Orders } from '@/components/orders'
import { guard } from '@/lib/server/page'
import { isCloudView } from '@/lib/server/auth'
import { getDb, getSettings } from '@/lib/server/db'
import { businessDate } from '@/lib/time'

export const metadata: Metadata = { title: 'Orders' }
export default async function Page() {
  await guard('pos')
  const s = await getSettings(getDb())
  return <Suspense><Orders today={businessDate(Date.now(), s.numbering.dayStartHour)} reasons={s.pos.cancelReasons} cloud={isCloudView()} /></Suspense>
}

import type { Metadata } from 'next'
import { redirect } from 'next/navigation'
import { Suspense } from 'react'
import { Pos } from '@/components/pos/pos'
import { isCloudView } from '@/lib/server/auth'
import { getDb, getSettings } from '@/lib/server/db'
import { getMenu } from '@/lib/server/menu'
import { guard } from '@/lib/server/page'
import { businessDate } from '@/lib/time'

export const metadata: Metadata = { title: 'Billing' }
export default async function Page() {
  await guard('pos')
  if (isCloudView()) redirect('/')
  const settings = await getSettings(getDb())
  return <Suspense><Pos menu={await getMenu(getDb())} settings={settings} today={businessDate(Date.now(), settings.numbering.dayStartHour)} /></Suspense>
}

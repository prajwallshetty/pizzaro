import type { Metadata } from 'next'
import { Suspense } from 'react'
import { FeedbackPage } from '@/components/feedback'
import { isCloudView } from '@/lib/server/auth'
import { guard, pageSettings } from '@/lib/server/page'
import { businessDate } from '@/lib/time'

export const metadata: Metadata = { title: 'Feedback' }
export default async function Page() {
  await guard('reports')
  return <Suspense><FeedbackPage today={businessDate(Date.now(), (await pageSettings()).numbering.dayStartHour)} cloud={isCloudView()} /></Suspense>
}

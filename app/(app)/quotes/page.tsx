import type { Metadata } from 'next'
import { Quotes } from '@/components/quotes'
import { isCloudView } from '@/lib/server/auth'
import { guard, pageSettings } from '@/lib/server/page'

export const metadata: Metadata = { title: 'Quotes' }
export default async function Page() {
  await guard('quotes')
  return <Quotes settings={await pageSettings()} cloud={isCloudView()} />
}

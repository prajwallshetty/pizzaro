import type { Metadata } from 'next'
import { Quotes } from '@/components/quotes'
import { isCloudView } from '@/lib/server/auth'
import { getDb, getSettings } from '@/lib/server/db'
import { guard } from '@/lib/server/page'

export const metadata: Metadata = { title: 'Quotes' }
export default async function Page() {
  await guard('quotes')
  return <Quotes settings={await getSettings(getDb())} cloud={isCloudView()} />
}

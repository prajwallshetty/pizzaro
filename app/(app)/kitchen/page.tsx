import type { Metadata } from 'next'

import { Kitchen } from '@/components/kitchen'
import { guard } from '@/lib/server/page'


export const metadata: Metadata = { title: 'Kitchen' }
export default async function Page() {
  await guard('kitchen')
  return <Kitchen />
}

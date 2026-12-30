import type { Metadata } from 'next'
import { redirect } from 'next/navigation'
import { Printers } from '@/components/printers'
import { isCloudView } from '@/lib/server/auth'
import { guard } from '@/lib/server/page'

export const metadata: Metadata = { title: 'Printers' }
export default async function Page() {
  await guard('settings')
  if (isCloudView()) redirect('/')
  return <Printers />
}

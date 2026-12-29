import type { Metadata } from 'next'
import { Register } from '@/components/register'
import { guard } from '@/lib/server/page'
import { isCloudView } from '@/lib/server/auth'

export const metadata: Metadata = { title: 'Cash register' }
export default async function Page() {
  await guard('register')
  return <Register cloud={isCloudView()} />
}

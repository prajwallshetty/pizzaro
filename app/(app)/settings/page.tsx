import type { Metadata } from 'next'
import { redirect } from 'next/navigation'
import { SettingsScreen } from '@/components/settings'
import { isCloudView } from '@/lib/server/auth'
import { guard, pageSettings } from '@/lib/server/page'
import { version } from '@/package.json'

export const metadata: Metadata = { title: 'Settings' }
export default async function Page() {
  const user = await guard('settings')
  if (isCloudView()) redirect('/')
  return <SettingsScreen first={await pageSettings()} version={version} role={user.role} />
}

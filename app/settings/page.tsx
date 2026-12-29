import { PinGate } from '@/components/pin-gate'
import { SettingsScreen } from '@/components/settings/settings-screen'
import { hasPin, isAdmin } from '@/lib/auth'
import { getDb } from '@/lib/db'
import { getMenu } from '@/lib/menu'
import { getSettings } from '@/lib/settings'

export default async function Page({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  const db = getDb()
  if (!(await isAdmin(db))) return <PinGate />
  return <SettingsScreen initial={getSettings(db)} menu={getMenu(db, true)} hasPin={hasPin(db)} tab={(await searchParams).tab ?? 'shop'} />
}

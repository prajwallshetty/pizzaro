import { Shell } from '@/components/shell'
import { UserProvider } from '@/components/user'
import { isCloudView } from '@/lib/server/auth'
import { getDb, getSettings } from '@/lib/server/db'
import { guard } from '@/lib/server/page'

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const user = await guard('any')
  const s = await getSettings(getDb())
  return (
    <UserProvider user={user} methods={s.payments} whatsapp={{ enabled: s.whatsapp.enabled && !isCloudView(), countryCode: s.whatsapp.countryCode, link: !!s.whatsapp.publicUrl && s.whatsapp.template.includes('{invoice_link}') }}>
      <Shell user={user} shop={s.shop.name} logo={s.shop.logo} cloud={isCloudView()}>{children}</Shell>
    </UserProvider>
  )
}

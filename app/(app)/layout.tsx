import { Shell } from '@/components/shell'
import { UserProvider } from '@/components/user'
import { publicAddress } from '@/lib/server/address'
import { isCloudView } from '@/lib/server/auth'
import { getDb } from '@/lib/server/db'
import { station } from '@/lib/server/qz'
import { guard, pageSettings } from '@/lib/server/page'

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const user = await guard('any')
  const [s, device] = await Promise.all([pageSettings(), isCloudView() ? null : station(getDb())])
  return (
    <UserProvider user={user} methods={s.payments} whatsapp={{ enabled: s.whatsapp.enabled && !isCloudView(), countryCode: s.whatsapp.countryCode, link: !!publicAddress(s) && s.whatsapp.template.includes('{invoice_link}') }}>
      <Shell user={user} shop={s.shop.name} logo={s.shop.logo} cloud={isCloudView()} kitchen={s.pos.kitchenScreen || user.role === 'kitchen'} station={device && { id: device.id, name: device.name }}>{children}</Shell>
    </UserProvider>
  )
}

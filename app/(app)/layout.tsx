import { Shell } from '@/components/shell'
import { UserProvider } from '@/components/user'
import { isCloudView } from '@/lib/server/auth'
import { getDb, getSettings } from '@/lib/server/db'
import { guard } from '@/lib/server/page'

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const user = await guard('any')
  return (
    <UserProvider user={user}>
      <Shell user={user} shop={(await getSettings(getDb())).shop.name} cloud={isCloudView()}>{children}</Shell>
    </UserProvider>
  )
}

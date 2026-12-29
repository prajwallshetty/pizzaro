import type { Metadata } from 'next'
import { MenuScreen } from '@/components/menu/menu'
import { isCloudView } from '@/lib/server/auth'
import { getDb } from '@/lib/server/db'
import { guard } from '@/lib/server/page'

export const metadata: Metadata = { title: 'Menu' }
export default async function Page() {
  await guard('menu.sellout')
  const printers = await getDb().printer.findMany({ where: { use: 'kitchen', active: true }, select: { id: true, name: true }, orderBy: { id: 'asc' } })
  return <MenuScreen printers={printers} cloud={isCloudView()} />
}

import { Billing } from '@/components/billing/billing'
import { getDb } from '@/lib/db'
import { getMenu } from '@/lib/menu'
import { getSettings } from '@/lib/settings'

export default function Page() {
  const db = getDb()
  const s = getSettings(db)
  return <Billing menu={getMenu(db)} tax={s.tax} receiptOn={s.printers.customer.type !== 'none'} />
}

import { Bills } from '@/components/bills'
import { getDb } from '@/lib/db'
import { listOrders } from '@/lib/orders'
import { today } from '@/lib/reports'

export default async function Page({ searchParams }: { searchParams: Promise<{ order?: string }> }) {
  const db = getDb()
  const date = today(db)
  const open = Number((await searchParams).order) || null
  return <Bills today={date} initial={listOrders(db, { from: date, to: date })} openId={open} />
}

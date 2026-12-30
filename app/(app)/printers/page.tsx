import type { Metadata } from 'next'
import { redirect } from 'next/navigation'
import { Printers } from '@/components/printers'
import { isCloudView } from '@/lib/server/auth'
import { guard, pageSettings } from '@/lib/server/page'

export const metadata: Metadata = { title: 'Printer settings' }
export default async function Page() {
  await guard('settings')
  if (isCloudView()) redirect('/')
  const { kot, receipt } = await pageSettings()
  return <Printers tickets={{ kot: { showPrices: kot.showPrices, showCustomer: kot.showCustomer }, receipt: { autoPrint: receipt.autoPrint, showLogo: receipt.showLogo } }} />
}

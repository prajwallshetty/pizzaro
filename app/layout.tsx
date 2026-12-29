import '@fontsource-variable/instrument-sans/wght.css'
import './globals.css'
import type { Metadata, Viewport } from 'next'
import { Toaster } from 'sonner'
import { Nav } from '@/components/nav'
import { PrintAlerts, PrintStatusProvider } from '@/components/print-status'
import { getDb } from '@/lib/db'
import { getSettings } from '@/lib/settings'

// Every page shows live data from the shop database.
export const dynamic = 'force-dynamic'

export const metadata: Metadata = { title: 'Pizza billing' }
export const viewport: Viewport = { themeColor: '#ffffff', colorScheme: 'light' }

export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className="flex h-dvh flex-col overflow-hidden">
        <PrintStatusProvider>
          <Nav shop={getSettings(getDb()).shop.name} />
          <PrintAlerts />
          <main className="min-h-0 flex-1">{children}</main>
          <Toaster theme="light" position="bottom-left" richColors closeButton />
        </PrintStatusProvider>
      </body>
    </html>
  )
}

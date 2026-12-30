import '@fontsource-variable/urbanist/wght.css'
import './globals.css'
import type { Metadata, Viewport } from 'next'
import { Toaster } from 'sonner'

// Every page shows live data from the shop database.
export const dynamic = 'force-dynamic'

export const metadata: Metadata = { title: { default: 'PIZZARO POS', template: '%s | PIZZARO POS' } }
export const viewport: Viewport = { themeColor: '#eef0f4', colorScheme: 'light' }

export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>
        {children}
        <Toaster theme="light" position="top-center" visibleToasts={1} richColors toastOptions={{ style: { fontFamily: "inherit", fontSize: "0.95rem" } }} />
      </body>
    </html>
  )
}

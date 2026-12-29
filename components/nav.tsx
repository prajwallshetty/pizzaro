'use client'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { cn } from '@/lib/utils'
import { PrinterDot } from './print-status'

const LINKS = [
  ['/', 'Billing'],
  ['/bills', 'Bills'],
  ['/report', 'Day report'],
  ['/settings', 'Settings'],
]

export function Nav({ shop }: { shop: string }) {
  const path = usePathname()
  return (
    <header className="flex h-14 shrink-0 items-center gap-2 border-b px-3 sm:gap-6 sm:px-4">
      <span className="hidden max-w-60 truncate text-lg font-semibold sm:block">{shop}</span>
      <nav className="flex h-full flex-1 sm:gap-1">
        {LINKS.map(([href, label]) => (
          <Link
            key={href}
            href={href}
            aria-current={path === href ? 'page' : undefined}
            className={cn(
              'flex items-center border-b-2 border-transparent px-2.5 text-sm font-medium whitespace-nowrap text-muted-foreground hover:text-foreground sm:px-3',
              path === href && 'border-primary text-foreground',
            )}
          >
            {label}
          </Link>
        ))}
      </nav>
      <PrinterDot />
    </header>
  )
}

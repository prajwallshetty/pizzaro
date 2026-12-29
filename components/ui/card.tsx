import type { ReactNode } from 'react'
import { cn } from '@/lib/utils'

export const Card = ({ className, children }: { className?: string; children: ReactNode }) => (
  <section className={cn('rounded-card bg-background p-5', className)}>{children}</section>
)

export function CardTitle({ title, hint, children }: { title: string; hint?: string; children?: ReactNode }) {
  return (
    <div className="mb-4 flex items-start justify-between gap-3">
      <div>
        <h2 className="text-base font-bold">{title}</h2>
        {hint && <p className="text-sm text-muted-foreground">{hint}</p>}
      </div>
      {children}
    </div>
  )
}

const TONES = {
  neutral: 'bg-muted text-foreground', good: 'bg-green-soft text-green-ink', warn: 'bg-warning-soft text-warning',
  bad: 'bg-danger-soft text-danger', blue: 'bg-blue-soft text-blue', lavender: 'bg-lavender-soft text-[#4c3ab8]',
}
export type Tone = keyof typeof TONES
export const Badge = ({ tone = 'neutral', children, className }: { tone?: Tone; children: ReactNode; className?: string }) => (
  <span className={cn('inline-flex h-6 items-center gap-1 rounded-full px-2.5 text-xs font-bold whitespace-nowrap [&_svg]:size-3', TONES[tone], className)}>{children}</span>
)

/** Shown where a list would be. Says what to do next. */
export const Empty = ({ title, children }: { title: string; children?: ReactNode }) => (
  <div className="grid place-items-center gap-2 px-6 py-12 text-center">
    <p className="font-bold">{title}</p>
    {children && <div className="max-w-sm text-sm text-muted-foreground">{children}</div>}
  </div>
)
export const Loading = () => <div className="py-12 text-center text-sm text-muted-foreground" role="status">Loading…</div>

export const Veg = ({ veg, className }: { veg: boolean; className?: string }) => (
  <span role="img" aria-label={veg ? 'Veg' : 'Non-veg'} className={cn('grid size-4 shrink-0 place-items-center rounded-[4px] border-[1.5px] bg-white', veg ? 'border-green' : 'border-danger', className)}>
    <span className={cn('size-1.5 rounded-full', veg ? 'bg-green' : 'bg-danger')} />
  </span>
)

/** Page title with its buttons on the right. */
export function PageHead({ title, hint, children }: { title: string; hint?: string; children?: ReactNode }) {
  return (
    <header className="mb-5 flex flex-wrap items-center justify-between gap-3">
      <div>
        <h1 className="text-2xl font-bold tracking-tight sm:text-[1.75rem]">{title}</h1>
        {hint && <p className="text-muted-foreground">{hint}</p>}
      </div>
      <div className="flex flex-wrap items-center gap-2">{children}</div>
    </header>
  )
}

export const th = 'px-3 py-2.5 text-left text-xs font-bold text-muted-foreground whitespace-nowrap'
export const td = 'px-3 py-3 align-middle'

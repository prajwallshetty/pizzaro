'use client'
import { Switch as SwitchPrimitive } from 'radix-ui'
import type { ComponentProps, ReactNode } from 'react'
import { cn } from '@/lib/utils'

const box =
  'w-full rounded-lg border bg-background px-3 text-base sm:text-sm placeholder:text-muted-foreground/70 focus-visible:outline-offset-0 disabled:opacity-50'

export const Input = ({ className, ...p }: ComponentProps<'input'>) => (
  <input autoComplete="off" className={cn(box, 'h-10', className)} {...p} />
)
export const Select = ({ className, ...p }: ComponentProps<'select'>) => (
  <select className={cn(box, 'h-10', className)} {...p} />
)

export function Field({ label, hint, children, className }: { label: string; hint?: string; children: ReactNode; className?: string }) {
  return (
    <label className={cn('block', className)}>
      <span className="mb-1.5 block text-sm font-medium">{label}</span>
      {children}
      {hint && <span className="mt-1 block text-xs text-muted-foreground">{hint}</span>}
    </label>
  )
}

export function Toggle({ label, hint, checked, onChange }: { label: string; hint?: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="flex cursor-pointer items-center justify-between gap-4 py-1">
      <span>
        <span className="block text-sm font-medium">{label}</span>
        {hint && <span className="block text-xs text-muted-foreground">{hint}</span>}
      </span>
      <SwitchPrimitive.Root
        checked={checked}
        onCheckedChange={onChange}
        className="relative h-6 w-10 shrink-0 rounded-full bg-[#c3cbc6] data-[state=checked]:bg-primary"
      >
        <SwitchPrimitive.Thumb className="block size-5 translate-x-0.5 rounded-full bg-white shadow-sm data-[state=checked]:translate-x-[18px]" />
      </SwitchPrimitive.Root>
    </label>
  )
}

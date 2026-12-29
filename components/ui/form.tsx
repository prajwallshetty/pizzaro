'use client'
import { Switch as SwitchPrimitive } from 'radix-ui'
import { useState, type ComponentProps, type ReactNode } from 'react'
import { toPaise } from '@/lib/pricing'
import { cn } from '@/lib/utils'

const box =
  'w-full rounded-xl border bg-background px-3.5 text-base sm:text-sm placeholder:text-muted-foreground/70 focus-visible:outline-offset-0 disabled:opacity-50'

export const Input = ({ className, ...p }: ComponentProps<'input'>) => (
  <input autoComplete="off" className={cn(box, 'h-11', className)} {...p} />
)
export const Select = ({ className, ...p }: ComponentProps<'select'>) => (
  <select className={cn(box, 'h-11', className)} {...p} />
)

export const Textarea = ({ className, ...p }: ComponentProps<'textarea'>) => <textarea rows={2} className={cn(box, 'py-2.5', className)} {...p} />

export function Field({ label, hint, children, className }: { label: string; hint?: string; children: ReactNode; className?: string }) {
  return (
    <label className={cn('block', className)}>
      <span className="mb-1.5 block text-sm font-semibold">{label}</span>
      {children}
      {hint && <span className="mt-1 block text-xs text-muted-foreground">{hint}</span>}
    </label>
  )
}

export function Toggle({ label, hint, checked, onChange }: { label: string; hint?: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="flex cursor-pointer items-center justify-between gap-4 py-1">
      <span>
        <span className="block text-sm font-semibold">{label}</span>
        {hint && <span className="block text-xs text-muted-foreground">{hint}</span>}
      </span>
      <SwitchPrimitive.Root
        checked={checked}
        onCheckedChange={onChange}
        className="relative h-6 w-10 shrink-0 rounded-full bg-[#c4cad8] data-[state=checked]:bg-primary"
      >
        <SwitchPrimitive.Thumb className="block size-5 translate-x-0.5 rounded-full bg-white shadow-sm data-[state=checked]:translate-x-[18px]" />
      </SwitchPrimitive.Root>
    </label>
  )
}

/** Rupees typed as text, passed on as paise. null while empty or not a number. */
export function MoneyInput({ value, onChange, className, ...p }: Omit<ComponentProps<'input'>, 'value' | 'onChange'> & { value: number | null; onChange: (v: number | null) => void }) {
  const [text, setText] = useState(value === null ? '' : String(value / 100))
  // Follow changes from outside, but leave "12." alone while it is being typed.
  if ((text.trim() ? toPaise(text) : null) !== value && !(value === null && text)) setText(value === null ? '' : String(value / 100))
  return (
    <span className={cn('relative block', className)}>
      <span className="pointer-events-none absolute inset-y-0 left-3.5 grid place-items-center text-muted-foreground">₹</span>
      <Input
        inputMode="decimal"
        value={text}
        onChange={(e) => {
          setText(e.target.value)
          onChange(e.target.value.trim() ? toPaise(e.target.value) : null)
        }}
        aria-invalid={!!text && toPaise(text) === null}
        className="num pl-8 aria-invalid:border-danger"
        {...p}
      />
    </span>
  )
}

/** A row of choices where one is picked. */
export function Segmented<T extends string>({ value, options, onChange, className, label }: { value: T; options: { value: T; label: ReactNode }[]; onChange: (v: T) => void; className?: string; label: string }) {
  return (
    <div role="radiogroup" aria-label={label} className={cn('no-bar flex max-w-full shrink-0 gap-1 overflow-x-auto rounded-full bg-muted p-1', className)}>
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={o.value === value}
          onClick={() => onChange(o.value)}
          className="h-9 flex-1 rounded-full px-3.5 text-sm font-semibold whitespace-nowrap text-muted-foreground aria-checked:bg-background aria-checked:text-foreground aria-checked:shadow-sm"
        >
          {o.label}
        </button>
      ))}
    </div>
  )
}

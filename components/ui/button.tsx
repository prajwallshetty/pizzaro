import { cva, type VariantProps } from 'class-variance-authority'
import type { ComponentProps } from 'react'
import { cn } from '@/lib/utils'

export const buttonVariants = cva(
  'inline-flex shrink-0 items-center justify-center gap-2 rounded-full font-semibold whitespace-nowrap select-none disabled:opacity-40 [&_svg]:size-4 [&_svg]:shrink-0',
  {
    variants: {
      variant: {
        default: 'bg-primary text-white hover:bg-primary-hover active:bg-primary-hover',
        accent: 'bg-orange text-white hover:brightness-95 active:brightness-90',
        outline: 'border bg-background hover:bg-muted active:bg-border',
        ghost: 'hover:bg-muted active:bg-border',
        danger: 'bg-danger text-white hover:brightness-90',
        'danger-outline': 'border border-danger/25 bg-background text-danger hover:bg-danger-soft',
      },
      size: { default: 'h-11 px-5 text-sm', sm: 'h-9 px-3.5 text-sm', lg: 'h-14 px-7 text-lg', icon: 'size-11' },
    },
    defaultVariants: { variant: 'default', size: 'default' },
  },
)

export function Button({ className, variant, size, type = 'button', ...props }: ComponentProps<'button'> & VariantProps<typeof buttonVariants>) {
  return <button type={type} className={cn(buttonVariants({ variant, size }), className)} {...props} />
}

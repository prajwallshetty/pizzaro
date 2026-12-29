import { cva, type VariantProps } from 'class-variance-authority'
import type { ComponentProps } from 'react'
import { cn } from '@/lib/utils'

const buttonVariants = cva(
  'inline-flex shrink-0 items-center justify-center gap-2 rounded-lg font-medium whitespace-nowrap select-none disabled:opacity-45 [&_svg]:size-4 [&_svg]:shrink-0',
  {
    variants: {
      variant: {
        default: 'bg-primary text-white hover:bg-primary-hover active:bg-primary-hover',
        outline: 'border bg-background hover:bg-muted active:bg-border',
        ghost: 'hover:bg-muted active:bg-border',
        danger: 'bg-danger text-white hover:brightness-90',
        'danger-outline': 'border border-danger/30 bg-background text-danger hover:bg-danger-soft',
      },
      size: { default: 'h-10 px-4 text-sm', sm: 'h-8 px-3 text-sm', lg: 'h-14 px-6 text-lg', icon: 'size-10' },
    },
    defaultVariants: { variant: 'default', size: 'default' },
  },
)

export function Button({ className, variant, size, type = 'button', ...props }: ComponentProps<'button'> & VariantProps<typeof buttonVariants>) {
  return <button type={type} className={cn(buttonVariants({ variant, size }), className)} {...props} />
}

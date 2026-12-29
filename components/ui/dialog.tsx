'use client'
import { X } from 'lucide-react'
import { Dialog as D } from 'radix-ui'
import type { ComponentProps, ReactNode } from 'react'
import { cn } from '@/lib/utils'

type Props = {
  open: boolean
  onClose: () => void
  title: string
  children: ReactNode
  className?: string
} & Pick<ComponentProps<typeof D.Content>, 'onOpenAutoFocus' | 'onKeyDown' | 'onCloseAutoFocus'>

export function Dialog({ open, onClose, title, children, className, ...rest }: Props) {
  return (
    <D.Root open={open} onOpenChange={(o) => !o && onClose()}>
      <D.Portal>
        <D.Overlay className="fixed inset-0 z-40 bg-black/35" />
        <D.Content
          aria-describedby={undefined}
          className={cn(
            'fixed inset-x-0 bottom-0 z-50 flex max-h-[94dvh] flex-col rounded-t-2xl bg-background shadow-xl focus:outline-none sm:inset-x-auto sm:top-1/2 sm:bottom-auto sm:left-1/2 sm:w-[calc(100vw-2rem)] sm:max-w-lg sm:-translate-x-1/2 sm:-translate-y-1/2 sm:rounded-2xl',
            className,
          )}
          {...rest}
        >
          <div className="flex items-center justify-between border-b py-3 pr-3 pl-5">
            <D.Title className="text-lg font-semibold">{title}</D.Title>
            <D.Close className="grid size-10 place-items-center rounded-lg hover:bg-muted" aria-label="Close">
              <X className="size-5" />
            </D.Close>
          </div>
          {children}
        </D.Content>
      </D.Portal>
    </D.Root>
  )
}

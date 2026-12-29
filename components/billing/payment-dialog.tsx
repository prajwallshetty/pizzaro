'use client'
import { Banknote, CreditCard, Loader2, Smartphone, Wallet } from 'lucide-react'
import { useState } from 'react'
import { rupees, toPaise } from '@/lib/pricing'
import { PAYMENT_LABEL, PAYMENT_METHODS, type PaymentMethod } from '@/lib/types'
import { cn } from '@/lib/utils'
import { Button } from '../ui/button'
import { Dialog } from '../ui/dialog'
import { Input } from '../ui/form'

const ICONS = { cash: Banknote, upi: Smartphone, card: CreditCard, other: Wallet }

type Props = {
  total: number
  count: number
  saving: boolean
  onClose: () => void
  onConfirm: (m: PaymentMethod, note: string) => void
}

/** Records how the customer paid. The money itself is taken outside this program. */
export function PaymentDialog({ total, count, saving, onClose, onConfirm }: Props) {
  const [method, setMethod] = useState<PaymentMethod | null>(null)
  const [received, setReceived] = useState('')
  const [note, setNote] = useState('')
  const paid = toPaise(received)
  const notes = [...new Set([100, 200, 500, 2000].map((n) => Math.ceil(total / (n * 100)) * n))].filter((n) => n * 100 >= total && n > 0).slice(0, 4)
  const confirm = () => method && !saving && onConfirm(method, method === 'other' ? note.trim() : '')

  return (
    <Dialog
      open
      onClose={onClose}
      title="Take payment"
      onOpenAutoFocus={(e) => {
        e.preventDefault()
        ;(e.currentTarget as HTMLElement).focus()
      }}
      onKeyDown={(e) => {
        const el = e.target as HTMLElement
        if (el.tagName !== 'INPUT' && /^[1-4]$/.test(e.key)) (e.preventDefault(), setMethod(PAYMENT_METHODS[Number(e.key) - 1]))
        // Enter always means confirm here. Holding it down must not count.
        if (e.key === 'Enter' && !e.repeat && el.getAttribute('aria-label') !== 'Close' && method) (e.preventDefault(), confirm())
      }}
    >
      <div className="space-y-4 overflow-y-auto p-5">
        <div className="text-center">
          <p className="num text-5xl font-semibold tracking-tight">{rupees(total)}</p>
          <p className="mt-1 text-sm text-muted-foreground">{count} item{count > 1 && 's'}</p>
        </div>
        <div role="group" aria-label="Payment method" className="grid grid-cols-2 gap-2">
          {PAYMENT_METHODS.map((m, i) => {
            const Icon = ICONS[m]
            return (
              <button
                key={m} aria-pressed={method === m} onClick={() => setMethod(m)}
                className={cn('flex h-16 items-center gap-3 rounded-xl border px-4 text-lg font-semibold', method === m ? 'border-primary bg-primary-soft ring-1 ring-primary' : 'hover:bg-muted')}
              >
                <Icon className="size-5" />
                <span className="flex-1 text-left">{PAYMENT_LABEL[m]}</span>
                <kbd className="hidden font-sans text-sm font-medium text-muted-foreground sm:block">{i + 1}</kbd>
              </button>
            )
          })}
        </div>
        {method === 'cash' && (
          <div className="rounded-xl bg-muted p-3">
            <div className="flex flex-wrap gap-2">
              <Input className="num w-32 flex-1" inputMode="decimal" value={received} placeholder="Cash given" aria-label="Cash given (optional)" onChange={(e) => setReceived(e.target.value)} />
              {notes.map((n) => (
                <Button key={n} variant="outline" className="num px-3" onClick={() => setReceived(String(n))}>₹{n}</Button>
              ))}
            </div>
            {paid !== null && (
              <p className="num mt-2 text-lg font-semibold">
                {paid >= total ? `Return ${rupees(paid - total)}` : <span className="text-danger">{rupees(total - paid)} short</span>}
              </p>
            )}
          </div>
        )}
        {method === 'other' && (
          <Input value={note} maxLength={60} autoFocus placeholder="How was it paid? (optional)" aria-label="Payment details" onChange={(e) => setNote(e.target.value)} />
        )}
      </div>
      <div className="border-t p-4">
        <Button size="lg" className="h-16 w-full" disabled={!method || saving} onClick={confirm}>
          {saving && <Loader2 className="animate-spin" />}
          {method ? 'Payment received, print KOT' : 'Choose how they paid'}
        </Button>
      </div>
    </Dialog>
  )
}

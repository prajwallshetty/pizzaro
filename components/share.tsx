'use client'
import { FileDown, MessageCircle, Search, UserPlus, X } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { call } from '@/lib/client'
import { can } from '@/lib/perms'
import type { OrderDTO } from '@/lib/types'
import { waNumber } from '@/lib/whatsapp'
import { useAction, useDebounced, useSubmit } from './hooks'
import { Button, buttonVariants } from './ui/button'
import { Input } from './ui/form'
import { useUser, useWhatsapp } from './user'

/** Say whose bill it was, if anyone asks. Never needed, and the bill stays as it is. */
export function BillCustomer({ order, onChange }: { order: OrderDTO; onChange: (o: OrderDTO) => void }) {
  const user = useUser()
  const [q, setQ] = useState('')
  const [name, setName] = useState('')
  const [editing, setEditing] = useState(!order.customer)
  const text = useDebounced(q.trim())
  const { data } = useAction('customers.search', { q: text }, 0, text.length > 1)
  const { busy, submit } = useSubmit()
  if (!can(user, 'customers')) return null
  const link = (customerId: number) => submit(async () => {
    onChange(await call('orders.customer', { orderId: order.id, customerId }))
    setEditing(false)
    setQ('')
  }, 'Added to the customer\'s history')
  const mobile = q.replace(/[\s()-]/g, '')
  const isNew = text.length > 1 && data?.length === 0 && /^\+?\d{10,14}$/.test(mobile)
  if (!editing && order.customer)
    return (
      <p className="flex items-center justify-between gap-3 rounded-2xl bg-lavender-soft px-4 py-2.5 text-sm">
        <span className="min-w-0"><b className="block truncate">{order.customer.name}</b><span className="num">{order.customer.mobile}</span></span>
        <button className="shrink-0 font-bold underline" onClick={() => setEditing(true)}>Change</button>
      </p>
    )
  return (
    <div>
      <div className="relative">
        <Search className="absolute top-3.5 left-3.5 size-4 text-muted-foreground" />
        <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Mobile or name (optional)" aria-label="Find or add a customer" className="px-10" />
        {(q || order.customer) && <button aria-label="Stop searching" className="absolute top-1.5 right-1.5 grid size-8 place-items-center rounded-full hover:bg-muted" onClick={() => (setQ(''), setEditing(!order.customer))}><X className="size-4" /></button>}
      </div>
      {text.length > 1 && q && (
        <ul className="mt-2 max-h-56 overflow-y-auto rounded-2xl border p-1 text-sm">
          {data?.map((c) => <li key={c.id}><button disabled={busy} className="flex w-full items-center justify-between gap-3 rounded-xl px-3 py-2.5 text-left hover:bg-muted" onClick={() => link(c.id)}><b className="truncate">{c.name}</b><span className="num text-muted-foreground">{c.mobile}</span></button></li>)}
          {data?.length === 0 && !isNew && <li className="p-3 text-muted-foreground">Nobody found. Type the full mobile number to add someone new.</li>}
          {isNew && (
            <li><form className="space-y-2 p-2" onSubmit={(e) => {
              e.preventDefault()
              void submit(async () => {
                const c = await call('customers.save', { id: null, name, mobile, address: '', gstin: '', note: '', birthday: null, discountBps: 0 })
                onChange(await call('orders.customer', { orderId: order.id, customerId: c.id }))
                setEditing(false)
                setQ('')
              }, 'Customer saved')
            }}>
              <p className="text-muted-foreground">New number. Who is it?</p>
              <div className="flex gap-2"><Input autoFocus required maxLength={60} value={name} onChange={(e) => setName(e.target.value)} placeholder="Name" aria-label="Name of the new customer" /><Button type="submit" disabled={busy}><UserPlus /> Save</Button></div>
            </form></li>
          )}
        </ul>
      )}
    </div>
  )
}

/** Opens WhatsApp with the message typed in. Whether it is sent is up to the person, and nobody here can tell. */
export function ShareBill({ order, onShared }: { order: OrderDTO; onShared?: () => void }) {
  const wa = useWhatsapp()
  const known = order.customer?.mobile ?? order.mobile
  const [typed, setTyped] = useState('')
  const [url, setUrl] = useState<string | null>(null)
  const { busy, submit } = useSubmit()
  const mobile = known || typed
  const valid = waNumber(mobile, wa.countryCode)
  const share = () => {
    // Opened during the tap, because browsers block windows that open later by themselves.
    const w = window.open('', '_blank')
    void submit(async () => {
      try {
        const r = await call('orders.share', { orderId: order.id, mobile, name: '' })
        setUrl(r.url)
        if (w) (w.opener = null, w.location.replace(r.url))
        else toast.info('The browser blocked the new window. Use the link below.')
        onShared?.()
      } catch (e) {
        w?.close()
        throw e
      }
    })
  }
  const pdf = <a href={`/api/pdf/invoice/${order.id}?save=1`} className={buttonVariants({ variant: 'outline', className: 'w-full' })}><FileDown /> Download PDF</a>
  if (!wa.enabled || order.status !== 'confirmed') return pdf
  return (
    <div className="space-y-2">
      <form className="space-y-2" onSubmit={(e) => (e.preventDefault(), valid && share())}>
        {!known && <Input inputMode="tel" value={typed} maxLength={20} onChange={(e) => setTyped(e.target.value)} placeholder="WhatsApp number, just for this bill" aria-label="WhatsApp number" />}
        <Button type="submit" className="w-full bg-green hover:bg-green hover:brightness-95" disabled={busy || !valid}><MessageCircle /> Share bill on WhatsApp</Button>
      </form>
      {known && !valid && <p className="text-sm text-danger">{known} is not a mobile number WhatsApp can open.</p>}
      {url && (
        <p role="status" className="rounded-2xl bg-green-soft px-4 py-3 text-sm">
          <b>Press send in WhatsApp.</b> The message is typed in, but only you can send it. <a href={url} target="_blank" rel="noreferrer" className="font-bold underline">Open it again</a>
          {!wa.link && ' WhatsApp cannot attach the bill by itself: download the PDF and add it to the chat.'}
        </p>
      )}
      {pdf}
    </div>
  )
}

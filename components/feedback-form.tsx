'use client'
import { Check, Star } from 'lucide-react'
import { useState } from 'react'
import { STARS } from '@/lib/feedback'
import { cn } from '@/lib/utils'
import { Button } from './ui/button'
import { Field, Input, Textarea } from './ui/form'

export function FeedbackForm({ token, shop }: { token: string; shop: string }) {
  const [overall, setOverall] = useState(0)
  const [food, setFood] = useState(0)
  const [service, setService] = useState(0)
  const [comment, setComment] = useState('')
  const [name, setName] = useState('')
  const [mobile, setMobile] = useState('')
  const [state, setState] = useState<'open' | 'sending' | 'done'>('open')
  const [error, setError] = useState('')
  if (state === 'done')
    return (
      <div role="status" className="pt-6 text-center">
        <span className="mx-auto grid size-16 place-items-center rounded-full bg-green text-white"><Check className="size-8" strokeWidth={3} /></span>
        <h1 className="mt-4 text-2xl font-extrabold">Thank you!</h1>
        <p className="mt-2 text-muted-foreground">Your rating went straight to the team at {shop}.</p>
      </div>
    )
  return (
    <form className="space-y-5 pt-5" onSubmit={async (e) => {
      e.preventDefault()
      setState('sending')
      setError('')
      try {
        const r = await fetch(`/api/feedback/${token}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ overall, food: food || null, service: service || null, comment, name, mobile }) })
        if (r.ok) return setState('done')
        setError((await r.json()).error?.message ?? 'That did not work. Please try again.')
      } catch {
        setError('No connection. Please try again.')
      }
      setState('open')
    }}>
      <div className="text-center"><h1 className="text-2xl font-extrabold">How was your visit?</h1><p className="mt-1 text-muted-foreground">Tell {shop} in a few taps</p></div>
      <Stars label="Overall" value={overall} onChange={setOverall} large />
      <div className="space-y-1 border-y py-3"><Stars label="Food" value={food} onChange={setFood} /><Stars label="Service" value={service} onChange={setService} /></div>
      <Field label="Anything to add? (optional)"><Textarea rows={3} maxLength={500} value={comment} onChange={(e) => setComment(e.target.value)} /></Field>
      <details className="rounded-2xl bg-muted px-4 py-3">
        <summary className="cursor-pointer text-sm font-semibold">Want us to call you back? (optional)</summary>
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          <Field label="Name"><Input autoComplete="name" maxLength={60} value={name} onChange={(e) => setName(e.target.value)} /></Field>
          <Field label="Mobile number"><Input type="tel" autoComplete="tel" maxLength={16} value={mobile} onChange={(e) => setMobile(e.target.value)} /></Field>
        </div>
      </details>
      {error && <p role="alert" className="text-sm font-semibold text-danger">{error}</p>}
      <Button type="submit" size="lg" variant="accent" className="w-full" disabled={!overall || state === 'sending'}>{state === 'sending' ? 'Sending…' : 'Send'}</Button>
    </form>
  )
}

function Stars({ label, value, onChange, large }: { label: string; value: number; onChange: (n: number) => void; large?: boolean }) {
  return (
    <fieldset className={cn('flex items-center', large ? 'flex-col' : 'justify-between')}>
      <legend className={large ? 'sr-only' : 'float-left font-semibold'}>{label}</legend>
      <span className="flex">
        {[1, 2, 3, 4, 5].map((n) => (
          <label key={n} className={cn('grid cursor-pointer place-items-center rounded-full has-focus-visible:ring-2 has-focus-visible:ring-primary', large ? 'size-14' : 'size-11')}>
            <input type="radio" name={label} className="sr-only" checked={value === n} onChange={() => onChange(n)} aria-label={`${n} of 5, ${STARS[n]}`} />
            <Star className={cn(large ? 'size-10' : 'size-7', n <= value ? 'fill-orange text-orange' : 'text-muted-foreground/50')} />
          </label>
        ))}
      </span>
      {large && <span aria-hidden className="h-6 font-bold">{STARS[value]}</span>}
    </fieldset>
  )
}

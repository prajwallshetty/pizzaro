'use client'
import { Delete } from 'lucide-react'
import { useEffect, useState } from 'react'
import { call } from '@/lib/client'
import { ROLE_LABEL, type Role } from '@/lib/types'
import { cn } from '@/lib/utils'
import { useSubmit } from './hooks'
import { InstallButton } from './install'
import { Button } from './ui/button'
import { Field, Input } from './ui/form'

type Person = { id: number; name: string; role: Role }

export function LoginForm({ people, logo }: { people: Person[] | null; logo: string }) {
  const [person, setPerson] = useState<Person | null>(people?.length === 1 ? people[0] : null)
  const [pin, setPin] = useState('')
  const [name, setName] = useState('')
  const [key, setKey] = useState('')
  const { busy, submit } = useSubmit()

  const enter = async () => {
    const r = await submit(() => (people ? call('auth.login', { userId: person!.id, pin, key: '' }) : call('auth.cloudLogin', { name, pin, key })))
    if (r) location.assign(r.home)
    else setPin('')
  }
  useEffect(() => {
    if (!people || !person) return
    const onKey = (e: KeyboardEvent) => {
      if (/^\d$/.test(e.key)) setPin((p) => (p + e.key).slice(0, 8))
      else if (e.key === 'Backspace') setPin((p) => p.slice(0, -1))
      // A tapped button keeps the focus, and Enter would press it again instead of signing in.
      else if (e.key === 'Enter' && pin.length >= 4) (e.preventDefault(), !busy && void enter())
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  return (
    <main className="grid min-h-dvh place-items-center p-4">
      <div className="w-full max-w-md rounded-[2rem] bg-background p-6 sm:p-8">
        <img src={logo || '/brand/logo.png'} alt={logo ? '' : 'PIZZARO POS'} className="mx-auto mb-6 max-h-36 w-60 object-contain" />
        {!people ? (
          <form className="space-y-4" onSubmit={(e) => (e.preventDefault(), void enter())}>
            <Field label="Access key" hint="Set on the cloud server"><Input type="password" value={key} onChange={(e) => setKey(e.target.value)} /></Field>
            <Field label="Name"><Input value={name} onChange={(e) => setName(e.target.value)} /></Field>
            <Field label="PIN"><Input type="password" inputMode="numeric" value={pin} onChange={(e) => setPin(e.target.value)} /></Field>
            <Button type="submit" className="w-full" disabled={busy || !pin || !name || !key}>Sign in</Button>
          </form>
        ) : (
          <>
            <h1 className="mb-3 text-center text-xl font-bold">{person ? `Hello ${person.name}, enter your PIN` : 'Who is working?'}</h1>
            {person && people.length > 1 && <button className="mx-auto mb-5 block h-9 rounded-full px-4 text-sm font-semibold text-muted-foreground underline hover:bg-muted" onClick={() => (setPerson(null), setPin(''))}>Someone else</button>}
            {!person && <div className="grid max-h-[60dvh] grid-cols-2 gap-2 overflow-y-auto p-0.5">
              {people.map((p) => (
                <button key={p.id} onClick={() => (setPerson(p), setPin(''))} className="rounded-2xl border px-4 py-3 text-left hover:bg-muted">
                  <span className="block truncate font-bold">{p.name}</span>
                  <span className="block text-xs opacity-75">{ROLE_LABEL[p.role]}</span>
                </button>
              ))}
            </div>}
            {person && (
              <>
                <div className="mb-4 flex h-6 items-center justify-center gap-2.5" role="status" aria-label={`${pin.length} digits entered`}>
                  {Array.from({ length: Math.max(4, pin.length) }, (_, i) => <span key={i} className={cn('size-3.5 rounded-full', i < pin.length ? 'bg-primary' : 'bg-border')} />)}
                </div>
                <div className="grid grid-cols-3 gap-2">
                  {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((d) => <Key key={d} onClick={() => setPin((p) => (p + d).slice(0, 8))}>{d}</Key>)}
                  <Key onClick={() => setPin((p) => p.slice(0, -1))} label="Delete last digit"><Delete /></Key>
                  <Key onClick={() => setPin((p) => (p + '0').slice(0, 8))}>0</Key>
                  <Button className="h-16 text-lg" disabled={busy || pin.length < 4} onClick={enter}>Enter</Button>
                </div>
              </>
            )}
          </>
        )}
        <InstallButton className="mx-auto mt-5 px-5" />
      </div>
    </main>
  )
}
const Key = ({ children, onClick, label }: { children: React.ReactNode; onClick: () => void; label?: string }) => (
  <button type="button" aria-label={label} onClick={onClick} className="num grid h-16 place-items-center rounded-full bg-muted text-2xl font-bold active:bg-border">{children}</button>
)

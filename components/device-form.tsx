'use client'
import { useState } from 'react'
import { call } from '@/lib/client'
import { useSubmit } from './hooks'
import { Button } from './ui/button'
import { Field, Input } from './ui/form'

/** Shown once on each new phone or computer when the program runs online. */
export function DeviceForm() {
  const [key, setKey] = useState('')
  const { busy, submit } = useSubmit()
  return (
    <main className="grid min-h-dvh place-items-center p-4">
      <form className="w-full max-w-md space-y-4 rounded-[2rem] bg-background p-6 sm:p-8" onSubmit={async (e) => {
        e.preventDefault()
        if (await submit(() => call('auth.device', { key }))) location.reload()
      }}>
        <img src="/brand/logo.png" alt="PIZZARO POS" className="mx-auto w-56" />
        <h1 className="text-center text-xl font-bold">Add this device</h1>
        <Field label="Access key" hint="Asked once on each phone or computer. The owner has it."><Input type="password" autoComplete="off" value={key} onChange={(e) => setKey(e.target.value)} /></Field>
        <Button type="submit" size="lg" className="w-full" disabled={busy || !key}>Continue</Button>
      </form>
    </main>
  )
}

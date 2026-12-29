'use client'
import { useState } from 'react'
import { call } from '@/lib/client'
import { useSubmit } from './hooks'
import { Button } from './ui/button'
import { Field, Input } from './ui/form'

export function SetupForm() {
  const [x, setX] = useState({ shopName: '', address: '', phone: '', gstin: '', name: '', pin: '' })
  const { busy, submit } = useSubmit()
  const input = (k: 'shopName' | 'address' | 'phone' | 'gstin' | 'name' | 'pin') => ({ value: x[k], onChange: (e: React.ChangeEvent<HTMLInputElement>) => setX({ ...x, [k]: e.target.value }) })
  return (
    <main className="grid min-h-dvh place-items-center p-4">
      <form
        className="w-full max-w-xl space-y-4 rounded-[2rem] bg-background p-6 sm:p-8"
        onSubmit={async (e) => {
          e.preventDefault()
          if (await submit(() => call('setup.run', x))) location.assign('/menu')
        }}
      >
        <img src="/brand/logo.png" alt="PIZZARO POS" className="mx-auto w-56" />
        <h1 className="text-center text-2xl font-bold">Set up your restaurant</h1>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Restaurant name" hint="Printed on every bill"><Input required {...input('shopName')} /></Field>
          <Field label="Phone"><Input inputMode="tel" {...input('phone')} /></Field>
          <Field label="Address" className="sm:col-span-2"><Input {...input('address')} /></Field>
          <Field label="GSTIN" hint="Leave empty if you are not registered. GST stays off without it." className="sm:col-span-2"><Input {...input('gstin')} /></Field>
          <Field label="Your name" hint="You will be the super admin"><Input required {...input('name')} /></Field>
          <Field label="Your PIN" hint="4 to 8 digits"><Input required type="password" inputMode="numeric" pattern="\d{4,8}" autoComplete="new-password" {...input('pin')} /></Field>
        </div>
        <Button type="submit" size="lg" className="w-full" disabled={busy}>Start using PIZZARO POS</Button>
      </form>
    </main>
  )
}

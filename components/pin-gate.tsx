'use client'
import { useRouter } from 'next/navigation'
import { useState } from 'react'
import { api } from '@/lib/client'
import { Button } from './ui/button'
import { Input } from './ui/form'

export function PinForm({ onDone, label }: { onDone: () => void; label: string }) {
  const [pin, setPin] = useState('')
  const [error, setError] = useState('')
  return (
    <form
      className="w-full max-w-xs"
      onSubmit={async (e) => {
        e.preventDefault()
        try {
          await api('POST', '/api/auth', { pin })
          onDone()
        } catch (err) {
          setError((err as Error).message)
          setPin('')
        }
      }}
    >
      <label className="mb-2 block font-medium" htmlFor="pin">{label}</label>
      <Input
        id="pin" type="password" inputMode="numeric" maxLength={8} autoFocus value={pin}
        onChange={(e) => setPin(e.target.value)} className="h-14 text-center text-2xl tracking-[0.4em] sm:text-2xl"
      />
      <p role="alert" className="h-6 pt-1 text-sm text-danger">{error}</p>
      <Button type="submit" className="w-full" disabled={pin.length < 4}>Unlock</Button>
    </form>
  )
}

export function PinGate() {
  const router = useRouter()
  return (
    <div className="grid h-full place-items-center p-6">
      <PinForm label="Enter the admin PIN to open this page" onDone={() => router.refresh()} />
    </div>
  )
}

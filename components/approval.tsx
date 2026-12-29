'use client'
import { useState } from 'react'
import { can, type Perm } from '@/lib/perms'
import { Field, Input } from './ui/form'
import { useUser } from './user'

/** A box for a manager's PIN, shown only to people who need one. */
export function useApproval(perm: Perm) {
  const user = useUser()
  const [pin, setPin] = useState('')
  const needed = !can(user.role, perm)
  return {
    needed, pin: needed ? pin : undefined, ready: !needed || pin.length >= 4, clear: () => setPin(''),
    field: needed ? (
      <Field label="Manager PIN" hint="A manager types their PIN to allow this.">
        <Input type="password" inputMode="numeric" autoComplete="one-time-code" value={pin} onChange={(e) => setPin(e.target.value)} />
      </Field>
    ) : null,
  }
}

'use client'
import { createContext, useContext, type ReactNode } from 'react'
import type { Perm } from '@/lib/perms'
import { payLabel, type PayMethod, type Role } from '@/lib/types'

type User = { id: number; name: string; role: Role; perms: Perm[] }
const Ctx = createContext<{ user: User; methods: PayMethod[] } | null>(null)
export const UserProvider = ({ user, methods, children }: { user: User; methods: PayMethod[]; children: ReactNode }) => <Ctx value={{ user, methods }}>{children}</Ctx>
export const useUser = () => useContext(Ctx)!.user

/** The payment methods from Settings: the ones in use, and a name for any that ever was. */
export function useMethods() {
  const { methods } = useContext(Ctx)!
  return { methods: methods.filter((m) => m.active), label: (id: string) => payLabel(methods, id) }
}

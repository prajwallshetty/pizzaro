'use client'
import { createContext, useContext, type ReactNode } from 'react'
import type { Perm } from '@/lib/perms'
import { payLabel, type PayMethod, type Role } from '@/lib/types'

type User = { id: number; name: string; role: Role; perms: Perm[] }
/** link: messages carry a web address of the bill. */
type Whatsapp = { enabled: boolean; countryCode: string; link: boolean }
type Shared = { user: User; methods: PayMethod[]; whatsapp: Whatsapp }
const Ctx = createContext<Shared | null>(null)
export const UserProvider = ({ children, ...value }: Shared & { children: ReactNode }) => <Ctx value={value}>{children}</Ctx>
export const useUser = () => useContext(Ctx)!.user
export const useWhatsapp = () => useContext(Ctx)!.whatsapp

/** The payment methods from Settings: the ones money can move by, whether customers may pay later, and a name for any that ever was. */
export function useMethods() {
  const { methods } = useContext(Ctx)!
  const active = methods.filter((m) => m.active)
  return { methods: active.filter((m) => m.id !== 'credit'), later: active.find((m) => m.id === 'credit'), label: (id: string) => payLabel(methods, id) }
}

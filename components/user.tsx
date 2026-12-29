'use client'
import { createContext, useContext, type ReactNode } from 'react'
import type { Role } from '@/lib/types'

type User = { id: number; name: string; role: Role }
const Ctx = createContext<User | null>(null)
export const UserProvider = ({ user, children }: { user: User; children: ReactNode }) => <Ctx value={user}>{children}</Ctx>
export const useUser = () => useContext(Ctx)!

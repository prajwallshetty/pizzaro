import type { z } from 'zod'
import { admin } from './admin'
import { office } from './office'
import { sales } from './sales'

/** Everything the screens can ask the server to do. Types flow to the browser through lib/client.ts. */
export const actions = { ...sales, ...office, ...admin }
export type Actions = typeof actions
export type ActionName = keyof Actions
export type InputOf<K extends ActionName> = z.input<Actions[K]['schema']>
export type OutputOf<K extends ActionName> = Awaited<ReturnType<Actions[K]['run']>>

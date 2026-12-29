import type { z } from 'zod'
import { admin } from './admin'
import { books } from './books'
import { office } from './office'
import { people } from './people'
import { quotes } from './quotes'
import { sales } from './sales'

/** Everything the screens can ask the server to do. Types flow to the browser through lib/client.ts. */
export const actions = { ...sales, ...office, ...admin, ...books, ...people, ...quotes }
export type Actions = typeof actions
export type ActionName = keyof Actions
export type InputOf<K extends ActionName> = z.input<Actions[K]['schema']>
export type OutputOf<K extends ActionName> = Awaited<ReturnType<Actions[K]['run']>>

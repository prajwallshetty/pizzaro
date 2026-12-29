import type { z } from 'zod'
import type { Perm } from '../../perms'
import type { SessionUser } from '../auth'
import type { DB } from '../db'

export type Ctx<I> = { db: DB; input: I; user: SessionUser; now: number }
/** In is what the browser sends; I is that after checking and filling in defaults. */
export type Action<I = any, O = any, In = any> = { perm: Perm | 'public'; write: boolean; schema: z.ZodType<I, In>; run: (c: Ctx<I>) => Promise<O> }

/** Something the screens can ask for. */
export const query = <I, O, In>(perm: Action['perm'], schema: z.ZodType<I, In>, run: Action<I, O>['run']): Action<I, O, In> => ({ perm, write: false, schema, run })
/** Something that changes data. Refused on the read-only cloud copy. */
export const command = <I, O, In>(perm: Action['perm'], schema: z.ZodType<I, In>, run: Action<I, O>['run']): Action<I, O, In> => ({ perm, write: true, schema, run })

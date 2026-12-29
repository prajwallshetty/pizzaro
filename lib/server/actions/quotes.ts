import { z } from 'zod'
import { AppError } from '../../errors'
import { QUOTE_CATEGORIES, quoteText } from '../../quotes'
import { settingsSchema } from '../../settings'
import { audit, getSettings, inTx, isUniqueError, saveSettings } from '../db'
import { command, query } from './define'

const id = z.number().int().positive()
const quoteCategory = z.enum(QUOTE_CATEGORIES, 'Choose one of the categories')

export const quotes = {
  'quotes.list': query('quotes', z.object({}), async ({ db }) => ({ quotes: await db.quote.findMany({ orderBy: { id: 'asc' } }), settings: (await getSettings(db)).quotes })),
  /** For the cashier to choose one by hand. */
  'quotes.choices': query('pos', z.object({}), async ({ db }) => {
    const s = (await getSettings(db)).quotes
    return { enabled: s.enabled, quotes: s.enabled ? await db.quote.findMany({ where: { active: true }, select: { id: true, text: true, category: true }, orderBy: { id: 'asc' } }) : [] }
  }),
  'quotes.save': command('quotes', z.object({ id: id.nullable(), text: quoteText, category: quoteCategory, active: z.boolean() }), async ({ db, input: { id: qid, ...data }, user }) => {
    try {
      // Bills keep their own copy, so changing a quote never changes an old bill.
      if (qid) await db.quote.update({ where: { id: qid }, data })
      else await db.quote.create({ data })
    } catch (e) {
      if (isUniqueError(e)) throw new AppError(409, 'TAKEN', 'This quote is already in the list.')
      throw e
    }
    await audit(db, user, 'quote.save', `Quote ${qid ? 'changed' : 'added'}: ${data.text}`)
  }),
  'quotes.toggle': command('quotes', z.object({ ids: z.array(id).min(1).max(2000), active: z.boolean() }), async ({ db, input }) => void (await db.quote.updateMany({ where: { id: { in: input.ids } }, data: { active: input.active } }))),
  'quotes.delete': command('quotes', z.object({ ids: z.array(id).min(1).max(2000) }), async ({ db, input, user }) => {
    const { count } = await db.quote.deleteMany({ where: { id: { in: input.ids } } })
    await audit(db, user, 'quote.delete', `${count} ${count === 1 ? 'quote' : 'quotes'} deleted`)
  }),
  'quotes.settings': command('quotes', settingsSchema.shape.quotes, async ({ db, input, user }) =>
    inTx(db, async (tx) => {
      if (input.defaultId && !(await tx.quote.count({ where: { id: input.defaultId, active: true } }))) throw new AppError(404, 'NOT_FOUND', 'That quote is switched off or deleted.')
      await saveSettings(tx, { quotes: input })
      await audit(tx, user, 'quote.settings', `Quotes on bills ${input.enabled ? 'on' : 'off'}`)
    }),
  ),
}

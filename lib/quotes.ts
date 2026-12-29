import { z } from 'zod'

export const QUOTE_CATEGORIES = [
  'Funny food', 'Gen-Z slang and rizz', 'Romantic and flirty', 'Pizza and food humour', 'Savage and sarcastic',
  'Motivational', 'Friendship', 'Short aesthetic', 'Customer appreciation', 'Thank-you messages',
] as const
export type QuoteCategory = (typeof QUOTE_CATEGORIES)[number]
export const QUOTE_MAX = 120
export const quoteText = z.string().trim().min(3, 'Write the quote').max(QUOTE_MAX, `A quote has at most ${QUOTE_MAX} letters`).regex(/^[^\n\r]*$/, 'A quote is one line')

/** Another quote than the last ones, as long as there is a choice. `roll` is between 0 and 1. */
export function pickQuote<T extends { text: string }>(quotes: T[], recent: string[], roll: number): T | null {
  if (!quotes.length) return null
  // Fewer quotes than recent bills: only the very last ones can be avoided.
  const avoid = new Set(recent.slice(0, Math.max(0, quotes.length - 1)))
  const fresh = quotes.filter((q) => !avoid.has(q.text))
  return fresh[Math.min(fresh.length - 1, Math.floor(roll * fresh.length))]
}

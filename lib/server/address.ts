import type { Settings } from '../settings'

/** Where customers can reach this program: the address from Settings, or the one Vercel gave the project. Empty when neither is known. */
export const publicAddress = (s: Settings) => s.whatsapp.publicUrl || (process.env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}` : '')

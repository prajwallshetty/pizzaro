import { signingKey } from '@/lib/server/qz'
import { route } from '@/lib/server/route'

/** The public half, which QZ Tray is told to trust. It is not a secret, and signs nothing. */
export const GET = route(async ({ db }) => new Response((await signingKey(db)).certificate, { headers: { 'Content-Type': 'application/x-pem-file', 'Cache-Control': 'no-store' } }), true)

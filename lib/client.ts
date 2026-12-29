import type { ActionName, InputOf, OutputOf } from './server/actions'

export class ApiError extends Error {
  constructor(
    public code: string,
    message: string,
    public data?: unknown,
  ) {
    super(message)
  }
}

export async function send<T>(url: string, body: BodyInit, timeout = 15000): Promise<T> {
  let res: Response
  try {
    res = await fetch(url, { method: 'POST', body, signal: AbortSignal.timeout(timeout) })
  } catch {
    throw new ApiError('OFFLINE', 'The billing server is not answering. Check that it is running on the shop computer.')
  }
  const json = await res.json().catch(() => null)
  if (res.status === 401 && json?.error?.code === 'SIGNED_OUT') location.assign('/login')
  if (!res.ok || json === null) throw new ApiError(json?.error?.code ?? 'SERVER', json?.error?.message ?? 'Unexpected answer from the server.', json?.error?.data)
  return json as T
}

/** Call a server action. Its input and result are typed from the action itself. */
export const call = <K extends ActionName>(name: K, input: InputOf<K>): Promise<OutputOf<K>> => send(`/api/do/${name}`, JSON.stringify(input))

/** crypto.randomUUID is missing on plain http from another device, so not used here. */
export const newRef = () =>
  Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('')

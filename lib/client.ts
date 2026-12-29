export class ApiError extends Error {
  constructor(
    public code: string,
    message: string,
    public data?: unknown,
  ) {
    super(message)
  }
}

export async function api<T = unknown>(method: string, url: string, body?: unknown): Promise<T> {
  let res: Response
  try {
    res = await fetch(url, {
      method,
      headers: body === undefined || body instanceof Blob ? undefined : { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : body instanceof Blob ? body : JSON.stringify(body),
      signal: AbortSignal.timeout(15000),
    })
  } catch {
    throw new ApiError('OFFLINE', 'The billing server is not answering. Check that it is running on the shop computer.')
  }
  const json = await res.json().catch(() => null)
  if (!res.ok || json === null)
    throw new ApiError(json?.error?.code ?? 'SERVER', json?.error?.message ?? 'Unexpected answer from the server.', json?.error?.data)
  return json as T
}

/** crypto.randomUUID is missing on plain http from another device, so not used here. */
export const newRef = () =>
  Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('')

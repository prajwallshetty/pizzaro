'use client'
import { useRouter } from 'next/navigation'
import { useCallback, useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { ApiError, call } from '@/lib/client'
import { printSoon } from './qz'
import { useConnected, useLive } from './live'
import type { ActionName, InputOf, OutputOf } from '@/lib/server/actions'

// What each screen last showed, so that going back to it is instant. Signing in or out reloads the page, which empties it.
const seen = new Map<string, unknown>()
// Always asked afresh: screens act on these straight away, or get them from the server with the page.
const FRESH: ActionName[] = ['register.state', 'dashboard.get']

/** Load something and keep it fresh. Old data stays on screen while new data loads. */
export function useAction<K extends ActionName>(name: K, input: InputOf<K>, every = 0, enabled = true) {
  const key = JSON.stringify(input)
  const id = `${name} ${key}`
  const [data, setData] = useState<OutputOf<K> | null>(() => (seen.get(id) as OutputOf<K>) ?? null)
  const [error, setError] = useState<string | null>(null)
  const latest = useRef(0)
  const inFlight = useRef(false)
  const reload = useCallback(async () => {
    const mine = ++latest.current
    inFlight.current = true
    try {
      const d = await call(name, JSON.parse(key))
      if (!FRESH.includes(name)) seen.set(id, d)
      if (mine === latest.current) (setData(d), setError(null))
    } catch (e) {
      if (mine === latest.current) setError((e as Error).message)
    } finally {
      if (mine === latest.current) inFlight.current = false
    }
  }, [name, key, id])
  useEffect(() => void (enabled && reload()), [reload, enabled])
  const live = useConnected()
  useLive(name, every > 0, () => void reload())
  useEffect(() => {
    if (!every) return
    // Changes are announced while connected; asking now and then only catches things that depend on time.
    const t = setInterval(() => document.visibilityState === 'visible' && !inFlight.current && void reload(), live ? Math.max(every * 4, 10_000) : every)
    return () => clearInterval(t)
  }, [reload, every, live])
  return { data, error, reload, setData }
}

/** Run a change once at a time, show what went wrong, and say when it worked. */
export function useSubmit() {
  const [busy, setBusy] = useState(false)
  const running = useRef(false)
  const router = useRouter()
  const submit = async <T>(work: () => Promise<T>, done?: string): Promise<T | undefined> => {
    if (running.current) return
    running.current = true
    setBusy(true)
    try {
      const r = await work()
      printSoon()
      router.refresh() // pages kept for going back to may now be out of date
      // One short line at a time: a new one takes the place of the last.
      if (done) toast.success(done, { id: 'done', duration: 1800 })
      return r
    } catch (e) {
      toast.error((e as Error).message, { id: 'error' })
    } finally {
      running.current = false
      setBusy(false)
    }
  }
  return { busy, submit }
}

export const errorCode = (e: unknown) => (e instanceof ApiError ? e.code : '')

export function useDebounced<T>(value: T, ms = 250): T {
  const [v, setV] = useState(value)
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms)
    return () => clearTimeout(t)
  }, [value, ms])
  return v
}

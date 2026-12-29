'use client'
import { useCallback, useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { ApiError, call } from '@/lib/client'
import { useConnected, useLive } from './live'
import type { ActionName, InputOf, OutputOf } from '@/lib/server/actions'

/** Load something and keep it fresh. Old data stays on screen while new data loads. */
export function useAction<K extends ActionName>(name: K, input: InputOf<K>, every = 0, enabled = true) {
  const [data, setData] = useState<OutputOf<K> | null>(null)
  const [error, setError] = useState<string | null>(null)
  const key = JSON.stringify(input)
  const latest = useRef(0)
  const reload = useCallback(async () => {
    const mine = ++latest.current
    try {
      const d = await call(name, JSON.parse(key))
      if (mine === latest.current) (setData(d), setError(null))
    } catch (e) {
      if (mine === latest.current) setError((e as Error).message)
    }
  }, [name, key])
  useEffect(() => void (enabled && reload()), [reload, enabled])
  const live = useConnected()
  useLive(name, every > 0, () => void reload())
  useEffect(() => {
    if (!every) return
    // Changes are announced while connected; asking now and then only catches things that depend on time.
    const t = setInterval(() => document.visibilityState === 'visible' && void reload(), live ? Math.max(every * 4, 10_000) : every)
    return () => clearInterval(t)
  }, [reload, every, live])
  return { data, error, reload, setData }
}

/** Run a change once at a time, show what went wrong, and say when it worked. */
export function useSubmit() {
  const [busy, setBusy] = useState(false)
  const running = useRef(false)
  const submit = async <T>(work: () => Promise<T>, done?: string): Promise<T | undefined> => {
    if (running.current) return
    running.current = true
    setBusy(true)
    try {
      const r = await work()
      if (done) toast.success(done)
      return r
    } catch (e) {
      toast.error((e as Error).message)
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

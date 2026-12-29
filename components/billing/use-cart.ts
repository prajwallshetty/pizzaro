'use client'
import { useEffect, useState } from 'react'
import { sameItem } from '@/lib/cart'
import { newRef } from '@/lib/client'
import type { CartLine } from '@/lib/types'

export type Cart = {
  /** Identifies this bill to the server, so sending it twice cannot bill twice. */
  ref: string
  lines: CartLine[]
  discountType: 'flat' | 'percent'
  discountText: string
  note: string
}
const KEY = 'pos-cart-v1'
const empty = (): Cart => ({ ref: '', lines: [], discountType: 'percent', discountText: '', note: '' })

export function useCart() {
  const [cart, setCart] = useState<Cart>(empty)
  const [loaded, setLoaded] = useState(false)

  // Survives a page reload. sessionStorage keeps two till windows separate.
  useEffect(() => {
    let saved: Cart | null = null
    try {
      saved = JSON.parse(sessionStorage.getItem(KEY) ?? 'null')
    } catch {}
    setCart(saved?.ref ? saved : { ...empty(), ref: newRef() })
    setLoaded(true)
  }, [])
  useEffect(() => {
    if (loaded) sessionStorage.setItem(KEY, JSON.stringify(cart))
  }, [cart, loaded])

  const patch = (p: Partial<Cart>) => setCart((c) => ({ ...c, ...p }))
  const add = (line: CartLine) =>
    setCart((c) => {
      const at = c.lines.findIndex((l) => sameItem(l, line))
      if (at < 0) return { ...c, lines: [...c.lines, line] }
      return { ...c, lines: c.lines.map((l, i) => (i === at ? { ...l, qty: Math.min(99, l.qty + line.qty) } : l)) }
    })
  const replace = (index: number, line: CartLine) =>
    setCart((c) => ({ ...c, lines: c.lines.map((l, i) => (i === index ? line : l)) }))
  /** Going below 1 removes the line. */
  const step = (index: number, by: number) =>
    setCart((c) => ({
      ...c,
      lines: c.lines
        .map((l, i) => (i === index ? { ...l, qty: Math.min(99, l.qty + by) } : l))
        .filter((l) => l.qty > 0),
    }))
  const remove = (index: number) => setCart((c) => ({ ...c, lines: c.lines.filter((_, i) => i !== index) }))
  const reset = () => setCart({ ...empty(), ref: newRef() })
  return { cart, patch, add, replace, step, remove, reset }
}

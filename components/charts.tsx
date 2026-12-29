'use client'
import { useState } from 'react'
import { rupees } from '@/lib/pricing'
import { cn } from '@/lib/utils'

export type Bar = { key: string; label: string; value: number; detail: string }

const compact = (paise: number) => {
  const r = paise / 100
  return r >= 1e5 ? `₹${(r / 1e5).toFixed(1)}L` : r >= 1000 ? `₹${(r / 1000).toFixed(r >= 10000 ? 0 : 1)}k` : `₹${Math.round(r)}`
}

/** Bars for one measure. The highest is marked; details show on hover, focus or tap, and in the table. */
export function Bars({ bars, every = 1, height = 180, caption }: { bars: Bar[]; every?: number; height?: number; caption: string }) {
  const [at, setAt] = useState<number | null>(null)
  const max = Math.max(...bars.map((b) => b.value), 1)
  const peak = bars.findIndex((b) => b.value === max)
  const shown = at === null ? null : bars[at]
  return (
    <figure>
      <div className="relative flex items-end gap-1" style={{ height }} onMouseLeave={() => setAt(null)}>
        {bars.map((b, i) => (
          <button
            key={b.key} type="button" aria-label={`${b.label}: ${b.detail}`} onMouseEnter={() => setAt(i)} onFocus={() => setAt(i)} onBlur={() => setAt(null)} onClick={() => setAt(i)}
            className="group relative flex h-full min-w-0 flex-1 cursor-default flex-col items-center justify-end"
          >
            {i === peak && b.value > 0 && <span className="num mb-1 text-xs font-bold whitespace-nowrap">{compact(b.value)}</span>}
            <span
              className={cn('w-full max-w-9 rounded-t-md', b.value === 0 ? 'bg-border' : i === peak ? 'bg-orange' : 'bg-lavender', at !== null && at !== i && 'opacity-50')}
              style={{ height: b.value ? `max(4px, ${(b.value / max) * 82}%)` : 2 }}
            />
          </button>
        ))}
        {shown && (
          <div role="tooltip" className="pointer-events-none absolute top-0 z-10 -translate-x-1/2 rounded-xl bg-primary px-3 py-2 text-xs whitespace-nowrap text-white" style={{ left: `clamp(4.5rem, ${((at! + 0.5) / bars.length) * 100}%, calc(100% - 4.5rem))` }}>
            <b className="block">{shown.label}</b><span className="num">{shown.detail}</span>
          </div>
        )}
      </div>
      <div className="mt-2 flex gap-1 text-xs text-muted-foreground" aria-hidden>
        {bars.map((b, i) => <span key={b.key} className="min-w-0 flex-1 overflow-visible text-center whitespace-nowrap">{(bars.length - 1 - i) % every === 0 ? b.key : ''}</span>)}
      </div>
      <details className="mt-3 text-sm">
        <summary className="w-fit cursor-pointer font-semibold text-muted-foreground">Show as table</summary>
        <table className="num mt-2 w-full">
          <caption className="sr-only">{caption}</caption>
          <tbody>{bars.filter((b) => b.value).map((b) => <tr key={b.key} className="border-t"><td className="py-1.5">{b.label}</td><td className="text-right">{b.detail}</td></tr>)}</tbody>
        </table>
      </details>
    </figure>
  )
}

export type Slice = { key: string; label: string; value: number; color: string; note?: string }
/** Parts of a whole. Colours belong to the item, so they stay the same from day to day. */
export function Parts({ slices, format = rupees }: { slices: Slice[]; format?: (n: number) => string }) {
  const all = slices.reduce((a, s) => a + s.value, 0)
  return (
    <div>
      <div className="flex h-11 gap-0.5 overflow-hidden rounded-xl" aria-hidden>
        {all === 0 ? <span className="flex-1 bg-muted" /> : slices.filter((s) => s.value > 0).map((s) => <span key={s.key} title={`${s.label}: ${format(s.value)}`} className="min-w-1" style={{ background: s.color, flexGrow: s.value, flexBasis: 0 }} />)}
      </div>
      <ul className="mt-3 space-y-2 text-sm">
        {slices.map((s) => (
          <li key={s.key} className="flex items-center gap-2">
            <span className="size-3 rounded-sm" style={{ background: s.color }} /> <span className="flex-1 font-semibold">{s.label} {s.note && <span className="font-medium text-muted-foreground">{s.note}</span>}</span>
            <span className="num font-bold">{format(s.value)}</span>
            <span className="num w-10 text-right text-muted-foreground">{all ? Math.round((s.value / all) * 100) : 0}%</span>
          </li>
        ))}
      </ul>
    </div>
  )
}
/** Checked for colour-blind separation and contrast on white. */
export const SERIES = ['var(--color-blue)', 'var(--color-orange)', 'var(--color-lavender)', 'var(--color-green)']

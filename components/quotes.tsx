'use client'
import { Dices, Download, Pencil, Plus, Search, Star, Trash2, Upload } from 'lucide-react'
import { useMemo, useRef, useState } from 'react'
import { toast } from 'sonner'
import { call, send } from '@/lib/client'
import { docText, receiptDoc } from '@/lib/print/layout'
import { sampleOrder } from '@/lib/print/sample'
import { pickQuote, QUOTE_CATEGORIES, QUOTE_MAX, type QuoteCategory } from '@/lib/quotes'
import type { Settings } from '@/lib/settings'
import { useAction, useSubmit } from './hooks'
import { Button, buttonVariants } from './ui/button'
import { Badge, Card, CardTitle, Empty, Loading, PageHead } from './ui/card'
import { Dialog } from './ui/dialog'
import { Field, Input, Segmented, Select, Textarea, Toggle } from './ui/form'

type Quote = { id: number; text: string; category: string; active: boolean }

export function Quotes({ settings, cloud }: { settings: Settings; cloud: boolean }) {
  const { data, error, reload } = useAction('quotes.list', {}, 60_000)
  const [cat, setCat] = useState('')
  const [q, setQ] = useState('')
  const [picked, setPicked] = useState<number | null>(null)
  const [edit, setEdit] = useState<Quote | 'new' | null>(null)
  const { busy, submit } = useSubmit()
  const file = useRef<HTMLInputElement>(null)
  const all = data?.quotes ?? []
  const rows = all.filter((x) => (!cat || x.category === cat) && x.text.toLowerCase().includes(q.trim().toLowerCase()))
  const s = data?.settings
  const act = (work: () => Promise<unknown>, done?: string) => submit(work, done).then(reload)
  const change = (x: Partial<Settings['quotes']>) => s && act(() => call('quotes.settings', { ...s, ...x }), 'Saved')
  const usable = s ? all.filter((x) => x.active && s.categories.includes(x.category as QuoteCategory)) : []
  const shown = all.find((x) => x.id === picked) ?? all.find((x) => x.id === s?.defaultId) ?? usable[0]
  const on = rows.filter((x) => x.active).length
  return (
    <>
      <PageHead title="Quotes" hint="A line at the bottom of every bill, to make people smile">
        <a href="/api/quotes-excel" className={buttonVariants({ variant: 'outline' })}><Download /> Excel</a>
        {!cloud && <>
          <input ref={file} type="file" accept=".xlsx" className="hidden" onChange={(e) => {
            const f = e.target.files?.[0]
            e.target.value = ''
            if (f) void act(async () => {
              const r = await send<{ added: number; changed: number; same: number }>('/api/quotes-excel', f)
              toast.success(`${r.added} added, ${r.changed} changed, ${r.same} already there`)
            })
          }} />
          <Button variant="outline" disabled={busy} onClick={() => file.current?.click()}><Upload /> Import</Button>
          <Button onClick={() => setEdit('new')}><Plus /> Add quote</Button>
        </>}
      </PageHead>
      {error ? <Card><Empty title="Could not load the quotes">{error}</Empty></Card> : !data || !s ? <Loading /> : (
        <div className="grid items-start gap-3 xl:grid-cols-[1fr_24rem]">
          <Card className="min-w-0">
            <div className="mb-3 flex flex-wrap items-center gap-2">
              <div className="relative min-w-52 flex-1"><Search className="absolute top-3.5 left-4 size-4 text-muted-foreground" /><Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search" aria-label="Search quotes" className="rounded-full pl-11" /></div>
              <Select aria-label="Category" className="w-56" value={cat} onChange={(e) => setCat(e.target.value)}><option value="">All categories ({all.length})</option>{QUOTE_CATEGORIES.map((c) => <option key={c} value={c}>{c} ({all.filter((x) => x.category === c).length})</option>)}</Select>
              {!cloud && rows.length > 0 && <Button size="sm" variant="outline" disabled={busy} onClick={() => act(() => call('quotes.toggle', { ids: rows.map((x) => x.id), active: on === 0 }))}>{on === 0 ? 'Switch all on' : 'Switch these off'}</Button>}
            </div>
            {!rows.length ? <Empty title={all.length ? 'Nothing found' : 'No quotes yet'}>{!all.length && 'Add your own, or import a list from Excel.'}</Empty> : (
              <ul className="divide-y">{rows.map((x) => (
                <li key={x.id} className="flex flex-wrap items-center justify-end gap-x-2 py-2 sm:flex-nowrap">
                  <button className="w-full min-w-0 rounded-xl px-2 py-1 text-left sm:flex-1 hover:bg-muted aria-pressed:bg-muted" aria-pressed={shown?.id === x.id} onClick={() => setPicked(x.id)}>
                    <span className={x.active ? 'font-semibold' : 'text-muted-foreground line-through'}>{x.text}</span>
                    <span className="block text-xs text-muted-foreground">{x.category}{x.id === s.defaultId && <Badge tone="lavender" className="ml-2">On every bill</Badge>}</span>
                  </button>
                  {!cloud && <>
                    <Toggle label="" checked={x.active} onChange={(active) => void act(() => call('quotes.toggle', { ids: [x.id], active }))} />
                    <button aria-label={x.id === s.defaultId ? 'Use random quotes again' : 'Print this one on every bill'} title={x.id === s.defaultId ? 'Use random quotes again' : 'Print this one on every bill'} disabled={busy || !x.active} onClick={() => change({ defaultId: x.id === s.defaultId ? null : x.id })} className="grid size-9 place-items-center rounded-full hover:bg-muted disabled:opacity-30"><Star className={`size-4 ${x.id === s.defaultId ? 'fill-current' : ''}`} /></button>
                    <button aria-label="Edit" title="Edit" onClick={() => setEdit(x)} className="grid size-9 place-items-center rounded-full hover:bg-muted"><Pencil className="size-4" /></button>
                    <button aria-label="Delete" title="Delete" disabled={busy} onClick={() => window.confirm(`Delete "${x.text}"? Bills that already have it keep it.`) && act(() => call('quotes.delete', { ids: [x.id] }), 'Quote deleted')} className="grid size-9 place-items-center rounded-full hover:bg-danger-soft hover:text-danger"><Trash2 className="size-4" /></button>
                  </>}
                </li>
              ))}</ul>
            )}
          </Card>
          <div className="space-y-3">
            <Card>
              <CardTitle title="On the bill" hint="Bills keep the quote they were printed with" />
              <fieldset disabled={cloud || busy} className="space-y-3">
                <Toggle label="Print a quote on bills" hint="Also in the PDF and the WhatsApp message" checked={s.enabled} onChange={(enabled) => void change({ enabled })} />
                <Toggle label="On kitchen tickets too" checked={s.onKot} onChange={(onKot) => void change({ onKot })} />
                <div><p className="mb-2 text-sm font-semibold">Random quotes come from</p><div className="flex flex-wrap gap-1.5">{QUOTE_CATEGORIES.map((c) => <button key={c} type="button" aria-pressed={s.categories.includes(c)} onClick={() => change({ categories: s.categories.includes(c) ? s.categories.filter((y) => y !== c) : [...s.categories, c] })} className="h-9 rounded-full border px-3 text-sm font-semibold aria-pressed:border-primary aria-pressed:bg-primary aria-pressed:text-white">{c}</button>)}</div></div>
                {s.enabled && !s.defaultId && !usable.length && <p role="alert" className="text-sm text-danger">No active quote is left in these categories, so bills print without one.</p>}
              </fieldset>
            </Card>
            <Card>
              <CardTitle title="Preview"><Button size="sm" variant="outline" disabled={!usable.length} onClick={() => setPicked(pickQuote(usable, shown ? [shown.text] : [], Math.random())?.id ?? null)}><Dices /> Another</Button></CardTitle>
              <Preview settings={settings} quote={s.enabled ? (shown?.text ?? '') : ''} />
            </Card>
          </div>
        </div>
      )}
      {edit && <EditQuote x={edit === 'new' ? null : edit} category={(cat || QUOTE_CATEGORIES[0]) as QuoteCategory} settings={settings} onClose={() => setEdit(null)} onDone={() => (setEdit(null), void reload())} />}
    </>
  )
}

/** The end of the printed bill, exactly as the printer gets it. */
function Preview({ settings, quote }: { settings: Settings; quote: string }) {
  const [paper, setPaper] = useState<'48' | '32'>('48')
  const text = useMemo(() => {
    const lines = docText(receiptDoc({ ...sampleOrder(settings), quote }, settings, Number(paper)), Number(paper)).split('\n')
    return lines.slice(Math.max(0, lines.findIndex((l) => l.startsWith('TOTAL')) - 1)).join('\n')
  }, [settings, quote, paper])
  return (
    <div className="@container space-y-3">
      <Segmented label="Paper" value={paper} onChange={setPaper} options={[{ value: '48', label: '80 mm' }, { value: '32', label: '58 mm' }]} />
      <pre className="overflow-x-auto rounded-2xl border bg-white p-4 text-[clamp(0.55rem,2.9cqw,0.75rem)] leading-relaxed" style={{ fontFamily: 'ui-monospace, Menlo, Consolas, monospace' }}>{text}</pre>
    </div>
  )
}

function EditQuote({ x, category, settings, onClose, onDone }: { x: Quote | null; category: QuoteCategory; settings: Settings; onClose: () => void; onDone: () => void }) {
  const [v, setV] = useState({ text: x?.text ?? '', category: (x?.category ?? category) as QuoteCategory, active: x?.active ?? true })
  const { busy, submit } = useSubmit()
  return (
    <Dialog open onClose={onClose} title={x ? 'Edit quote' : 'Add quote'}>
      <form className="space-y-4 overflow-y-auto p-6" onSubmit={async (e) => (e.preventDefault(), (await submit(() => call('quotes.save', { id: x?.id ?? null, ...v }), 'Quote saved')) && onDone())}>
        <Field label="Quote" hint={`${v.text.length} of ${QUOTE_MAX}. Under 100 looks best on small paper. Emoji do not print.`}><Textarea autoFocus required maxLength={QUOTE_MAX} value={v.text} onChange={(e) => setV({ ...v, text: e.target.value.replace(/[\r\n]+/g, ' ') })} /></Field>
        <Field label="Category"><Select value={v.category} onChange={(e) => setV({ ...v, category: e.target.value as QuoteCategory })}>{QUOTE_CATEGORIES.map((c) => <option key={c}>{c}</option>)}</Select></Field>
        <Toggle label="Use it on bills" checked={v.active} onChange={(active) => setV({ ...v, active })} />
        <Preview settings={settings} quote={v.text} />
        <Button type="submit" className="w-full" disabled={busy || v.text.trim().length < 3}>Save quote</Button>
      </form>
    </Dialog>
  )
}

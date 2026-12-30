'use client'
import { Download } from 'lucide-react'
import { useState, useSyncExternalStore } from 'react'
import { cn } from '@/lib/utils'
import { Button } from './ui/button'
import { Dialog } from './ui/dialog'

/** The browser's offer to install, where it makes one (Chrome and Edge do; Safari and Firefox do not). */
type Offer = Event & { prompt: () => Promise<{ outcome: 'accepted' | 'dismissed' }> }
let offer: Offer | null = null
let installed = false
const watchers = new Set<() => void>()
const changed = () => watchers.forEach((w) => w())
if (typeof window !== 'undefined') {
  // Listened for as soon as this file loads: the browser says it once and does not repeat it.
  window.addEventListener('beforeinstallprompt', (e) => (e.preventDefault(), (offer = e as Offer), changed()))
  window.addEventListener('appinstalled', () => ((installed = true), (offer = null), changed()))
}
const subscribe = (w: () => void) => (watchers.add(w), () => void watchers.delete(w))
/** Already running in its own window, or just installed: nothing to offer. */
const hidden = () => installed || matchMedia('(display-mode: standalone)').matches || !!(navigator as { standalone?: boolean }).standalone

export function InstallButton({ className, slim }: { className?: string; slim?: boolean }) {
  const hide = useSyncExternalStore(subscribe, hidden, () => true)
  const [help, setHelp] = useState(false)
  if (hide) return null
  const install = async () => {
    if (!offer) return setHelp(true)
    const asked = offer
    offer = null // an offer can be used only once
    await asked.prompt()
  }
  return (
    <>
      <button type="button" onClick={install} title="Install this app" aria-label="Install app" className={cn('flex h-11 shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-full border px-3 font-bold hover:bg-muted', className)}>
        <Download className="size-4" /> <span className={cn(slim && 'lg:sr-only')}>Install</span>
      </button>
      <Dialog open={help} onClose={() => setHelp(false)} title="Install PIZZARO POS" className="sm:max-w-md">
        <div className="space-y-4 p-6 text-sm">
          <p>This browser did not offer to install by itself. You can do it from its menu:</p>
          <ul className="space-y-2">
            <li><b>Chrome or Edge on a computer:</b> the install icon at the right of the address bar, or the menu, then <i>Install</i> or <i>Apps</i>.</li>
            <li><b>Android:</b> the menu, then <i>Install app</i> or <i>Add to Home screen</i>.</li>
            <li><b>iPhone or iPad:</b> the Share button, then <i>Add to Home Screen</i>.</li>
          </ul>
          {!window.isSecureContext && <p className="rounded-2xl bg-warning-soft px-4 py-3 text-warning">This page was opened over plain http, so the browser can only make a shortcut, not a full app. Open it on the shop computer as <b>localhost</b>, or use an https address.</p>}
          <Button className="w-full" onClick={() => setHelp(false)}>Close</Button>
        </div>
      </Dialog>
    </>
  )
}

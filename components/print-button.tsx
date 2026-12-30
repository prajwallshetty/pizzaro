'use client'
import { Printer } from 'lucide-react'
import { useEffect } from 'react'
import { Button } from './ui/button'

export function AutoPrint({ auto = false }: { auto?: boolean }) {
  useEffect(() => {
    if (!auto) return
    const t = setTimeout(() => window.print(), 250)
    return () => clearTimeout(t)
  }, [auto])
  return (
    <div className="mb-4 flex gap-2 print:hidden">
      <Button type="button" onClick={() => window.print()}><Printer /> Print</Button>
      <Button type="button" variant="outline" onClick={() => window.close()}>Close</Button>
    </div>
  )
}

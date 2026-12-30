'use client'
import { useEffect, useRef, useSyncExternalStore } from 'react'

/** Which tables matter to which actions, by the first part of the action's name. */
const WATCH: Record<string, string[]> = {
  notifications: ['Notification', 'NotificationState', 'PrintJob'], pending: ['Order', 'PartyPayment'], feedback: ['Feedback', 'FeedbackFollowUp'], profit: ['Order', 'IngredientPrice'], costs: ['ProductCost', 'IngredientPrice', 'RecipeLine', 'Product'],
  print: ['PrintJob', 'Printer'], orders: ['Order', 'Kot', 'PrintJob'], kitchen: ['Order', 'Kot'], devices: ['PrintJob', 'Printer', 'PrintDevice'], register: ['Shift', 'CashMove', 'Expense', 'Order', 'PartyPayment'],
  expenses: ['Expense'], recurring: ['Expense', 'RecurringExpense'], customers: ['Customer', 'Order', 'JournalEntry', 'Share'], quotes: ['Quote', 'Setting'], accounts: ['JournalEntry', 'Account'], payments: ['PartyPayment'],
  attendance: ['Attendance', 'Employee', 'Holiday'], employees: ['Employee', 'WorkShift', 'Holiday'], payroll: ['Payslip', 'PartyPayment', 'Attendance', 'Employee'], dashboard: ['Feedback', 'Order', 'Shift', 'CashMove', 'Expense', 'Stock'], menu: ['Category', 'Product', 'Modifier', 'Offer'], inventory: ['Stock'],
}

const listeners = new Set<(tables: string[]) => void>()
const watchers = new Set<() => void>()
let socket: WebSocket | null = null
let connected = false
let retry: ReturnType<typeof setTimeout> | undefined
let wait = 2500
const setConnected = (on: boolean) => {
  if (connected === on) return
  connected = on
  watchers.forEach((w) => w())
}
function open() {
  if (socket || !listeners.size) return
  const ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/live`)
  socket = ws
  ws.onopen = () => ((wait = 2500), setConnected(true))
  ws.onmessage = (e) => {
    const tables: string[] = JSON.parse(e.data)
    listeners.forEach((l) => l(tables))
  }
  ws.onclose = () => {
    socket = null
    setConnected(false)
    clearTimeout(retry)
    // Where there is no live connection (Vercel), ask ever more rarely.
    retry = setTimeout(open, (wait = Math.min(wait * 2, 300_000)))
  }
}

/** True while changes arrive by themselves. Without it (a proxy in between, say) screens keep asking as before. */
export const useConnected = () => useSyncExternalStore((w) => (watchers.add(w), () => void watchers.delete(w)), () => connected, () => false)

/** Run something when the server says this action's data changed. */
export function useLive(action: string, on: boolean, run: () => void) {
  const latest = useRef(run)
  useEffect(() => void (latest.current = run))
  useEffect(() => {
    if (!on) return
    const tables = WATCH[action.split('.')[0]] ?? []
    const l = (changed: string[]) => {
      if (changed.includes('all') || changed.some((t) => tables.includes(t))) latest.current()
    }
    listeners.add(l)
    open()
    return () => {
      listeners.delete(l)
      if (!listeners.size) (clearTimeout(retry), socket?.close())
    }
  }, [action, on])
}

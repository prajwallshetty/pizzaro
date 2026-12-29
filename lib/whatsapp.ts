import { money } from './pricing'

/*
 * Click-to-chat (https://faq.whatsapp.com/5913398998672934): a link opens WhatsApp with
 * the message typed in. The cashier presses send. Nothing here can know whether they did,
 * and a link cannot carry a file, so the bill goes along as a web address or by hand.
 */

/** The number in the form wa.me wants: country code first, digits only. Null when it cannot be a mobile number. */
export function waNumber(input: string, countryCode: string): string | null {
  const t = input.replace(/[\s().-]/g, '')
  if (!/^(\+|00)?\d+$/.test(t)) return null
  const full = /^(\+|00)/.test(t)
  let d = t.replace(/^(\+|00)/, '')
  if (!full) {
    const local = d.replace(/^0+/, '')
    // "919845012345" already has the code; "9123456789" is a plain Indian number that happens to start with 91.
    d = local.startsWith(countryCode) && local.length > 10 ? local : countryCode + local
  }
  if (d.startsWith('91')) return /^91[6-9]\d{9}$/.test(d) ? d : null
  return /^[1-9]\d{7,14}$/.test(d) ? d : null
}

export type MessageValues = {
  customer_name: string
  invoice_number: string
  total_amount: string
  payment_method: string
  shop_name: string
  quote: string
  invoice_link: string
}
export const MESSAGE_FIELDS: Record<keyof MessageValues, string> = {
  customer_name: 'Customer name', invoice_number: 'Invoice number', total_amount: 'Total', payment_method: 'Payment', shop_name: 'Business name', quote: 'Quote on the bill', invoice_link: 'Link to the bill',
}

/** Fill in the message. A line whose quote or link is missing is left out, and so is an unknown name. */
export function fillMessage(template: string, v: MessageValues): string {
  return template
    .split('\n')
    .filter((line) => !(line.includes('{quote}') && !v.quote) && !(line.includes('{invoice_link}') && !v.invoice_link))
    .map((line) => (v.customer_name ? line : line.replace(/\s*\{customer_name\}/g, '')))
    .join('\n')
    .replace(/\{(\w+)\}/g, (all, k) => (k in v ? v[k as keyof MessageValues] : all))
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}
export const waLink = (number: string, message: string) => `https://wa.me/${number}?text=${encodeURIComponent(message)}`
/** 18400 -> "184", 18450 -> "184.50" */
export const plainAmount = (paise: number) => money(paise).replace(/\.00$/, '')

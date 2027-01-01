import { redirect } from 'next/navigation'
import { home } from '@/lib/perms'
import { guard } from '@/lib/server/page'

/** There was a screen here with orders to prepare. Orders are closed when they are billed, so old bookmarks go to the first page. */
export default async function Page() {
  redirect(home(await guard('any')))
}

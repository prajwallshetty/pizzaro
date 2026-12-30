import type { Metadata } from 'next'
import { FeedbackForm } from '@/components/feedback-form'
import { isCloudView } from '@/lib/server/auth'
import { getDb, getSettings } from '@/lib/server/db'
import { findVisit } from '@/lib/server/feedback'

export const metadata: Metadata = { title: { absolute: 'Rate your visit' }, robots: { index: false, follow: false }, referrer: 'no-referrer' }

/** Where the QR code on a bill leads. Open to anyone with the code; it says nothing about the bill. */
export default async function Page({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params
  const db = getDb()
  const { shop } = await getSettings(db)
  const { state } = await findVisit(db, token)
  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col justify-center px-4 py-8">
      <div className="rounded-card bg-background p-6 sm:p-8">
        {/* Uploaded logos are kept at the shop, so the cloud copy does not have them. */}
        <img src={(!isCloudView() && shop.logo) || '/brand/logo.png'} alt="" className="mx-auto h-20 max-w-52 object-contain" />
        {state === 'open' ? <FeedbackForm token={token} shop={shop.name} /> : (
          <div className="pt-6 text-center">
            <h1 className="text-2xl font-extrabold">{{ done: 'Thank you!', closed: 'This code has expired', unknown: 'We could not find this bill' }[state]}</h1>
            <p className="mt-2 text-muted-foreground">{{ done: 'This visit has been rated already.', closed: 'A visit can be rated for 30 days. We would love to hear from you next time.', unknown: 'If you just paid, please try again in a few minutes.' }[state]}</p>
          </div>
        )}
      </div>
    </main>
  )
}

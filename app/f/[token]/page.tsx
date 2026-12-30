import { redirect } from 'next/navigation'

/** The address on bills printed before it became /feedback. */
export default async function Page({ params }: { params: Promise<{ token: string }> }) {
  redirect(`/feedback/${encodeURIComponent((await params).token)}`)
}

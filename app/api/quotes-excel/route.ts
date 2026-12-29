import { AppError } from '@/lib/errors'
import { audit, inTx } from '@/lib/server/db'
import { importQuotes, quotesToExcel } from '@/lib/server/excel'
import { allow, download, noWrites, route } from '@/lib/server/route'

export const GET = route(async ({ db }) => {
  await allow(db, 'quotes')
  return download(await quotesToExcel(db), 'quotes.xlsx')
})

export const POST = route(async ({ req, db }) => {
  noWrites()
  const user = await allow(db, 'quotes')
  const file = Buffer.from(await req.arrayBuffer())
  if (file.length > 2_000_000) throw new AppError(413, 'TOO_BIG', 'The file is larger than 2 MB.')
  return inTx(db, async (tx) => {
    const r = await importQuotes(tx, file)
    await audit(tx, user, 'quote.import', `Quotes imported from Excel: ${r.added} added, ${r.changed} changed`)
    return r
  })
})

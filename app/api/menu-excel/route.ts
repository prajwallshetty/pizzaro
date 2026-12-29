import { AppError } from '@/lib/errors'
import { audit, inTx } from '@/lib/server/db'
import { importMenu, menuToExcel, type ImportResult } from '@/lib/server/excel'
import { allow, download, noWrites, route } from '@/lib/server/route'

export const GET = route(async ({ db }) => {
  await allow(db, 'menu.edit')
  return download(await menuToExcel(db), 'menu.xlsx')
})

class DryRun extends Error {}

/** ?check=1 tries the import and undoes it, so the result can be shown first. */
export const POST = route(async ({ req, db }) => {
  noWrites()
  const user = await allow(db, 'menu.edit')
  const file = Buffer.from(await req.arrayBuffer())
  if (file.length > 5_000_000) throw new AppError(413, 'TOO_BIG', 'The file is larger than 5 MB.')
  const check = new URL(req.url).searchParams.has('check')
  let result: ImportResult | undefined
  try {
    await inTx(db, async (tx) => {
      result = await importMenu(tx, file)
      if (check) throw new DryRun()
      await audit(tx, user, 'menu.import', `Menu imported from Excel: ${result.added} added, ${result.changed} updated`)
    })
  } catch (e) {
    if (!(e instanceof DryRun)) throw e
  }
  return result
})

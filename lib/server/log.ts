import fs from 'node:fs'
import path from 'node:path'
import { formatWhen, localDate } from '../time'
import { dataDir } from './db'

/*
 * Unexpected errors go to a file, not the database: the database may be what is
 * broken. One file per month in data/logs, the last three are kept.
 */
const dir = () => path.join(/*turbopackIgnore: true*/ dataDir(), 'logs')
const files = () => (fs.existsSync(dir()) ? fs.readdirSync(dir()).filter((f) => /^errors-\d{4}-\d\d\.log$/.test(f)).sort() : [])

export function logError(where: string, e: unknown) {
  const error = e instanceof Error ? (e.stack ?? e.message) : String(e)
  console.error(`[error] ${where}:`, error)
  try {
    fs.mkdirSync(dir(), { recursive: true })
    fs.appendFileSync(path.join(dir(), `errors-${localDate(Date.now()).slice(0, 7)}.log`), JSON.stringify({ at: Date.now(), where, error: error.slice(0, 4000) }) + '\n')
    for (const f of files().slice(0, -3)) fs.rmSync(path.join(dir(), f))
  } catch {
    // A full disk must not turn one error into two.
  }
}

export type LoggedError = { when: string; where: string; error: string }
export function recentErrors(count = 30): LoggedError[] {
  const last = files().at(-1)
  if (!last) return []
  return fs.readFileSync(path.join(dir(), last), 'utf8').trim().split('\n').slice(-count).reverse().flatMap((line) => {
    try {
      const x = JSON.parse(line)
      return [{ when: formatWhen(x.at), where: x.where, error: String(x.error).split('\n')[0] }]
    } catch {
      return []
    }
  })
}

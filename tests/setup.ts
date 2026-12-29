import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { migrate, startPostgres } from '../scripts/postgres.mjs'

/** One throwaway PostgreSQL for the whole run. Each test file copies the empty, migrated database. */
export default async function setup({ provide }: { provide: (k: 'pg', v: string) => void }) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pizzapos-test-'))
  fs.chmodSync(dir, 0o755)
  const pg = await startPostgres({ dir, port: 20000 + Math.floor(Math.random() * 20000), database: 'template_pos' })
  migrate(pg.url)
  provide('pg', pg.url)
  return async () => {
    await pg.stop()
    fs.rmSync(dir, { recursive: true, force: true })
  }
}
declare module 'vitest' {
  interface ProvidedContext {
    pg: string
  }
}

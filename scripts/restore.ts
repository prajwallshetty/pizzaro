// Put a backup into an empty database: npm run restore -- data/backups/pizzapos-2026-12-30.json.gz
// Uses DATABASE_URL, or a new built-in database in POS_DATA_DIR.
import fs from 'node:fs'
import { restoreFrom } from '../lib/server/backup'
import { migrate, startPostgres } from './postgres.mjs'

if (fs.existsSync('.env')) process.loadEnvFile('.env')
const file = process.argv[2]
if (!file || !fs.existsSync(file)) {
  console.error('Give the backup file: npm run restore -- <file>')
  process.exit(1)
}
const own = process.env.DATABASE_URL ? null : await startPostgres()
const url = process.env.DATABASE_URL ?? own!.url
let code = 0
try {
  migrate(url)
  console.log(`Restored ${await restoreFrom(url, file)} records.`)
} catch (e) {
  console.error(e instanceof Error ? e.message : e)
  code = 1
}
await own?.stop()
process.exit(code)

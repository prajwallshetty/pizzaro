// Vercel's build: bring the database up to date (production only), then build.
import { execSync } from 'node:child_process'
import { migrate } from './postgres.mjs'

const url = process.env.DIRECT_DATABASE_URL || process.env.DATABASE_URL
// A preview build of another branch must not change the live database.
if (process.env.VERCEL_ENV === 'production') {
  if (!url) throw new Error('Set DATABASE_URL (and DIRECT_DATABASE_URL if DATABASE_URL is a pooler) in Vercel.')
  migrate(url)
}
execSync('npm run build', { stdio: 'inherit' })

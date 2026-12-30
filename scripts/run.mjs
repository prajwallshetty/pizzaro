// Starts the database, the web app and the background service (printing, backup,
// cloud copy), and restarts either program if it stops unexpectedly.
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { migrate, startPostgres } from './postgres.mjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
process.chdir(root)
if (existsSync('.env')) process.loadEnvFile('.env')
const dev = process.argv.includes('--dev')
if (!dev && !existsSync('.next/BUILD_ID')) {
  console.error('Run "npm run build" once before "npm start".')
  process.exit(1)
}

// Online: this server and a cloud database. Printing is done by "npm run print-agent" in the shop.
const online = process.env.POS_ONLINE === '1'
if (online && (!process.env.DATABASE_URL || (process.env.POS_ACCESS_KEY ?? '').length < 16)) {
  console.error('POS_ONLINE needs DATABASE_URL and a POS_ACCESS_KEY of at least 16 characters.')
  process.exit(1)
}

let database = null
if (!process.env.DATABASE_URL) {
  database = await startPostgres()
  process.env.DATABASE_URL = database.url
}
migrate(process.env.DATABASE_URL)

const port = (process.env.PORT ||= '3000')
// Only this computer by default. HOST=0.0.0.0 opens it to the shop network.
process.env.HOST ||= online ? '0.0.0.0' : '127.0.0.1'
const services = [
  { name: 'web', args: ['scripts/web.mjs'] },
  // The cloud copy only shows data, so it has nothing to print.
  ...(process.env.POS_CLOUD_VIEW === '1' ? [] : [{ name: 'service', args: ['--import', 'tsx', 'service/index.ts'] }]),
]

let stopping = false
const children = new Map()
function start(s) {
  const startedAt = Date.now()
  const child = spawn(process.execPath, s.args, {
    stdio: 'inherit',
    env: { ...process.env, NODE_ENV: dev ? 'development' : 'production', NEXT_TELEMETRY_DISABLED: '1' },
  })
  children.set(s.name, child)
  child.on('exit', (code) => {
    children.delete(s.name)
    if (stopping) return void (children.size === 0 && finish())
    const delay = Date.now() - startedAt < 5000 ? 5000 : 500
    console.error(`[run] ${s.name} stopped (code ${code}); restarting in ${delay / 1000}s`)
    setTimeout(() => !stopping && start(s), delay)
  })
}
services.forEach(start)
console.log(`[run] PIZZARO POS: http://localhost:${port}`)

async function finish() {
  await database?.stop().catch(() => {})
  process.exit(0)
}
function stop() {
  if (stopping) return
  stopping = true
  if (children.size === 0) return void finish()
  for (const c of children.values()) c.kill('SIGTERM')
}
process.on('SIGINT', stop)
process.on('SIGTERM', stop)

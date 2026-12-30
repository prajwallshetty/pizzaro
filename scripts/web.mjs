// The web app, plus one WebSocket (/live) that tells open screens when something
// changed. PostgreSQL announces the change, so it does not matter which program made it.
import { createHash } from 'node:crypto'
import http from 'node:http'
import next from 'next'
import pg from 'pg'
import { WebSocketServer } from 'ws'

const dev = process.env.NODE_ENV !== 'production'
const port = Number(process.env.PORT) || 3000
const hostname = process.env.HOST || '127.0.0.1'
const url = process.env.DATABASE_URL

const app = next({ dev, hostname, port })
await app.prepare()
const handle = app.getRequestHandler()
const upgradeNext = app.getUpgradeHandler()

const server = http.createServer((req, res) => {
  // For the login history. Set here, so a browser cannot make it up.
  // Online, the host's proxy adds the caller's address as the last entry.
  const from = (process.env.POS_ONLINE === '1' && req.headers['x-forwarded-for']?.split(',').at(-1).trim()) || req.socket.remoteAddress
  req.headers['x-pos-address'] = (from ?? '').replace(/^::ffff:/, '')
  void handle(req, res)
})

const pool = new pg.Pool({ connectionString: url, max: 2 })
pool.on('error', () => {})
async function signedIn(req) {
  const token = /(?:^|;\s*)pos_session=([0-9a-f]{64})/.exec(req.headers.cookie ?? '')?.[1]
  if (!token) return false
  const id = createHash('sha256').update(token).digest('hex')
  return (await pool.query('SELECT 1 FROM "Session" WHERE id = $1 AND "expiresAt" > now()', [id])).rowCount > 0
}

const live = new WebSocketServer({ noServer: true, maxPayload: 1024 })
server.on('upgrade', async (req, socket, head) => {
  if (new URL(req.url, 'http://x').pathname !== '/live') return dev ? upgradeNext(req, socket, head) : socket.destroy()
  socket.on('error', () => {})
  const host = req.headers['x-forwarded-host'] ?? req.headers.host
  const sameSite = !req.headers.origin || new URL(req.headers.origin).host === host
  if (!sameSite || !(await signedIn(req).catch(() => false))) return socket.end('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n')
  live.handleUpgrade(req, socket, head, (ws) => {
    ws.alive = true
    ws.on('pong', () => (ws.alive = true))
    ws.on('error', () => {})
  })
})
setInterval(() => {
  for (const ws of live.clients) {
    if (!ws.alive) ws.terminate()
    ws.alive = false
    ws.ping()
  }
}, 30_000).unref()

/** Several changes in one moment become one message. */
let waiting = new Set()
function tell(table) {
  if (!waiting.size) setTimeout(() => {
    const message = JSON.stringify([...waiting])
    waiting = new Set()
    for (const ws of live.clients) if (ws.readyState === 1) ws.send(message)
  }, 80)
  waiting.add(table)
}
function listen() {
  const c = new pg.Client({ connectionString: url })
  let over = false
  const again = () => {
    if (over) return
    over = true
    c.end().catch(() => {})
    setTimeout(listen, 3000)
  }
  c.on('error', again)
  c.on('end', again)
  c.on('notification', (n) => tell(n.payload))
  // "all" makes every screen catch up on what it missed while this was down.
  c.connect().then(() => c.query('LISTEN pos_live')).then(() => tell('all')).catch(again)
}
listen()

server.listen(port, hostname)
for (const s of ['SIGINT', 'SIGTERM']) process.on(s, () => {
  for (const ws of live.clients) ws.terminate()
  server.close(() => process.exit(0))
  server.closeAllConnections()
  setTimeout(() => process.exit(0), 3000).unref()
})

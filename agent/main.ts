// PIZZARO print agent. Runs on the computer next to the printers.
//   node pizzaro-agent.mjs pair <https address> <pairing code>
//   node pizzaro-agent.mjs            (start printing)
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { AGENT_VERSION, type SyncRequest, type SyncResponse } from '../lib/agent-protocol'
import { Agent } from './core'

const dir = process.env.PIZZARO_AGENT_DIR || path.join(process.env.LOCALAPPDATA || os.homedir(), process.env.LOCALAPPDATA ? 'PizzaroAgent' : '.pizzaro-agent')
process.env.POS_DATA_DIR = dir // spool files stay with the agent
const configFile = path.join(dir, 'config.json')
const logFile = path.join(dir, 'agent.log')

function log(message: string, problem = false) {
  const line = `${new Date().toISOString()} ${problem ? 'PROBLEM ' : ''}${message}\n`
  process.stdout.write(line)
  try {
    if (fs.statSync(logFile, { throwIfNoEntry: false })?.size! > 2_000_000) fs.renameSync(logFile, `${logFile}.old`)
    fs.appendFileSync(logFile, line)
  } catch {}
}

/** Only https, so nothing travels readable. Plain http is accepted on this computer, for trying it out. */
function address(url: string): string {
  const u = new URL(url)
  if (u.protocol !== 'https:' && !['localhost', '127.0.0.1'].includes(u.hostname)) throw new Error('The address must start with https://')
  return u.origin
}

class Refused extends Error {
  constructor(public status: number, message: string) {
    super(message)
  }
}
async function call<T>(server: string, action: string, body: unknown, token?: string): Promise<T> {
  const r = await fetch(`${server}/api/agent/${action}`, {
    method: 'POST', body: JSON.stringify(body), signal: AbortSignal.timeout(20_000),
    headers: { 'Content-Type': 'application/json', ...(token && { Authorization: `Bearer ${token}` }) },
  })
  const json = await r.json().catch(() => ({}))
  if (!r.ok) throw new Refused(r.status, json.error?.message ?? `The server answered ${r.status}`)
  return json as T
}

fs.mkdirSync(dir, { recursive: true })
const [command, url, code] = process.argv.slice(2)

if (command === 'pair') {
  try {
    const server = address(url ?? '')
    const { secret, name } = await call<{ secret: string; name: string }>(server, 'pair', { code: code ?? '' })
    fs.writeFileSync(configFile, JSON.stringify({ server, secret }), { mode: 0o600 })
    log(`Paired as "${name}" with ${server}`)
  } catch (e) {
    log(`Pairing failed: ${(e as Error).message}`, true)
    process.exit(1)
  }
  process.exit(0)
}

if (!fs.existsSync(configFile)) {
  log('Not paired yet. Run: pizzaro-agent pair <https address> <code>', true)
  process.exit(1)
}
const config: { server: string; secret: string } = JSON.parse(fs.readFileSync(configFile, 'utf8'))

// One agent per computer: two would fight over the same queue file.
const lock = http.createServer((_, res) => res.end(AGENT_VERSION))
await new Promise<void>((resolve) => {
  lock.once('error', () => {
    log('The agent is already running on this computer.')
    process.exit(0)
  })
  lock.listen(Number(process.env.PIZZARO_AGENT_PORT) || 47813, '127.0.0.1', resolve)
})

let session = { token: '', until: 0 }
async function post(body: SyncRequest): Promise<SyncResponse> {
  if (Date.now() > session.until) {
    const s = await call<{ token: string; expiresIn: number }>(config.server, 'session', { secret: config.secret })
    session = { token: s.token, until: Date.now() + s.expiresIn - 120_000 }
  }
  try {
    return await call<SyncResponse>(config.server, 'sync', body, session.token)
  } catch (e) {
    if (e instanceof Refused && e.status === 401) session.until = 0
    throw e
  }
}

const agent = new Agent({ dir, post, log })
log(`PIZZARO print agent ${AGENT_VERSION} started for ${config.server}`)
void agent.discover(true)
setInterval(() => void agent.discover(false), 5 * 60_000)

const pause = Number(process.env.PIZZARO_AGENT_POLL_MS) || 2000
let said = ''
for (;;) {
  let wait = pause
  try {
    const taken = await agent.tick()
    if (said) log('Connected again')
    said = ''
    if (taken) {
      await Promise.race([agent.idle(), new Promise((r) => setTimeout(r, 5_000))]) // a slow printer must not silence the heartbeat
      wait = 100 // report at once
    }
  } catch (e) {
    const m = (e as Error).message
    if (m !== said) log(`Cannot reach the server: ${m}`, true)
    said = m
    wait = e instanceof Refused && e.status === 401 ? 30_000 : 5000
  }
  await new Promise((r) => setTimeout(r, wait))
}

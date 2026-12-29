// Forgotten PIN: run "npm run reset-pin" on the shop computer, then set a new one in Settings.
import { getDb } from '../lib/db'

const db = getDb()
db.prepare(`DELETE FROM kv WHERE key = 'admin_pin'`).run()
db.prepare('DELETE FROM sessions').run()
console.log('Admin PIN removed. Open Settings and set a new one now.')

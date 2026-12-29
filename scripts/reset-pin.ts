// Forgot the admin PIN: npm run reset-pin -- "Name" 1234   (run while the program is running)
import fs from 'node:fs'
import { hashPin } from '../lib/server/auth'
import { audit, connect } from '../lib/server/db'
import { startPostgres } from './postgres.mjs'

if (fs.existsSync('.env')) process.loadEnvFile('.env')
const [name, pin] = process.argv.slice(2)
const own = process.env.DATABASE_URL ? null : await startPostgres()
const db = connect(process.env.DATABASE_URL ?? own!.url)
const user = name ? await db.user.findUnique({ where: { name } }) : null
let code = 1
if (!user) console.error(`Use: npm run reset-pin -- "Name" 1234\nPeople: ${(await db.user.findMany()).map((u) => u.name).join(', ')}`)
else if (!/^\d{4,8}$/.test(pin ?? '')) console.error('The PIN must be 4 to 8 digits.')
else {
  await db.user.update({ where: { id: user.id }, data: { pinHash: await hashPin(pin) } })
  await db.session.deleteMany({ where: { userId: user.id } })
  await audit(db, { id: null, name: 'Shop computer' }, 'staff.pin', `PIN of ${user.name} reset on the shop computer`)
  console.log(`New PIN set for ${user.name}.`)
  code = 0
}
await db.$disconnect()
await own?.stop()
process.exit(code)

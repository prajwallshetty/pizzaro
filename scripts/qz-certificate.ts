// Makes the key that signs tickets for QZ Tray: npm run qz:certificate   (once; keep the folder safe)
import fs from 'node:fs'
import { expiry, newKey } from '../lib/server/qz-key'

const dir = 'qz-signing'
if (fs.existsSync(dir)) {
  console.error(`The folder ${dir} exists already. Keep using that key: with a new one, every computer has to be set up again.\nTo renew an expired one, move the folder away first.`)
  process.exit(1)
}
const k = newKey()
fs.mkdirSync(dir, { mode: 0o700 })
const line = (v: string) => JSON.stringify(v.trim())
fs.writeFileSync(`${dir}/vercel.env`, `QZ_PRIVATE_KEY=${line(k.privateKey)}\nQZ_CERTIFICATE=${line(k.certificate)}\n`, { mode: 0o600 })
fs.writeFileSync(`${dir}/digital-certificate.txt`, k.certificate)
console.log(`Made ${dir}/, valid until ${expiry(k.certificate).toDateString()}. The private key is in vercel.env: do not send it to anyone.

1. Vercel, your project, Settings, Environment Variables: import ${dir}/vercel.env (or paste its text), for Production. Mark it as Sensitive.
2. Redeploy.
3. On each computer that prints, open Printer settings in the POS and run the command under "Stop QZ Tray asking".`)

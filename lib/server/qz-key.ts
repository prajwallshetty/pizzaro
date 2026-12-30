import { createPrivateKey, generateKeyPairSync, randomBytes, X509Certificate } from 'node:crypto'
import forge from 'node-forge'
import { AppError } from '../errors'

export type Key = { privateKey: string; certificate: string }
const YEARS = 10
const bad = (message: string) => new AppError(503, 'QZ_KEY', message)

/** A key and the certificate that goes with it. Made once: computers trust exactly this certificate. */
export function newKey(): Key {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048, privateKeyEncoding: { type: 'pkcs8', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' } })
  const cert = forge.pki.createCertificate()
  cert.publicKey = forge.pki.publicKeyFromPem(publicKey)
  cert.serialNumber = `01${randomBytes(15).toString('hex')}`
  cert.validity.notBefore = new Date(Date.now() - 86_400_000)
  cert.validity.notAfter = new Date(Date.now() + YEARS * 365 * 86_400_000)
  const name = [{ name: 'commonName', value: 'PIZZARO POS' }, { name: 'organizationName', value: 'PIZZARO POS' }]
  cert.setSubject(name)
  cert.setIssuer(name)
  cert.setExtensions([{ name: 'basicConstraints', cA: true, critical: true }, { name: 'subjectKeyIdentifier' }])
  cert.sign(forge.pki.privateKeyFromPem(privateKey), forge.md.sha256.create())
  return { privateKey, certificate: forge.pki.certificateToPem(cert).replaceAll('\r', '') }
}

let last: Key | undefined
/** The pair from the environment, checked. Null when there is none. */
export function envKey(env = process.env): Key | null {
  // Some settings pages keep line breaks as \n.
  const pem = (v = '') => v.trim().replace(/^"|"$/g, '').replaceAll('\\n', '\n').trim()
  const [privateKey, certificate] = [pem(env.QZ_PRIVATE_KEY), pem(env.QZ_CERTIFICATE)]
  if (!privateKey && !certificate) return null
  if (!privateKey || !certificate) throw bad(`Print signing is only half set up: ${privateKey ? 'QZ_CERTIFICATE' : 'QZ_PRIVATE_KEY'} is missing on the server.`)
  if (last?.privateKey === privateKey && last.certificate === certificate) return last
  let fits = false
  try {
    // A bought certificate has the one that vouches for it behind it; the shop's own comes first.
    fits = new X509Certificate(certificate).checkPrivateKey(createPrivateKey(privateKey))
  } catch {
    throw bad('QZ_PRIVATE_KEY or QZ_CERTIFICATE on the server cannot be read. Copy them again, whole.')
  }
  if (!fits) throw bad('QZ_PRIVATE_KEY and QZ_CERTIFICATE on the server do not belong together.')
  return (last = { privateKey, certificate })
}

/** QZ Tray stops trusting a certificate on this date, and asks about every ticket again. */
export const expiry = (certificate: string) => new Date(new X509Certificate(certificate).validTo)

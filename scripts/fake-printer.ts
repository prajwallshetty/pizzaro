// A pretend LAN thermal printer: npm run fake-printer [-- port]
// Then set the kitchen printer to Network, 127.0.0.1, port 9100.
import { startFakePrinter } from './fake-printer-server'

const port = Number(process.argv[2]) || 9100
await startFakePrinter({ port, onTicket: (b) => console.log(`\n${'.'.repeat(48)}\n${readable(b)}`) })
console.log(`Fake printer listening on 127.0.0.1:${port}`)

function readable(ticket: Buffer) {
  // Cut out pictures (GS v 0): header of 8 bytes, then width x height.
  let b = ticket
  for (let at; (at = b.indexOf('\x1dv0', 0, 'latin1')) >= 0; ) b = Buffer.concat([b.subarray(0, at), Buffer.from('[picture]\n'), b.subarray(at + 8 + b.readUInt16LE(at + 4) * b.readUInt16LE(at + 6))])
  return b
    .toString('latin1')
    .replace(/\x1b[@]|\x1c\.|\x1bM[\s\S]|\x1b[EtaJd][\s\S]|\x1d![\s\S]|\x1dV[\s\S]/g, '')
    .replace(/\n{3,}/g, '\n')
}

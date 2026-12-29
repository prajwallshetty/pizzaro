// A pretend LAN thermal printer: npm run fake-printer [-- port]
// Then set the kitchen printer to Network, 127.0.0.1, port 9100.
import { startFakePrinter } from './fake-printer-server'

const port = Number(process.argv[2]) || 9100
await startFakePrinter({ port, onTicket: (b) => console.log(`\n${'.'.repeat(48)}\n${readable(b)}`) })
console.log(`Fake printer listening on 127.0.0.1:${port}`)

function readable(b: Buffer) {
  return b
    .toString('latin1')
    .replace(/\x1b[@]|\x1c\.|\x1bM[\s\S]|\x1b[EtaJd][\s\S]|\x1d![\s\S]|\x1dV[\s\S]/g, '')
    .replace(/\n{3,}/g, '\n')
}

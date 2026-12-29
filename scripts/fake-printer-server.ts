import net from 'node:net'

export type FakeMode =
  | 'ok' // answers status requests like an Epson
  | 'silent' // prints, but never answers (typical low-cost printer)
  | 'no-paper'
  | 'paper-runs-out' // fine before the ticket, out of paper after it
  | 'drops' // cuts the connection part-way through the ticket

export async function startFakePrinter(o: { port?: number; mode?: FakeMode; onTicket?: (b: Buffer) => void } = {}) {
  const printer = { mode: o.mode ?? ('ok' as FakeMode), tickets: [] as Buffer[], connections: 0, port: 0, close: async () => {} }
  const server = net.createServer((s) => {
    printer.connections++
    let ticket = Buffer.alloc(0)
    s.on('error', () => {})
    s.on('data', (d: Buffer) => {
      let rest: Buffer = d
      const take = (seq: number[]) => {
        const at = rest.indexOf(Buffer.from(seq))
        if (at < 0) return false
        rest = Buffer.concat([rest.subarray(0, at), rest.subarray(at + seq.length)])
        return true
      }
      const askedOffline = take([0x10, 4, 2])
      const askedPaper = take([0x10, 4, 4])
      const askedDone = take([0x1d, 0x72, 1])
      ticket = Buffer.concat([ticket, rest])
      if (printer.mode === 'drops' && ticket.length) return void s.resetAndDestroy()
      if (printer.mode === 'silent') return
      const empty = printer.mode === 'no-paper' || (printer.mode === 'paper-runs-out' && ticket.length > 0)
      if (askedOffline) s.write(Buffer.from([empty ? 0x32 : 0x12]))
      if (askedPaper) s.write(Buffer.from([empty ? 0x72 : 0x12]))
      if (askedDone && !empty) s.write(Buffer.from([0]))
    })
    s.on('end', () => {
      if (ticket.length) (printer.tickets.push(ticket), o.onTicket?.(ticket))
      s.end()
    })
  })
  await new Promise<void>((resolve) => server.listen(o.port ?? 0, '127.0.0.1', resolve))
  printer.port = (server.address() as net.AddressInfo).port
  printer.close = () => new Promise((r) => server.close(() => r()))
  return printer
}

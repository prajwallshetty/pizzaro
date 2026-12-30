/** The part of qz-tray that is used here. */
declare module 'qz-tray' {
  type Status = { printerName: string; eventType: 'PRINTER' | 'JOB'; statusText: string; severity: string; message: string; jobName?: string; jobId?: number }
  type Config = { config: Record<string, unknown>; getPrinter(): unknown; getOptions(): Record<string, unknown> }
  const qz: {
    websocket: { connect(o?: object): Promise<void>; disconnect(): Promise<void>; isActive(): boolean; setClosedCallbacks(f: () => void): void }
    security: { setCertificatePromise(f: (ok: (cert: string) => void, no: (e: unknown) => void) => void, o?: object): void; setSignatureAlgorithm(a: string): void; setSignaturePromise(f: (toSign: string) => (ok: (signature: string) => void, no: (e: unknown) => void) => void): void }
    api: { getVersion(): Promise<string>; setSha256Type(f: (data: string) => string): void }
    printers: { find(): Promise<string[]>; startListening(p: string | string[] | null): Promise<void>; getStatus(): Promise<void>; setPrinterCallbacks(f: (e: Status) => void): void; clearQueue(o: { printerName: string; jobId?: number }): Promise<void> }
    configs: { create(printer: string | { host: string; port: number }, o?: object): Config }
    print(c: Config, data: object[], signature: (string | undefined)[], timestamp: number[]): Promise<void>
  }
  export default qz
  export type { Status }
}

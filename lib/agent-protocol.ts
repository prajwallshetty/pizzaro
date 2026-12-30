import { z } from 'zod'

/* What the print agent and the server say to each other. Change the version with the agent. */
export const AGENT_VERSION = '1.0.0'

const names = z.array(z.string().max(200)).max(100)
export const foundSchema = z.object({ system: names, usb: names, network: names })
export type Found = z.infer<typeof foundSchema>

export const syncSchema = z.object({
  version: z.string().max(20),
  platform: z.string().max(20),
  /** False: it is there but cannot print now, so it gets no jobs. */
  ready: z.boolean().default(true),
  /** Its own clock, in milliseconds. QZ Tray compares signatures with that. */
  clock: z.number().int().positive().optional(),
  /** Jobs the agent has on disk, printing or waiting to be reported. */
  holding: z.array(z.number().int()).max(500),
  results: z.array(z.object({ id: z.number().int(), claim: z.string().max(40), ok: z.boolean(), proof: z.enum(['submitted', 'sent', 'checked']).nullable(), uncertain: z.boolean(), error: z.string().max(500).nullable() })).max(200),
  found: foundSchema.nullable(),
  /** By printer id: can it be reached right now? */
  status: z.record(z.string(), z.string().max(40)).nullable(),
  errors: z.array(z.string().max(300)).max(20),
})
export type SyncRequest = z.input<typeof syncSchema>
export type PrinterTarget = { id: number; type: string; host: string; port: number; device: string; systemName: string; checkStatus: boolean }
/** A print request for QZ Tray, built and signed by the server. Any change to it breaks the signature. */
export type QzRequest = { printer: string | { host: string; port: number }; jobName: string; timestamp: number; signature: string }
export type AgentJob = { id: number; claim: string; kind: string; expiresAt: string; printer: PrinterTarget; data: string; text: string; qz?: QzRequest }
export type SyncResponse = { jobs: AgentJob[]; printers: PrinterTarget[]; scan: boolean }

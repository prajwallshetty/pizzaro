// Puts the print agent into public/agent, so a shop computer downloads it from its own POS.
import fs from 'node:fs'
import { build } from 'esbuild'

fs.mkdirSync('public/agent', { recursive: true })
await build({ entryPoints: ['agent/main.ts'], outfile: 'public/agent/pizzaro-agent.mjs', bundle: true, platform: 'node', format: 'esm', target: 'node22', logLevel: 'warning' })
for (const [from, to] of [['lib/print/windows-raw-print.ps1', 'windows-raw-print.ps1'], ['agent/install.ps1', 'install.ps1'], ['agent/uninstall.ps1', 'uninstall.ps1'], ['agent/qz-trust.ps1', 'qz-trust.ps1']]) fs.copyFileSync(from, `public/agent/${to}`)

/**
 * Dev launcher: builds the shell and starts Electron against a
 * deepseek-harness checkout.
 *
 *   node scripts/dev.mjs [--repo <path>]
 *
 * The repo defaults to DSH_DESKTOP_REPO or a sibling `deepseek-harness`
 * directory next to this repository. The plugin is installed into the web
 * profile first (idempotent), so the very first run needs pnpm available.
 * @module dsh-desktop/scripts/dev
 */
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const require = createRequire(import.meta.url)

function parseArgs(argv) {
  const out = { repo: undefined }
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--repo') out.repo = argv[++i]
    else {
      console.error(`unknown argument: ${argv[i]}`)
      process.exit(2)
    }
  }
  return out
}

const options = parseArgs(process.argv.slice(2))
const repo = path.resolve(options.repo ?? process.env.DSH_DESKTOP_REPO ?? path.join(root, '..', 'deepseek-harness'))

if (!fs.existsSync(path.join(repo, 'package.json'))) {
  console.error(`deepseek-harness checkout not found at ${repo}; pass --repo <path>`)
  process.exit(2)
}

console.log(`dev repo: ${repo}`)
console.log('step 1/3: generate icon if missing…')
if (!fs.existsSync(path.join(root, 'assets', 'icon.png'))) {
  spawnSyncQuiet(process.execPath, [path.join(root, 'scripts', 'gen-icon.mjs')])
}

console.log('step 2/3: ensure desktop plugin installed in the web profile…')
spawnSyncQuiet(process.execPath, [path.join(root, 'scripts', 'install-plugins.mjs'), '--repo', repo])

console.log('step 3/3: build the shell and launch Electron…')
spawnSyncQuiet(process.execPath, [path.join(root, 'node_modules', 'typescript', 'bin', 'tsc'), '-p', path.join(root, 'tsconfig.json')])
spawnSyncQuiet(process.execPath, [path.join(root, 'scripts', 'copy-preload.mjs')])

const electronPath = require('electron')
console.log(`electron: ${electronPath}`)
const child = spawn(electronPath, ['.'], {
  cwd: root,
  stdio: 'inherit',
  env: {
    ...process.env,
    DSH_DESKTOP_REPO: repo,
  },
})
child.on('exit', (code) => process.exit(code ?? 0))

function spawnSyncQuiet(command, args) {
  const { spawnSync } = require('node:child_process')
  const result = spawnSync(command, args, { stdio: 'inherit' })
  if (result.status !== 0) {
    console.error(`step failed (exit ${String(result.status)})`)
    process.exit(result.status ?? 1)
  }
}

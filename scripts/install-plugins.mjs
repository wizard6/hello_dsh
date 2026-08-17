/**
 * Install the desktop plugin family into the dsh web profile.
 *
 *   node scripts/install-plugins.mjs [--dsh <bin>] [--repo <path>] [--force]
 *
 * Resolution (same order as the shell): --dsh, DSH_DESKTOP_DSH_BIN,
 * --repo / DSH_DESKTOP_REPO (runs `pnpm dsh` in that checkout), else `dsh` on
 * PATH. Idempotent: skips when the plugin is already installed unless --force.
 * @module dsh-desktop/scripts/install-plugins
 */
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const pluginDir = path.join(root, 'plugins', 'desktop')

function parseArgs(argv) {
  const out = { dsh: undefined, repo: undefined, force: false }
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--dsh') out.dsh = argv[++i]
    else if (argv[i] === '--repo') out.repo = argv[++i]
    else if (argv[i] === '--force') out.force = true
    else {
      console.error(`unknown argument: ${argv[i]}`)
      process.exit(2)
    }
  }
  return out
}

function dshHome() {
  const explicit = process.env.DSH_HOME?.trim()
  return explicit ? path.resolve(explicit) : path.join(os.homedir(), '.dsh')
}

function installed() {
  return fs.existsSync(path.join(dshHome(), 'profiles', 'web', 'node_modules', '@dsh-desktop', 'desktop'))
}

function quote(arg) {
  return /[\s"]/.test(arg) ? `"${arg.replace(/"/g, '\\"')}"` : arg
}

function run(command, args, cwd) {
  const result = process.platform === 'win32'
    ? spawnSync([command, ...args].map(quote).join(' '), { shell: true, cwd, stdio: 'inherit' })
    : spawnSync(command, args, { cwd, stdio: 'inherit' })
  if (result.status !== 0) {
    console.error(`command failed (exit ${String(result.status)}): ${command} ${args.join(' ')}`)
    process.exit(result.status ?? 1)
  }
}

const options = parseArgs(process.argv.slice(2))

let command = options.dsh ?? process.env.DSH_DESKTOP_DSH_BIN
let args = []
let cwd
if (!command) {
  const repo = options.repo ?? process.env.DSH_DESKTOP_REPO
  if (repo) {
    command = 'pnpm'
    args = ['dsh']
    cwd = path.resolve(repo)
  } else {
    command = 'dsh'
  }
}

if (installed() && !options.force) {
  console.log('desktop plugin already installed in the web profile — skipping (use --force to reinstall)')
  process.exit(0)
}

console.log(`installing desktop plugin from ${pluginDir} into the web profile…`)
run(command, [...args, 'plugin', '--profile', 'web', 'add', pluginDir], cwd)
console.log('done.')

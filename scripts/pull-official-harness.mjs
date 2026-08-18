/**
 * Fast-forward the official deepseek-harness checkout, then re-apply overlays.
 * Overlay paths are cleared first so a dirty tree does not block pull.
 * @module dsh-desktop/scripts/pull-official-harness
 */
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { resolveHarnessRepo } from './resolve-harness-repo.mjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const overlay = path.join(root, 'patches', 'harness-overlay')
const harness = resolveHarnessRepo()

function run(cmd, args, cwd, { allowFail = false } = {}) {
  console.log(`$ ${cmd} ${args.join(' ')}  (cwd=${cwd})`)
  const r = spawnSync(cmd, args, { cwd, stdio: 'inherit', windowsHide: true })
  if (r.error) {
    console.error(r.error)
    process.exit(1)
  }
  if (!allowFail && r.status !== 0) process.exit(r.status ?? 1)
  return r.status ?? 0
}

function listFiles(dir, base = dir, out = []) {
  if (!fs.existsSync(dir)) return out
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) listFiles(full, base, out)
    else if (entry.isFile()) out.push(path.relative(base, full))
  }
  return out
}

function isTracked(rel) {
  const r = spawnSync('git', ['ls-files', '--error-unmatch', '--', rel], {
    cwd: harness,
    stdio: 'ignore',
    windowsHide: true,
  })
  return r.status === 0
}

const rels = listFiles(overlay).map(r => r.replace(/\\/g, '/'))
if (rels.length > 0) {
  const tracked = rels.filter(isTracked)
  if (tracked.length > 0) {
    run('git', ['restore', '--source=HEAD', '--worktree', '--staged', '--', ...tracked], harness)
  }
  // Removes untracked overlay-only files (e.g. new Agent Notes not yet upstream).
  run('git', ['clean', '-f', '--', ...rels], harness)
}

run('git', ['fetch', 'origin'], harness)
run('git', ['pull', '--ff-only', 'origin', 'master'], harness)
run(process.execPath, [path.join(root, 'scripts', 'apply-harness-patches.mjs')], root)

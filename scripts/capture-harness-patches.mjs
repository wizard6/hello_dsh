/**
 * Copy the tracked overlay paths from the harness checkout back into
 * patches/harness-overlay (after local experiments on the official tree).
 * @module dsh-desktop/scripts/capture-harness-patches
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { resolveHarnessRepo } from './resolve-harness-repo.mjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const overlay = path.join(root, 'patches', 'harness-overlay')

function listFiles(dir, base = dir, out = []) {
  if (!fs.existsSync(dir)) return out
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) listFiles(full, base, out)
    else if (entry.isFile()) out.push(path.relative(base, full))
  }
  return out
}

const harness = resolveHarnessRepo()
const rels = listFiles(overlay)
if (rels.length === 0) {
  console.error('patches/harness-overlay is empty; add files first or apply once')
  process.exit(2)
}

let n = 0
for (const rel of rels) {
  const from = path.join(harness, rel)
  if (!fs.existsSync(from)) {
    console.warn(`skip missing in harness: ${rel}`)
    continue
  }
  const to = path.join(overlay, rel)
  fs.mkdirSync(path.dirname(to), { recursive: true })
  fs.copyFileSync(from, to)
  console.log(`capture ${rel.replace(/\\/g, '/')}`)
  n++
}
console.log(`done: ${n} file(s) ← ${harness}`)

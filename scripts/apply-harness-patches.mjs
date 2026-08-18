/**
 * Copy patches/harness-overlay/* onto the official deepseek-harness checkout.
 * @module dsh-desktop/scripts/apply-harness-patches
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
if (!fs.existsSync(overlay)) {
  console.error(`missing overlay: ${overlay}`)
  process.exit(2)
}

const files = listFiles(overlay)
if (files.length === 0) {
  console.log('no overlay files; nothing to apply')
  process.exit(0)
}

for (const rel of files) {
  const from = path.join(overlay, rel)
  const to = path.join(harness, rel)
  fs.mkdirSync(path.dirname(to), { recursive: true })
  fs.copyFileSync(from, to)
  console.log(`apply ${rel.replace(/\\/g, '/')}`)
}

console.log(`done: ${files.length} file(s) → ${harness}`)
console.log('next: in deepseek-harness, rebuild app-boot if you will run desktop/dsh (pnpm --filter @deepseek-ai/dsh-app-boot build, or pnpm run build)')

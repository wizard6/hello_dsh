/**
 * Copy shell-owned renderer documents next to the compiled main process.
 *
 *   node scripts/copy-renderer.mjs
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const srcDir = path.join(root, 'src', 'renderer')
const destDir = path.join(root, 'dist', 'renderer')

fs.mkdirSync(destDir, { recursive: true })
for (const name of fs.readdirSync(srcDir)) {
  const src = path.join(srcDir, name)
  if (!fs.statSync(src).isFile()) continue
  fs.copyFileSync(src, path.join(destDir, name))
}
console.log(`renderer copied to ${destDir}`)

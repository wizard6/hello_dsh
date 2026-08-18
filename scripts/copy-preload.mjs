/**
 * Copy the sandboxed-preload title bar script from src to dist.
 *
 * tsc compiles only TypeScript sources; preload.cjs is CommonJS (sandboxed
 * preloads cannot be ESM) so it must be copied verbatim next to the compiled
 * main process, which references it by path.
 *
 *   node scripts/copy-preload.mjs
 * @module dsh-desktop/scripts/copy-preload
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const src = path.join(root, 'src', 'main', 'preload.cjs')
const destDir = path.join(root, 'dist', 'main')

fs.mkdirSync(destDir, { recursive: true })
fs.copyFileSync(src, path.join(destDir, 'preload.cjs'))
const toolboxSrc = path.join(root, 'src', 'main', 'preload-toolbox.cjs')
fs.copyFileSync(toolboxSrc, path.join(destDir, 'preload-toolbox.cjs'))
console.log('preload copied to dist/main/preload.cjs + preload-toolbox.cjs')

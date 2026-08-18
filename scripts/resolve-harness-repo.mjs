/**
 * Resolve the sibling / configured deepseek-harness checkout.
 * @module dsh-desktop/scripts/resolve-harness-repo
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

/**
 * @returns {string} absolute path to deepseek-harness
 */
export function resolveHarnessRepo() {
  const fromEnv = process.env.DSH_DESKTOP_REPO?.trim()
  if (fromEnv) return path.resolve(fromEnv)

  const launchPath = path.join(root, 'config', 'launch.json')
  if (fs.existsSync(launchPath)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(launchPath, 'utf8'))
      if (typeof parsed.repo === 'string' && parsed.repo.trim()) {
        return path.resolve(parsed.repo.trim())
      }
    } catch {
      // fall through
    }
  }

  const sibling = path.resolve(root, '..', 'deepseek-harness')
  if (fs.existsSync(path.join(sibling, 'package.json'))) return sibling

  throw new Error(
    'deepseek-harness not found. Set DSH_DESKTOP_REPO, config/launch.json "repo", or place a checkout at ../deepseek-harness',
  )
}

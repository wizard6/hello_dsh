/**
 * Locate a deepseek-harness checkout for packaged / double-clicked desktop
 * launches when `DSH_DESKTOP_REPO` is unset — otherwise Windows falls through
 * to a global `dsh` on PATH that may predate local junction fixes.
 * @module dsh-desktop/main/resolve-repo
 */
import fs from 'node:fs'
import path from 'node:path'

/** Env var naming a deepseek-harness checkout. */
export const REPO_ENV = 'DSH_DESKTOP_REPO'

/**
 * Whether `dir` looks like a deepseek-harness checkout that can run `dsh`.
 * @param dir - candidate directory.
 */
function isHarnessCheckout(dir: string): boolean {
  return fs.existsSync(path.join(dir, 'package.json'))
    && (
      fs.existsSync(path.join(dir, 'apps', 'cli', 'lib', 'bin.js'))
      || fs.existsSync(path.join(dir, 'apps', 'cli', 'src', 'bin.ts'))
    )
}

/**
 * Read an optional `config/launch.json` next to packaged resources:
 * `{ "repo": "C:\\\\path\\\\to\\\\deepseek-harness" }`.
 * @param resourcesPath - Electron `process.resourcesPath` (or repo `resources` in tests).
 */
export function readLaunchRepo(resourcesPath: string): string | undefined {
  const launchPath = path.join(resourcesPath, 'config', 'launch.json')
  try {
    const raw = JSON.parse(fs.readFileSync(launchPath, 'utf8')) as { repo?: unknown }
    if (typeof raw.repo === 'string' && raw.repo.trim() !== '') {
      const repo = path.resolve(raw.repo.trim())
      if (isHarnessCheckout(repo)) return repo
    }
  } catch {
    // Missing or invalid launch.json is fine — other discovery paths apply.
  }
  return undefined
}

/**
 * Discover a harness checkout: env → launch.json → siblings of the executable.
 * @param options - discovery inputs.
 * @returns absolute checkout path, or `undefined` when none found.
 */
export function resolveHarnessRepo(options: {
  env?: NodeJS.ProcessEnv
  resourcesPath?: string
  execPath?: string
}): string | undefined {
  const env = options.env ?? process.env
  const fromEnv = env[REPO_ENV]?.trim()
  if (fromEnv && isHarnessCheckout(path.resolve(fromEnv))) return path.resolve(fromEnv)

  if (options.resourcesPath) {
    const fromLaunch = readLaunchRepo(options.resourcesPath)
    if (fromLaunch) return fromLaunch
  }

  const execPath = options.execPath ?? process.execPath
  const exeDir = path.dirname(execPath)
  // Packaged layout: <MY_DSH>/dsh-desktop/release/DeepSeek Harness Desktop/*.exe
  // Dev electron:     <dsh-desktop>/node_modules/electron/dist/electron.exe
  const candidates = [
    path.resolve(exeDir, '..', '..', '..', 'deepseek-harness'),
    path.resolve(exeDir, '..', '..', 'deepseek-harness'),
    path.resolve(exeDir, '..', 'deepseek-harness'),
    path.resolve(exeDir, 'deepseek-harness'),
  ]
  for (const candidate of candidates) {
    if (isHarnessCheckout(candidate)) return candidate
  }
  return undefined
}

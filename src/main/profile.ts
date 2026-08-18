/**
 * dsh home / web profile handling: locates the profile the shell supervises
 * and installs the desktop plugin family into it on first run.
 *
 * The web profile lives under `$DSH_HOME/profiles/web` (default `~/.dsh`).
 * `dsh plugin --profile web add <dir>` forwards to pnpm inside the profile and
 * initializes the profile on first use, so the desktop shell shares the user's
 * ordinary web profile — same sessions, same settings — and only adds the
 * desktop plugin rows through the `--patch` overlay.
 * @module dsh-desktop/main/profile
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnCommand } from './supervisor.js'

/** Default harness home directory name. */
const DSH_HOME_DIR = '.dsh'

/**
 * Resolve the harness home: `$DSH_HOME` (trimmed; blank treated as unset),
 * else `~/.dsh`. Mirrors `@deepseek-ai/dsh-home-paths`.
 * @param env - environment mapping.
 */
export function resolveDshHome(env: NodeJS.ProcessEnv = process.env): string {
  const explicit = env.DSH_HOME?.trim()
  return explicit ? path.resolve(explicit) : path.join(os.homedir(), DSH_HOME_DIR)
}

/** Directory of the web profile. */
export function webProfileDir(home = resolveDshHome()): string {
  return path.join(home, 'profiles', 'web')
}

/**
 * Read the bundled plugin package version from its manifest. The version is the
 * reinstall signal: the shell reinstalls the desktop plugin family whenever the
 * bundled manifest version differs from the installed one, so a plugin change
 * (new consumers, exports) reaches the profile without manual cleanup.
 * @param pluginDir - the bundled plugin package directory.
 * @returns the manifest version, or an empty string when unreadable.
 */
export function bundledPluginVersion(pluginDir: string): string {
  try {
    const manifest = JSON.parse(fs.readFileSync(path.join(pluginDir, 'package.json'), 'utf8'))
    return typeof manifest?.version === 'string' ? manifest.version : ''
  } catch {
    return ''
  }
}

/**
 * Whether the desktop plugin package is installed in the web profile at the
 * bundled version, or already linked to the bundled directory (a live
 * junction / symlink — common on this machine — is always current).
 * @param home - the harness home directory.
 * @param bundledVersion - the bundled manifest version to match.
 * @param pluginDir - bundled plugin directory; when it realpath-equals the
 *   installed package, a version string mismatch must not force a reinstall.
 * @returns true when the installed package exists and is current.
 */
export function desktopPluginInstalled(
  home = resolveDshHome(),
  bundledVersion = '',
  pluginDir?: string,
): boolean {
  const installedDir = path.join(webProfileDir(home), 'node_modules', '@dsh-desktop', 'desktop')
  const installed = path.join(installedDir, 'package.json')
  if (!fs.existsSync(installed)) return false
  if (pluginDir !== undefined) {
    try {
      if (fs.realpathSync(installedDir) === fs.realpathSync(pluginDir)) return true
    } catch {
      // Broken link — fall through to the version check / reinstall.
    }
  }
  try {
    const manifest = JSON.parse(fs.readFileSync(installed, 'utf8'))
    return typeof manifest?.version === 'string' && manifest.version === bundledVersion
  } catch {
    return false
  }
}

export interface EnsurePluginOptions {
  command: string
  launcherArgs: string[]
  cwd?: string
  env?: NodeJS.ProcessEnv
  pluginDir: string
  log: (message: string) => void
}

/**
 * Install the desktop plugin package into the web profile when missing or
 * outdated (bundled version differs from the installed one).
 * Idempotent; resolves when the plugin is present at the current version
 * (already or just installed).
 *
 * Primary path is the official `dsh plugin --profile web add <dir>` (forwards
 * to pnpm inside the profile, initializing it on first use). When that fails
 * and the profile already exists — e.g. pnpm is not installed — falls back to
 * `npm install <dir>` inside the profile directory, which is equivalent for
 * the Loader (bare names resolve from the profile's node_modules either way).
 */
export async function ensureDesktopPlugin(options: EnsurePluginOptions): Promise<void> {
  const bundledVersion = bundledPluginVersion(options.pluginDir)
  if (desktopPluginInstalled(undefined, bundledVersion, options.pluginDir)) return
  options.log(`installing desktop plugin into web profile: ${options.pluginDir}`)
  const profile = webProfileDir()
  const addArgs = [...options.launcherArgs, 'plugin', '--profile', 'web', 'add', options.pluginDir]
  const pnpmCode = await runChild(options.command, addArgs, options, (line) => options.log(line))
  if (pnpmCode === 0) {
    options.log('desktop plugin installed')
    return
  }
  if (!fs.existsSync(profile)) {
    throw new Error(
      `failed to install desktop plugin: the web profile does not exist and ` +
      `the pnpm-based installer failed (exit ${String(pnpmCode)}). Install pnpm, or run ` +
      '`dsh --profile web` once to initialize the profile, then retry.',
    )
  }
  options.log('pnpm install failed; falling back to npm install inside the profile')
  const npmCode = await runChild('npm', ['install', '--no-save', '--no-audit', '--no-fund', options.pluginDir], {
    ...options,
    cwd: profile,
  }, (line) => options.log(line))
  if (npmCode === 0) {
    options.log('desktop plugin installed (npm fallback)')
    return
  }
  // A live junction from a previous install is enough to boot. Do not abort
  // the shell because pnpm/npm could not rewrite a locked Windows reparse point.
  if (desktopPluginInstalled(undefined, bundledVersion, options.pluginDir)
    || fs.existsSync(path.join(profile, 'node_modules', '@dsh-desktop', 'desktop', 'package.json'))) {
    options.log(
      `desktop plugin already present; ignoring installer failure (pnpm exit ${String(pnpmCode)}, npm exit ${String(npmCode)})`,
    )
    return
  }
  throw new Error(`failed to install desktop plugin (pnpm exit ${String(pnpmCode)}, npm exit ${String(npmCode)})`)
}

/** Run a child and resolve its exit code, streaming its stdout through the log. */
async function runChild(
  command: string,
  args: string[],
  options: { cwd?: string; env?: NodeJS.ProcessEnv },
  onLine: (line: string) => void,
): Promise<number> {
  const child = spawnCommand(command, args, {
    cwd: options.cwd,
    env: { ...process.env, ...options.env },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  let stderr = ''
  child.stderr?.on('data', (chunk: Buffer) => {
    stderr += chunk.toString('utf8')
  })
  child.stdout?.on('data', (chunk: Buffer) => {
    for (const line of chunk.toString('utf8').split(/\r?\n/)) if (line.trim()) onLine(line)
  })
  return await new Promise<number>((resolve) => {
    child.on('error', () => resolve(-1))
    child.on('exit', (code) => resolve(code ?? -1))
  }).finally(() => {
    if (stderr) onLine(stderr.trimEnd())
  })
}

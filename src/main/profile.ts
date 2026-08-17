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

/** Whether the desktop plugin package is already installed in the web profile. */
export function desktopPluginInstalled(home = resolveDshHome()): boolean {
  return fs.existsSync(path.join(webProfileDir(home), 'node_modules', '@dsh-desktop', 'desktop'))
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
 * Install the desktop plugin package into the web profile if missing.
 * Idempotent; resolves when the plugin is present (already or just installed).
 *
 * Primary path is the official `dsh plugin --profile web add <dir>` (forwards
 * to pnpm inside the profile, initializing it on first use). When that fails
 * and the profile already exists — e.g. pnpm is not installed — falls back to
 * `npm install <dir>` inside the profile directory, which is equivalent for
 * the Loader (bare names resolve from the profile's node_modules either way).
 */
export async function ensureDesktopPlugin(options: EnsurePluginOptions): Promise<void> {
  if (desktopPluginInstalled()) return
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
  if (npmCode !== 0) {
    throw new Error(`failed to install desktop plugin (pnpm exit ${String(pnpmCode)}, npm exit ${String(npmCode)})`)
  }
  options.log('desktop plugin installed (npm fallback)')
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

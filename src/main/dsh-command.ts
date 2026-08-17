/**
 * Resolve which command runs the dsh CLI, in resolution order:
 *   1. DSH_DESKTOP_DSH_BIN — explicit path to the dsh executable.
 *   2. A deepseek-harness checkout from {@link resolveHarnessRepo}
 *      (`DSH_DESKTOP_REPO`, packaged `config/launch.json`, or a sibling tree);
 *      prefers built `apps/cli/lib/bin.js`, else the tsx source entry.
 *   3. `dsh` on PATH — last resort only when no local checkout is discoverable.
 * @module dsh-desktop/main/dsh-command
 */
import fs from 'node:fs'
import path from 'node:path'
import { resolveHarnessRepo, REPO_ENV } from './resolve-repo.js'
import { resolveNodeExecutable } from './resolve-node.js'

export interface DshCommand {
  /** The executable to spawn. */
  command: string
  /** Launcher-level arguments preceding the `dsh` command word (empty for the dsh binary itself). */
  args: string[]
  /** Working directory, when the command only makes sense from a specific root. */
  cwd?: string
}

/** Env var naming an explicit dsh executable. */
export const DSH_BIN_ENV = 'DSH_DESKTOP_DSH_BIN'
export { REPO_ENV }

/**
 * @param env - environment mapping (tests stub it).
 * @param resourcesPath - Electron resources dir for packaged `launch.json`.
 * @returns the resolved command.
 */
export function resolveDshCommand(
  env: NodeJS.ProcessEnv = process.env,
  resourcesPath: string = process.resourcesPath,
): DshCommand {
  const bin = env[DSH_BIN_ENV]?.trim()
  if (bin) return { command: bin, args: [] }

  const repo = resolveHarnessRepo({ env, resourcesPath, execPath: process.execPath })
  if (repo) {
    // Pin the env so child tooling and diagnostics see the same checkout.
    env[REPO_ENV] = repo
    const node = resolveNodeExecutable(env)
    const built = path.join(repo, 'apps', 'cli', 'lib', 'bin.js')
    if (fs.existsSync(built)) {
      return { command: node, args: [built], cwd: repo }
    }
    return {
      command: node,
      args: ['--import', 'tsx/esm', path.join(repo, 'apps', 'cli', 'src', 'bin.ts')],
      cwd: repo,
    }
  }
  return { command: 'dsh', args: [] }
}

/**
 * Quote an argument for Windows cmd when it contains characters cmd would
 * interpret; other platforms pass arguments as arrays (no quoting needed).
 * @param arg - raw argument.
 * @returns the quoted form.
 */
export function quoteArg(arg: string): string {
  return /[\s"&|<>^()%!]/.test(arg) ? `"${arg.replace(/"/g, '\\"')}"` : arg
}

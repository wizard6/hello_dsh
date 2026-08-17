/**
 * Resolve the Node.js executable used to launch the harness CLI from the
 * Electron shell. Electron's own `process.execPath` is the shell binary and
 * must not run `apps/cli/lib/bin.js`; GUI-launched apps also often see a PATH
 * that does not include nvm shims the way an interactive shell does.
 * @module dsh-desktop/main/resolve-node
 */
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'

/**
 * @param env - environment mapping (tests stub it).
 * @returns absolute path to `node`, or the bare name `"node"` as a last resort.
 */
export function resolveNodeExecutable(env: NodeJS.ProcessEnv = process.env): string {
  const fromEnv = env.DSH_DESKTOP_NODE?.trim()
  if (fromEnv && fs.existsSync(fromEnv)) return path.resolve(fromEnv)

  const pathEnv = env.Path ?? env.PATH ?? ''
  for (const dir of pathEnv.split(path.delimiter)) {
    if (!dir) continue
    const candidate = path.join(dir, process.platform === 'win32' ? 'node.exe' : 'node')
    if (fs.existsSync(candidate)) return candidate
  }

  try {
    if (process.platform === 'win32') {
      const found = execFileSync('where.exe', ['node'], {
        encoding: 'utf8',
        env,
        windowsHide: true,
      })
        .trim()
        .split(/\r?\n/)[0]
      if (found && fs.existsSync(found)) return found
    } else {
      const found = execFileSync('which', ['node'], { encoding: 'utf8', env }).trim()
      if (found && fs.existsSync(found)) return found
    }
  } catch {
    // Fall through to the bare name; spawn will surface ENOENT.
  }

  return 'node'
}

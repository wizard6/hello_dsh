/**
 * dsh host supervisor: spawns the web profile, waits for the readiness URL
 * line (`dsh web: http://127.0.0.1:<port>`), and tears the child tree down on
 * stop. The URL line is the official supervisor readiness signal, so `--port 0`
 * lets the OS pick a free port and the supervisor learns it from stdout.
 * @module dsh-desktop/main/supervisor
 */
import { spawn, type ChildProcess } from 'node:child_process'
import { spawnSync } from 'node:child_process'
import { EventEmitter } from 'node:events'
import { quoteArg } from './dsh-command.js'

/** The readiness line the web runtime prints after the /api route is mounted. */
const URL_LINE = /dsh web: (http:\/\/127\.0\.0\.1:\d+)/

export interface SupervisorOptions {
  command: string
  launcherArgs: string[]
  cwd?: string
  env: NodeJS.ProcessEnv
  overlayPath: string
  bridgePort: number
  maxRestarts?: number
  log: (message: string) => void
}

export interface SupervisorEvents {
  /** Emitted once the web server printed its URL. */
  url: (url: string) => void
  /** Emitted when the child exits unexpectedly (not during stop). */
  exit: (code: number | null, signal: NodeJS.Signals | null) => void
  /** Emitted when the child produced stderr worth surfacing. */
  stderr: (tail: string) => void
}

/**
 * Spawn a command cross-platform.
 *
 * On Windows, prefer argv spawn for `.exe` / bare `node` so stdout stays
 * attached to the real child (shell:true wraps cmd.exe, drops timely URL
 * lines, and often leaves the shell with no visible harness child). Keep
 * `shell: true` only for `.cmd` / `.bat` shims such as `dsh.cmd` or `pnpm.cmd`.
 */
export function spawnCommand(
  command: string,
  args: string[],
  options: { cwd?: string; env?: NodeJS.ProcessEnv; stdio?: Array<'ignore' | 'pipe'> },
): ChildProcess {
  if (process.platform === 'win32') {
    const needsShell = /\.(cmd|bat)$/i.test(command)
      || (!command.includes('\\') && !command.includes('/') && !/\.exe$/i.test(command)
        && command.toLowerCase() !== 'node')
    if (needsShell) {
      const line = [command, ...args].map(quoteArg).join(' ')
      return spawn(line, { shell: true, windowsHide: true, ...options })
    }
    return spawn(command, args, { windowsHide: true, ...options })
  }
  return spawn(command, args, options)
}

export class DshSupervisor extends EventEmitter {
  private child: ChildProcess | null = null
  private stopping = false
  private restarts = 0
  private stderrTail: string[] = []
  private readonly maxRestarts: number

  constructor(private readonly options: SupervisorOptions) {
    super()
    this.maxRestarts = options.maxRestarts ?? 3
  }

  /** The dsh child process, once started. */
  get process(): ChildProcess | null {
    return this.child
  }

  private buildArgs(): string[] {
    return [
      ...this.options.launcherArgs,
      '--profile', 'web',
      '--patch', this.options.overlayPath,
      '--port', '0',
    ]
  }

  private buildEnv(): NodeJS.ProcessEnv {
    return {
      ...this.options.env,
      DSH_DESKTOP_BRIDGE_HOST: '127.0.0.1',
      DSH_DESKTOP_BRIDGE_PORT: String(this.options.bridgePort),
    }
  }

  /** Start the child; resolves once the URL line appears or rejects on boot failure. */
  start(): Promise<string> {
    return new Promise((resolve, reject) => {
      this.options.log(
        `spawning: ${this.options.command} ${this.buildArgs().join(' ')}`
        + (this.options.cwd ? ` (cwd: ${this.options.cwd})` : ''),
      )
      const child = spawnCommand(this.options.command, this.buildArgs(), {
        cwd: this.options.cwd,
        env: this.buildEnv(),
        stdio: ['ignore', 'pipe', 'pipe'],
      })
      this.child = child
      this.stderrTail = []
      this.stopping = false
      let urlPromiseResolved = false
      let stdoutBuf = ''
      const bootTimeoutMs = 120_000
      const bootTimer = setTimeout(() => {
        if (urlPromiseResolved) return
        urlPromiseResolved = true
        try {
          child.kill('SIGTERM')
        } catch {
          // Already gone.
        }
        reject(new Error(
          `dsh did not print its readiness URL within ${String(bootTimeoutMs / 1000)}s.\n`
          + `command: ${this.options.command} ${this.buildArgs().join(' ')}\n`
          + `stderr:\n${this.stderr.slice(-1500)}`,
        ))
      }, bootTimeoutMs)

      const settle = (fn: () => void): void => {
        clearTimeout(bootTimer)
        fn()
      }

      const onStdout = (chunk: Buffer): void => {
        // Accumulate: the readiness line may land across TCP/stdio chunk boundaries.
        stdoutBuf += chunk.toString('utf8')
        if (stdoutBuf.length > 8_000) stdoutBuf = stdoutBuf.slice(-4_000)
        const match = URL_LINE.exec(stdoutBuf)
        if (match && !urlPromiseResolved) {
          urlPromiseResolved = true
          settle(() => {
            this.emit('url', match[1])
            resolve(match[1])
          })
        }
      }
      const onStderr = (chunk: Buffer): void => {
        const text = chunk.toString('utf8')
        this.stderrTail.push(...text.split(/\r?\n/))
        if (this.stderrTail.length > 60) this.stderrTail = this.stderrTail.slice(-60)
      }
      child.stdout?.on('data', onStdout)
      child.stderr?.on('data', onStderr)

      child.on('error', (error) => {
        if (!urlPromiseResolved) {
          urlPromiseResolved = true
          settle(() => reject(error))
        }
      })

      child.on('exit', (code, signal) => {
        child.stdout?.removeListener('data', onStdout)
        child.stderr?.removeListener('data', onStderr)
        this.child = null
        if (!urlPromiseResolved) {
          urlPromiseResolved = true
          settle(() => reject(new Error(
            `dsh exited before printing its URL (code ${String(code)}, signal ${String(signal)})`,
          )))
          return
        }
        if (!this.stopping && this.restarts < this.maxRestarts) {
          this.restarts += 1
          this.options.log(`dsh exited (code ${String(code)}), restarting (${this.restarts}/${this.maxRestarts})`)
          void this.start()
          return
        }
        this.emit('exit', code, signal)
      })
    })
  }

  /** The captured stderr tail, for diagnostics. */
  get stderr(): string {
    return this.stderrTail.join('\n')
  }

  /** Gracefully stop the child tree: SIGTERM, then force-kill the tree on Windows. */
  async stop(): Promise<void> {
    this.stopping = true
    const child = this.child
    if (!child || child.exitCode !== null) return
    const exited = new Promise<void>((resolve) => child.once('exit', () => resolve()))
    child.kill('SIGTERM')
    const timedOut = await Promise.race([
      exited.then(() => false),
      new Promise<boolean>((resolve) => setTimeout(() => resolve(true), 3000)),
    ])
    if (timedOut && process.platform === 'win32' && child.pid !== undefined) {
      // Windows SIGTERM is TerminateProcess on the direct child only; the dsh
      // tree includes spawned tools (shell, picker), so kill the whole tree.
      try {
        spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' })
      } catch {
        // The child may already be gone; nothing left to do.
      }
    }
  }
}

/**
 * File-backed toolbox provider: tool definitions as JSON files in a global
 * directory and an optional per-project directory (project wins per name),
 * executed through the `ctx.shell` capability. Model-facing consumers read
 * `ctx.toolbox`; this class is the concrete service the profile mounts.
 *
 * @module @deepseek-ai/dsh-toolbox-local
 */

import { Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import type { ResolvedToolboxTool, ToolboxListOptions, ToolboxRunRequest, ToolboxRunResult, ToolboxScope, ToolboxTool } from '@deepseek-ai/dsh-toolbox'
import { ToolboxService } from '@deepseek-ai/dsh-toolbox'
// Registers the `Context.shell` merge and its request/result types.
import type {} from '@deepseek-ai/dsh-shell'
import { deleteToolFile, invocation, mergedList, programOnPath, resolveArgs, scopeDir, validateTool, writeToolFile } from './store.ts'

/** Provider configuration: storage roots plus the default run timeout. */
export interface Config {
  /** The global toolbox directory (deployment choice, e.g. `$DSH_HOME/toolbox`). */
  globalDir: string
  /** Project-relative toolbox directory name, resolved under a workspace root. */
  projectRelDir: string
  /** Default per-run timeout in milliseconds. */
  defaultTimeoutMs: number
}

/** Schemastery configuration for the file-backed toolbox provider. */
export const Config: z<Config> = z.object({
  globalDir: z.string().required(),
  projectRelDir: z.string().default('.dsh/toolbox'),
  defaultTimeoutMs: z.number().step(1).min(1).default(30000),
})

/** A domain-failure result: the tool never started, so exit facts stay null. */
function failed(name: string, error: string): ToolboxRunResult {
  return { name, ok: false, exitCode: null, stdout: '', stderr: '', timedOut: false, error }
}

/** Check a tool's declared prerequisites and report the first missing one. */
function checkRequires(tool: ToolboxTool): string | undefined {
  const requires = tool.requires
  if (requires === undefined) return undefined
  for (const program of requires.programs ?? []) {
    if (!programOnPath(program)) return `required program ${JSON.stringify(program)} not found on PATH`
  }
  for (const key of requires.env ?? []) {
    if (process.env[key] === undefined || process.env[key] === '') return `required environment variable ${JSON.stringify(key)} is unset`
  }
  for (const key of requires.secrets ?? []) {
    if (process.env[key] === undefined || process.env[key] === '') return `required secret ${JSON.stringify(key)} is unset`
  }
  return undefined
}

/** The file-backed toolbox service, mounted as `ctx.toolbox`. */
export class ToolboxLocalService extends ToolboxService {
  static inject = ['shell']
  /** Loader reads `plugin.Config` off the class; a module-level export is not applied. */
  static Config = Config

  private readonly globalDir: string
  private readonly projectRelDir: string
  private readonly defaultTimeoutMs: number

  constructor(ctx: Context, config: Config) {
    super(ctx)
    this.globalDir = config.globalDir
    this.projectRelDir = config.projectRelDir ?? '.dsh/toolbox'
    this.defaultTimeoutMs = config.defaultTimeoutMs ?? 30000
  }

  override async list(options?: ToolboxListOptions): Promise<ResolvedToolboxTool[]> {
    return mergedList(this.globalDir, this.projectRelDir, options?.workspaceRoot)
  }

  override async get(name: string, options?: ToolboxListOptions): Promise<ResolvedToolboxTool | undefined> {
    return (await this.list(options)).find(tool => tool.name === name)
  }

  override async upsert(tool: ToolboxTool, scope: ToolboxScope, options?: ToolboxListOptions): Promise<void> {
    const problem = validateTool(tool)
    if (problem !== null) throw new Error(`invalid tool: ${problem}`)
    const dir = scopeDir(this.globalDir, this.projectRelDir, scope, options?.workspaceRoot)
    if (dir === null) throw new Error('upsert: project scope requires a workspace root')
    await writeToolFile(dir, tool)
  }

  override async remove(name: string, scope: ToolboxScope, options?: ToolboxListOptions): Promise<void> {
    const dir = scopeDir(this.globalDir, this.projectRelDir, scope, options?.workspaceRoot)
    if (dir === null) throw new Error('remove: project scope requires a workspace root')
    await deleteToolFile(dir, name)
  }

  override async run(request: ToolboxRunRequest, options?: ToolboxListOptions): Promise<ToolboxRunResult> {
    const tool = await this.get(request.name, options)
    if (tool === undefined) return failed(request.name, `tool ${JSON.stringify(request.name)} not found`)

    const { values, error: argError } = resolveArgs(tool, request.args ?? {})
    if (argError !== undefined) return failed(request.name, argError)

    const available = await this.list(options)
    const missing = (tool.dependsOn ?? []).filter(dep => !available.some(t => t.name === dep))
    if (missing.length > 0) return failed(request.name, `missing dependent tools: ${missing.join(', ')}`)

    const requireError = checkRequires(tool)
    if (requireError !== undefined) return failed(request.name, requireError)

    const { command, stdin } = invocation(tool, values)
    const unrestricted = request.unrestricted === true || tool.config?.unrestricted === true
    const shellResult = await this.ctx.shell.run(this.ctx.shell.resolve({
      command,
      ...(request.cwd ?? tool.config?.cwd) !== undefined ? { workdir: request.cwd ?? tool.config?.cwd } : {},
      ...(request.timeoutMs ?? tool.config?.timeoutMs ?? this.defaultTimeoutMs) !== undefined
        ? { timeoutMs: request.timeoutMs ?? tool.config?.timeoutMs ?? this.defaultTimeoutMs }
        : {},
      ...(tool.config?.env !== undefined ? { env: tool.config.env } : {}),
      ...(stdin !== undefined ? { stdin } : {}),
      ...(request.signal !== undefined ? { signal: request.signal } : {}),
      ...(unrestricted
        ? { sandboxPolicy: { mode: 'danger-full-access', workspaceRoot: options?.workspaceRoot ?? process.cwd() } }
        : {}),
    }))

    return {
      name: request.name,
      ok: shellResult.exitCode === 0,
      exitCode: shellResult.exitCode,
      stdout: shellResult.stdout.text,
      stderr: shellResult.stderr.text,
      timedOut: shellResult.timedOut,
    }
  }
}

export default ToolboxLocalService

export { listDir, programOnPath, validateTool } from './store.ts'

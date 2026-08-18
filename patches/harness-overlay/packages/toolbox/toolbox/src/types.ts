/**
 * Pure types of the toolbox domain: the tool definition, the run request and
 * result, and the storage-scope vocabulary. This module is free of runtime
 * imports so host and browser consumers can import it directly.
 *
 * @module @deepseek-ai/dsh-toolbox/types
 */

/** Where a tool lives. Project-scoped tools resolve against a workspace root. */
export type ToolboxScope = 'global' | 'project'

/** The interpreter a script targets; `auto` means the shell executor's own dialect. */
export type ToolboxInterpreter = 'auto' | 'bash' | 'pwsh' | 'python' | 'node'

/** One named parameter referenced by a tool's command template. */
export interface ToolboxParameter {
  type: 'string' | 'number' | 'boolean'
  /** Whether the parameter must be supplied (no default). */
  required?: boolean
  /** Value used when the caller omits the parameter. */
  default?: string | number | boolean
  description?: string
}

/** Declared runtime prerequisites, checked before a run. */
export interface ToolboxRequires {
  /** Executable names that must be found on PATH. */
  programs?: string[]
  /** Environment variable names that must be present. */
  env?: string[]
  /** Credential-reference names that must resolve. */
  secrets?: string[]
}

/** Per-tool execution defaults; callers override them per run. */
export interface ToolboxExecutionConfig {
  /** Default working directory; the caller's cwd wins when omitted. */
  cwd?: string
  /** Default per-run timeout in milliseconds. */
  timeoutMs?: number
  /** Extra environment variables merged into the shell call. */
  env?: Record<string, string>
  /**
   * When true, the provider runs this tool without sandbox confinement.
   * Required for GUI actions such as opening Explorer outside the workspace.
   */
  unrestricted?: boolean
}

/**
 * The canonical toolbox tool definition. Exactly one of `command` or `script`
 * must be present: `command` is a single shell command template with `{name}`
 * placeholders, while `script` is a multi-line body run through `interpreter`.
 */
export interface ToolboxTool {
  /** Unique id; also the storage filename. */
  name: string
  /** What the tool does, for both the model and the UI. */
  description: string
  /** Single command template, or undefined when `script` is present. */
  command?: string
  /** Multi-line script body, or undefined when `command` is present. */
  script?: string
  /** Interpreter for a script body; defaults to the shell executor's dialect. */
  interpreter?: ToolboxInterpreter
  /** Named parameters referenced by the command/script template. */
  parameters?: Record<string, ToolboxParameter>
  /** Runtime prerequisites checked before a run. */
  requires?: ToolboxRequires
  /** Names of other tools this one composes; validated to exist. */
  dependsOn?: string[]
  /** Per-tool execution defaults. */
  config?: ToolboxExecutionConfig
}

/** A tool with its resolved storage scope (project wins over global). */
export interface ResolvedToolboxTool extends ToolboxTool {
  scope: ToolboxScope
}

/** Options selecting which scopes a read or run resolves against. */
export interface ToolboxListOptions {
  /** Workspace root resolving the project scope; omitted resolves global only. */
  workspaceRoot?: string
}

/** A run request against a named tool. */
export interface ToolboxRunRequest {
  name: string
  /** Parameter values; a missing required parameter fails before execution. */
  args?: Record<string, string | number | boolean>
  /** Override working directory. */
  cwd?: string
  /** Override timeout in milliseconds. */
  timeoutMs?: number
  /** Cancellation signal for the underlying shell call. */
  signal?: AbortSignal
  /**
   * When true, this run skips sandbox confinement (desktop UI user gesture).
   * A tool may also opt in via {@link ToolboxExecutionConfig.unrestricted}.
   */
  unrestricted?: boolean
}

/** The outcome of one run. */
export interface ToolboxRunResult {
  name: string
  /** True when the process started and exited 0. */
  ok: boolean
  exitCode: number | null
  stdout: string
  stderr: string
  /** True when the process was killed by the timeout. */
  timedOut: boolean
  /** Human-readable reason when the tool could not be resolved or started. */
  error?: string
}

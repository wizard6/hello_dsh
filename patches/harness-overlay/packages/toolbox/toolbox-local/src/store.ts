/**
 * Pure storage and validation helpers for the file-backed toolbox provider:
 * JSON round-trips for tool definitions, the merge of global and project
 * scopes, and the parameter-substitution rules. No Cordis imports, so the
 * whole module is directly unit-testable.
 *
 * @module @deepseek-ai/dsh-toolbox-local/store
 */

import { statSync } from 'node:fs'
import { mkdir, readdir, readFile, unlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { ResolvedToolboxTool, ToolboxInterpreter, ToolboxScope, ToolboxTool } from '@deepseek-ai/dsh-toolbox'

/** Legal tool ids: the id is also the storage filename. */
export const TOOL_NAME_PATTERN = /^[a-zA-Z0-9][a-zA-Z0-9._-]*$/

/** Interpreter wrapper for a script body run through stdin. */
const STDIN_WRAPPERS: Record<Exclude<ToolboxInterpreter, 'auto'>, { command: string; stdin: boolean }> = {
  bash: { command: 'bash', stdin: true },
  pwsh: { command: 'pwsh -Command -', stdin: true },
  python: { command: 'python -', stdin: true },
  node: { command: 'node -', stdin: true },
}

/**
 * Validate a tool definition and return a human-readable problem, or null when
 * it is sound.
 * @param tool - the candidate definition.
 * @returns the first violation, or null.
 */
export function validateTool(tool: ToolboxTool): string | null {
  if (typeof tool.name !== 'string' || !TOOL_NAME_PATTERN.test(tool.name)) {
    return `tool name must match ${TOOL_NAME_PATTERN.source}`
  }
  if (typeof tool.description !== 'string' || tool.description.trim().length === 0) {
    return 'tool description must be a non-empty string'
  }
  const hasCommand = typeof tool.command === 'string' && tool.command.trim().length > 0
  const hasScript = typeof tool.script === 'string' && tool.script.trim().length > 0
  if (hasCommand === hasScript) {
    return 'exactly one of `command` or `script` must be set'
  }
  for (const [name, param] of Object.entries(tool.parameters ?? {})) {
    if (!['string', 'number', 'boolean'].includes(param?.type)) {
      return `parameter ${JSON.stringify(name)} has an unknown type`
    }
  }
  for (const dep of tool.dependsOn ?? []) {
    if (typeof dep !== 'string' || dep.length === 0) return 'dependsOn entries must be non-empty strings'
  }
  return null
}

/**
 * Resolve the effective argument values for a run: defaults fill omitted
 * optional parameters, and a missing required parameter is an error.
 * @param tool - the tool being run.
 * @param args - the caller-supplied values.
 * @returns the coerced string values, or an error.
 */
export function resolveArgs(tool: ToolboxTool, args: Record<string, string | number | boolean>): { values: Record<string, string>; error?: string } {
  const values: Record<string, string> = {}
  for (const [name, param] of Object.entries(tool.parameters ?? {})) {
    const supplied = args[name]
    if (supplied !== undefined) {
      values[name] = String(supplied)
    } else if (param.default !== undefined) {
      values[name] = String(param.default)
    } else if (param.required === true) {
      return { values, error: `missing required parameter ${JSON.stringify(name)}` }
    }
  }
  return { values }
}

/**
 * Substitute declared `{name}` placeholders in a command or script template.
 * Undeclared placeholders are left verbatim so shell syntax is never mangled.
 * @param template - the command or script body.
 * @param values - resolved parameter values keyed by name.
 * @returns the substituted template.
 */
export function substitute(template: string, values: Record<string, string>): string {
  return template.replace(/\{([a-zA-Z0-9._-]+)\}/g, (whole, name: string) => {
    const value = values[name]
    return value !== undefined ? value : whole
  })
}

/**
 * Build the shell invocation for a tool: the command string plus an optional
 * stdin body. A `command` template runs as-is; a `script` runs through its
 * interpreter (the shell dialect for `auto`, else an explicit interpreter fed
 * the body on stdin).
 * @param tool - the tool being run.
 * @param values - resolved parameter values.
 * @returns the shell command and, when the interpreter reads stdin, the body.
 */
export function invocation(tool: ToolboxTool, values: Record<string, string>): { command: string; stdin?: string } {
  if (tool.command !== undefined) {
    return { command: substitute(tool.command, values) }
  }
  const body = substitute(tool.script ?? '', values)
  const interpreter = tool.interpreter ?? 'auto'
  if (interpreter === 'auto') return { command: body }
  return { command: STDIN_WRAPPERS[interpreter].command, stdin: body }
}

/**
 * Resolve the directory for one scope, or null when a project scope is
 * requested without a workspace root (nothing to read).
 * @param globalDir - the global toolbox directory.
 * @param projectRelDir - project-relative toolbox directory name.
 * @param scope - the requested scope.
 * @param workspaceRoot - the project root for `project` scope.
 * @returns the directory, or null.
 */
export function scopeDir(globalDir: string, projectRelDir: string, scope: ToolboxScope, workspaceRoot?: string): string | null {
  if (scope === 'global') return globalDir
  if (typeof workspaceRoot !== 'string' || workspaceRoot.length === 0) return null
  if (typeof projectRelDir !== 'string' || projectRelDir.length === 0) return null
  return join(workspaceRoot, projectRelDir)
}

/** Read one tool definition file, or undefined when it does not exist or is malformed. */
async function readToolFile(dir: string, name: string): Promise<ToolboxTool | undefined> {
  let text: string
  try {
    text = await readFile(join(dir, `${name}.json`), 'utf8')
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined
    throw error
  }
  try {
    return JSON.parse(text) as ToolboxTool
  } catch {
    // A malformed user-editable definition is skipped, never fatal: one bad
    // entry must not hide the rest of the library.
    return undefined
  }
}

/**
 * List every tool definition in a directory, silently skipping unreadable or
 * malformed files so one bad entry never hides the rest of the library.
 * @param dir - the directory to scan.
 * @returns the parsed tools (in name order).
 */
export async function listDir(dir: string): Promise<ToolboxTool[]> {
  let entries: string[]
  try {
    entries = await readdir(dir)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []
    throw error
  }
  const tools: ToolboxTool[] = []
  for (const entry of entries) {
    if (!entry.endsWith('.json')) continue
    const name = entry.slice(0, -'.json'.length)
    if (!TOOL_NAME_PATTERN.test(name)) continue
    const tool = await readToolFile(dir, name)
    if (tool === undefined) continue
    const problem = validateTool(tool)
    if (problem === null) tools.push({ ...tool, name })
  }
  return tools.sort((a, b) => a.name.localeCompare(b.name))
}

/**
 * Merge global and project scopes, project winning per name, and tag each tool
 * with its resolved scope.
 * @param globalDir - the global toolbox directory.
 * @param projectRelDir - project-relative toolbox directory name.
 * @param workspaceRoot - the project root (omitted = global only).
 * @returns the merged, scope-tagged list.
 */
export async function mergedList(globalDir: string, projectRelDir: string, workspaceRoot?: string): Promise<ResolvedToolboxTool[]> {
  const byName = new Map<string, ResolvedToolboxTool>()
  for (const tool of await listDir(globalDir)) byName.set(tool.name, { ...tool, scope: 'global' })
  if (typeof workspaceRoot === 'string' && workspaceRoot.length > 0
    && typeof projectRelDir === 'string' && projectRelDir.length > 0) {
    for (const tool of await listDir(join(workspaceRoot, projectRelDir))) byName.set(tool.name, { ...tool, scope: 'project' })
  }
  return [...byName.values()].sort((a, b) => a.name.localeCompare(b.name))
}

/** Write one tool definition file, creating the directory as needed. */
export async function writeToolFile(dir: string, tool: ToolboxTool): Promise<void> {
  await mkdir(dir, { recursive: true })
  await writeFile(join(dir, `${tool.name}.json`), `${JSON.stringify(tool, null, 2)}\n`, 'utf8')
}

/** Delete one tool definition file; a missing file is a no-op. */
export async function deleteToolFile(dir: string, name: string): Promise<void> {
  try {
    await unlink(join(dir, `${name}.json`))
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
  }
}

/** Whether a program name exists on PATH (no process spawn). */
export function programOnPath(program: string, env: NodeJS.ProcessEnv = process.env): boolean {
  const path = env.PATH ?? env.Path ?? ''
  const sep = process.platform === 'win32' ? ';' : ':'
  const exts = process.platform === 'win32' ? ['', '.exe', '.cmd', '.bat'] : ['']
  for (const dir of path.split(sep)) {
    for (const ext of exts) {
      try {
        if (statSync(join(dir, program + ext)).isFile()) return true
      } catch {
        /* keep scanning */
      }
    }
  }
  return false
}

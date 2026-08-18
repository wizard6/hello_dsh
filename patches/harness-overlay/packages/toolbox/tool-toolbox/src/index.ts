/**
 * Model-facing toolbox tools over the `ctx.toolbox` capability: the agent can
 * list, run, and self-maintain a library of reusable commands and scripts, so
 * a recurring task becomes a stored tool instead of re-generated code.
 *
 * Tool definitions are JSON-safe objects; the provider owns validation and the
 * project scope resolves from the calling session's workspace.
 *
 * @module @deepseek-ai/dsh-tool-toolbox
 */

import type { Context } from '@deepseek-ai/cordis'
import { defineTool } from '@deepseek-ai/dsh-tools'
import type { ToolboxExecutionConfig, ToolboxInterpreter, ToolboxListOptions, ToolboxParameter, ToolboxRequires, ToolboxScope, ToolboxTool } from '@deepseek-ai/dsh-toolbox'
import type {} from '@deepseek-ai/dsh-toolbox' // registers the `Context.toolbox` merge

export const name = 'tool-toolbox'
export const inject = ['tools', 'toolbox']

/** The project scope resolves from the calling agent's session workspace. */
function workspaceRoot(exec: { agent?: { session: { header: { cwd?: string } } } }): string | undefined {
  return exec.agent?.session.header.cwd
}

/** Build the scope options, omitting an absent workspace under exactOptionalPropertyTypes. */
function options(exec: { agent?: { session: { header: { cwd?: string } } } }): ToolboxListOptions {
  const cwd = workspaceRoot(exec)
  return cwd === undefined ? {} : { workspaceRoot: cwd }
}

/** Convert the model-facing parameter list into the provider's name-keyed map. */
function toParameters(list?: { name: string; type: string; required?: boolean; default?: string | number | boolean; description?: string }[]): Record<string, ToolboxParameter> | undefined {
  if (list === undefined || list.length === 0) return undefined
  const parameters: Record<string, ToolboxParameter> = {}
  for (const entry of list) {
    parameters[entry.name] = {
      type: entry.type as ToolboxParameter['type'],
      ...(entry.required === true ? { required: true } : {}),
      ...(entry.default !== undefined ? { default: entry.default } : {}),
      ...(entry.description !== undefined ? { description: entry.description } : {}),
    }
  }
  return parameters
}

/** Convert the model-facing add/update payload into a canonical tool definition. */
function toTool(raw: {
  name: string
  description: string
  command?: string
  script?: string
  interpreter?: string
  parameters?: { name: string; type: string; required?: boolean; default?: string | number | boolean; description?: string }[]
  requires?: ToolboxRequires
  dependsOn?: string[]
  config?: ToolboxExecutionConfig
}): ToolboxTool {
  const parameters = toParameters(raw.parameters)
  return {
    name: raw.name,
    description: raw.description,
    ...(raw.command !== undefined && raw.command !== '' ? { command: raw.command } : {}),
    ...(raw.script !== undefined && raw.script !== '' ? { script: raw.script } : {}),
    ...(raw.interpreter !== undefined ? { interpreter: raw.interpreter as ToolboxInterpreter } : {}),
    ...(parameters !== undefined ? { parameters } : {}),
    ...(raw.requires !== undefined ? { requires: raw.requires } : {}),
    ...(raw.dependsOn !== undefined ? { dependsOn: raw.dependsOn } : {}),
    ...(raw.config !== undefined ? { config: raw.config } : {}),
  }
}

/** The model-facing add/update payload, after schema validation. */
type WriteToolArgs = {
  name: string
  description: string
  command?: string
  script?: string
  interpreter?: string
  parameters?: { name: string; type: string; required?: boolean; default?: string | number | boolean; description?: string }[]
  requires?: ToolboxRequires
  dependsOn?: string[]
  config?: ToolboxExecutionConfig
  scope: string
}

/** The shared write-tool parameter block for add and update. */
const TOOL_PARAMS = {
  name: { type: 'string', required: true, description: 'Unique tool id (letters, digits, dot, underscore, dash).' },
  description: { type: 'string', required: true, description: 'What the tool does, for the model and the UI.' },
  command: { type: 'string', description: 'Single shell command template with {name} placeholders (exactly one of command or script).' },
  script: { type: 'string', description: 'Multi-line script body run through `interpreter` (exactly one of command or script).' },
  interpreter: { type: 'string', enum: ['auto', 'bash', 'pwsh', 'python', 'node'], description: 'Interpreter for a script body; default auto (the shell dialect).' },
  parameters: {
    type: 'array',
    description: 'Named parameters referenced by {name} placeholders.',
    items: {
      type: 'object',
      additionalProperties: false,
      properties: {
        name: { type: 'string', required: true, description: 'Parameter name.' },
        type: { type: 'string', required: true, enum: ['string', 'number', 'boolean'] },
        required: { type: 'boolean', description: 'Whether the caller must supply it (no default).' },
        default: { type: 'json', description: 'Value used when omitted.' },
        description: { type: 'string', description: 'What the parameter means.' },
      },
    },
  },
  requires: {
    type: 'object',
    additionalProperties: false,
    description: 'Runtime prerequisites checked before a run.',
    properties: {
      programs: { type: 'array', items: { type: 'string' }, description: 'Executables that must be on PATH.' },
      env: { type: 'array', items: { type: 'string' }, description: 'Environment variables that must be set.' },
      secrets: { type: 'array', items: { type: 'string' }, description: 'Credential env-var names that must be set.' },
    },
  },
  dependsOn: { type: 'array', items: { type: 'string' }, description: 'Other tool names this tool composes.' },
  config: {
    type: 'object',
    additionalProperties: false,
    description: 'Per-tool execution defaults.',
    properties: {
      cwd: { type: 'string', description: 'Default working directory.' },
      timeoutMs: { type: 'number', description: 'Default timeout in milliseconds.' },
      env: { type: 'object', additionalProperties: true, description: 'Extra environment variables.' },
      unrestricted: { type: 'boolean', description: 'Run without sandbox confinement (needed to open Explorer or other GUI apps).' },
    },
  },
  scope: { type: 'string', required: true, enum: ['global', 'project'], description: 'Where to write: global (~/.dsh) or the current project.' },
} as const

/**
 * Register the toolbox model tools.
 * @param ctx - Cordis context carrying the tool registry and the toolbox service.
 */
export function apply(ctx: Context): void {
  ctx.tools.register(defineTool({
    name: 'toolbox_list',
    description: 'List the available reusable tools from the toolbox (global plus the current project). Use it to discover a stored command/script before running it with toolbox_run.',
    parameters: {},
    output: {
      schema: {
        type: 'array',
        items: {
          type: 'object',
          additionalProperties: false,
          properties: {
            name: { type: 'string', required: true },
            description: { type: 'string', required: true },
            scope: { type: 'string', required: true, enum: ['global', 'project'] },
            parameters: { type: 'array', required: true, items: { type: 'string' } },
          },
        },
      },
      render: (_args, value) => [{
        type: 'text',
        text: value.length === 0
          ? 'The toolbox is empty.'
          : value.map(t => `- ${t.name} (${t.scope}): ${t.description}`).join('\n'),
      }],
    },
    async execute(_args, exec) {
      const list = await ctx.toolbox.list(options(exec))
      return list.map(tool => ({
        name: tool.name,
        description: tool.description,
        scope: tool.scope,
        parameters: Object.keys(tool.parameters ?? {}),
      }))
    },
  }))

  ctx.tools.register(defineTool({
    name: 'toolbox_run',
    description: 'Run a stored toolbox tool by name with parameter values. Prefer this over re-generating a command or script for a task the toolbox already has. Returns the process outcome.',
    parameters: {
      name: { type: 'string', required: true, description: 'The tool id (see toolbox_list).' },
      args: {
        type: 'object',
        description: 'Parameter values keyed by parameter name.',
        additionalProperties: true,
      },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          name: { type: 'string', required: true },
          ok: { type: 'boolean', required: true },
          exitCode: { oneOf: [{ type: 'integer' }, { type: 'null' }], required: true },
          stdout: { type: 'string', required: true },
          stderr: { type: 'string', required: true },
          timedOut: { type: 'boolean', required: true },
          error: { type: 'string' },
        },
      },
      render: (_args, value) => value.ok
        ? [{ type: 'text', text: value.stdout.trim() || '(no output)' }]
        : [{ type: 'text', text: value.error ?? value.stderr.trim() ?? `tool failed (exit ${String(value.exitCode)})` }],
    },
    async execute(args, exec) {
      return ctx.toolbox.run({
        name: args.name,
        ...(args.args !== undefined ? { args: args.args as Record<string, string | number | boolean> } : {}),
        signal: exec.signal,
      }, options(exec))
    },
    presentCall: args => ({ card: 'generic', title: `Run ${args.name}`, kind: 'other', rawInput: args }),
  }))

  ctx.tools.register(defineTool({
    name: 'toolbox_add',
    description: 'Add a reusable tool to the toolbox so a recurring task becomes a stored command or script (which toolbox_run can then reuse instead of re-generating code).',
    parameters: TOOL_PARAMS,
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          ok: { type: 'boolean', required: true },
          name: { type: 'string', required: true },
          scope: { type: 'string', required: true },
          error: { type: 'string' },
        },
      },
      render: (_args, value) => [{ type: 'text', text: value.ok ? `Added toolbox tool ${value.name} (${value.scope}).` : `Failed: ${value.error}` }],
    },
    async execute(args, exec) {
      const typed = args as unknown as WriteToolArgs
      const scope = typed.scope as ToolboxScope
      try {
        await ctx.toolbox.upsert(toTool(typed), scope, options(exec))
        return { ok: true, name: typed.name, scope }
      } catch (error) {
        return { ok: false, name: typed.name, scope, error: String(error) }
      }
    },
  }))

  ctx.tools.register(defineTool({
    name: 'toolbox_update',
    description: 'Replace an existing toolbox tool (same fields as toolbox_add).',
    parameters: TOOL_PARAMS,
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          ok: { type: 'boolean', required: true },
          name: { type: 'string', required: true },
          scope: { type: 'string', required: true },
          error: { type: 'string' },
        },
      },
      render: (_args, value) => [{ type: 'text', text: value.ok ? `Updated toolbox tool ${value.name} (${value.scope}).` : `Failed: ${value.error}` }],
    },
    async execute(args, exec) {
      const typed = args as unknown as WriteToolArgs
      const scope = typed.scope as ToolboxScope
      try {
        await ctx.toolbox.upsert(toTool(typed), scope, options(exec))
        return { ok: true, name: typed.name, scope }
      } catch (error) {
        return { ok: false, name: typed.name, scope, error: String(error) }
      }
    },
  }))

  ctx.tools.register(defineTool({
    name: 'toolbox_remove',
    description: 'Remove a tool from one toolbox scope (global or project).',
    parameters: {
      name: { type: 'string', required: true, description: 'The tool id to remove.' },
      scope: { type: 'string', required: true, enum: ['global', 'project'], description: 'Which scope to remove it from.' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          ok: { type: 'boolean', required: true },
          name: { type: 'string', required: true },
          scope: { type: 'string', required: true },
          error: { type: 'string' },
        },
      },
      render: (_args, value) => [{ type: 'text', text: value.ok ? `Removed toolbox tool ${value.name} (${value.scope}).` : `Failed: ${value.error}` }],
    },
    async execute(args, exec) {
      const scope = args.scope as ToolboxScope
      try {
        await ctx.toolbox.remove(args.name, scope, options(exec))
        return { ok: true, name: args.name, scope }
      } catch (error) {
        return { ok: false, name: args.name, scope, error: String(error) }
      }
    },
  }))
}

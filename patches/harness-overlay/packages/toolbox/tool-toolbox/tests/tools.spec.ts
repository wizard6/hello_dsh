import { describe, expect, it } from 'vitest'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import ToolRuntime from '@deepseek-ai/dsh-tools'
import { CallId } from '@deepseek-ai/dsh-llm'
import type { ShellExecRequest, ShellExecSpec } from '@deepseek-ai/dsh-shell'
import type { Agent } from '@deepseek-ai/dsh-agent'
import SessionStore, { Session, SessionId } from '@deepseek-ai/dsh-session'
import ToolboxLocalService from '@deepseek-ai/dsh-toolbox-local'
import * as tool from '../src/index.ts'

const testToolSignal = new AbortController().signal

/** A fake parent Agent backed by a real Session — the tools read the session workspace. */
function agentWithSession(ctx: Context, cwd: string): Agent & { session: Session } {
  const session = ctx.sessions.create(SessionId('toolbox-agent'), { meta: { cwd } })
  return { id: SessionId('toolbox-agent'), session } as unknown as Agent & { session: Session }
}

function fakeShell(calls: { command: string; stdin?: string }[]) {
  return {
    resolve: (request: ShellExecRequest): ShellExecSpec => ({
      command: request.command,
      workdir: request.workdir ?? process.cwd(),
      timeoutMs: request.timeoutMs ?? 30000,
      stdoutMaxBytes: request.stdoutMaxBytes ?? 0,
      ...(request.stdin !== undefined ? { stdin: request.stdin } : {}),
      sandboxPolicy: undefined,
    }),
    run: async (spec: ShellExecSpec) => {
      calls.push({ command: spec.command, ...(spec.stdin !== undefined ? { stdin: spec.stdin } : {}) })
      return {
        exitCode: 0,
        signal: null,
        timedOut: false,
        aborted: false,
        timeoutMs: spec.timeoutMs,
        stdout: { text: 'tool output', truncated: false },
        stderr: { text: '', truncated: false },
      }
    },
  }
}

async function setup(globalDir: string) {
  const ctx = new Context()
  await ctx.plugin(SystemPrompt)
  await ctx.plugin(ToolRuntime)
  await ctx.plugin(SessionStore)
  const calls: { command: string; stdin?: string }[] = []
  await ctx.provide('shell', fakeShell(calls) as never)
  await ctx.plugin(ToolboxLocalService, { globalDir, projectRelDir: '.dsh/toolbox', defaultTimeoutMs: 30000 })
  await ctx.plugin(tool)
  return { ctx, calls }
}

let callCounter = 0
function callTool(ctx: Context, name: string, args: unknown, over: { agent?: Agent } = {}) {
  return ctx.tools.execute({
    signal: testToolSignal,
    callId: CallId(`call-${++callCounter}`),
    name,
    arguments: args,
    ...over.agent !== undefined ? { agent: over.agent } : {},
  })
}

describe('tool-toolbox model tools', () => {
  it('registers the five toolbox tools', async () => {
    const root = await mkdtemp(join(tmpdir(), 'toolbox-tools-'))
    try {
      const { ctx } = await setup(join(root, 'global'))
      const names = ctx.tools.schemas().map(s => s.name).sort()
      expect(names).toEqual(['toolbox_add', 'toolbox_list', 'toolbox_remove', 'toolbox_run', 'toolbox_update'])
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  it('adds, lists, runs, and removes a tool end to end', async () => {
    const root = await mkdtemp(join(tmpdir(), 'toolbox-tools-'))
    try {
      const { ctx, calls } = await setup(join(root, 'global'))

      const add = await callTool(ctx, 'toolbox_add', {
        name: 'greet',
        description: 'Greet someone',
        command: 'echo hello {who}',
        parameters: [{ name: 'who', type: 'string', required: true }],
        scope: 'global',
      })
      expect(add.isError).toBe(false)
      if (add.isError) throw new Error('expected toolbox_add success')
      expect(add.value).toEqual({ ok: true, name: 'greet', scope: 'global' })

      const list = await callTool(ctx, 'toolbox_list', {})
      if (list.isError) throw new Error('expected toolbox_list success')
      expect(list.value).toEqual([{ name: 'greet', description: 'Greet someone', scope: 'global', parameters: ['who'] }])

      const run = await callTool(ctx, 'toolbox_run', { name: 'greet', args: { who: 'world' } })
      if (run.isError) throw new Error('expected toolbox_run success')
      expect(run.value).toMatchObject({ ok: true, stdout: 'tool output' })
      expect(calls[0]?.command).toBe('echo hello world')

      const remove = await callTool(ctx, 'toolbox_remove', { name: 'greet', scope: 'global' })
      if (remove.isError) throw new Error('expected toolbox_remove success')
      expect(remove.value).toEqual({ ok: true, name: 'greet', scope: 'global' })

      const after = await callTool(ctx, 'toolbox_list', {})
      if (after.isError) throw new Error('expected toolbox_list success')
      expect(after.value).toEqual([])
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  it('writes a project-scoped tool into the calling session workspace', async () => {
    const root = await mkdtemp(join(tmpdir(), 'toolbox-tools-'))
    try {
      const workspace = join(root, 'ws')
      const { ctx } = await setup(join(root, 'global'))
      const agent = agentWithSession(ctx, workspace)

      const add = await callTool(ctx, 'toolbox_add', {
        name: 'project-tool',
        description: 'Project scoped',
        script: 'echo project',
        scope: 'project',
      }, { agent })
      expect(add.isError).toBe(false)

      const list = await callTool(ctx, 'toolbox_list', {}, { agent })
      if (list.isError) throw new Error('expected toolbox_list success')
      expect(list.value).toEqual([{ name: 'project-tool', description: 'Project scoped', scope: 'project', parameters: [] }])
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  it('surfaces a provider failure as a clean tool result', async () => {
    const root = await mkdtemp(join(tmpdir(), 'toolbox-tools-'))
    try {
      const { ctx } = await setup(join(root, 'global'))
      const add = await callTool(ctx, 'toolbox_add', {
        name: 'bad',
        description: 'no command or script',
        scope: 'global',
      })
      expect(add.isError).toBe(false)
      if (add.isError || add.value === null) throw new Error('expected clean result')
      expect(add.value).toMatchObject({ ok: false, name: 'bad' })
      expect(String((add.value as { error?: string }).error)).toContain('exactly one')
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })
})

import { describe, expect, it } from 'vitest'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import type { ShellExecRequest, ShellExecSpec } from '@deepseek-ai/dsh-shell'
import ToolboxLocalService from '../src/index.ts'

async function tempDir(): Promise<string> {
  return mkdtemp(join(tmpdir(), 'toolbox-service-'))
}

/** A scriptable fake `ctx.shell` recording the resolved commands it ran. */
function fakeShell(calls: { command: string; stdin?: string; unrestricted?: boolean }[]) {
  return {
    resolve: (request: ShellExecRequest): ShellExecSpec => ({
      command: request.command,
      workdir: request.workdir ?? process.cwd(),
      timeoutMs: request.timeoutMs ?? 30000,
      stdoutMaxBytes: request.stdoutMaxBytes ?? 0,
      ...(request.stdin !== undefined ? { stdin: request.stdin } : {}),
      ...(request.env !== undefined ? { env: request.env } : {}),
      ...(request.signal !== undefined ? { signal: request.signal } : {}),
      sandboxPolicy: request.sandboxPolicy,
    }),
    run: async (spec: ShellExecSpec) => {
      calls.push({
        command: spec.command,
        ...(spec.stdin !== undefined ? { stdin: spec.stdin } : {}),
        ...(spec.sandboxPolicy?.mode === 'danger-full-access' ? { unrestricted: true } : {}),
      })
      return {
        exitCode: 0,
        signal: null,
        timedOut: false,
        aborted: false,
        timeoutMs: spec.timeoutMs,
        stdout: { text: 'hello world', truncated: false },
        stderr: { text: '', truncated: false },
      }
    },
  }
}

async function mount(globalDir: string) {
  const ctx = new Context()
  const calls: { command: string; stdin?: string }[] = []
  await ctx.provide('shell', fakeShell(calls) as never)
  await ctx.plugin(ToolboxLocalService, { globalDir, projectRelDir: '.dsh/toolbox', defaultTimeoutMs: 30000 })
  return { ctx, calls }
}

describe('toolbox-local service', () => {
  it('upserts, lists, runs, and removes a command tool', async () => {
    const root = await tempDir()
    try {
      const { ctx, calls } = await mount(join(root, 'global'))
      await ctx.toolbox.upsert({
        name: 'greet',
        description: 'Greet someone',
        command: 'echo hello {who}',
        parameters: { who: { type: 'string', required: true } },
      }, 'global')

      const list = await ctx.toolbox.list()
      expect(list).toHaveLength(1)
      expect(list[0]).toMatchObject({ name: 'greet', scope: 'global' })

      const result = await ctx.toolbox.run({ name: 'greet', args: { who: 'world' } })
      expect(result).toMatchObject({ ok: true, exitCode: 0, stdout: 'hello world' })
      expect(calls[0]?.command).toBe('echo hello world')

      await ctx.toolbox.remove('greet', 'global')
      expect(await ctx.toolbox.list()).toEqual([])
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  it('runs a python script through stdin', async () => {
    const root = await tempDir()
    try {
      const { ctx, calls } = await mount(join(root, 'global'))
      await ctx.toolbox.upsert({
        name: 'py',
        description: 'Python snippet',
        script: 'print({who})',
        interpreter: 'python',
        parameters: { who: { type: 'string', required: true } },
      }, 'global')
      await ctx.toolbox.run({ name: 'py', args: { who: 'x' } })
      expect(calls[0]).toEqual({ command: 'python -', stdin: 'print(x)' })
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  it('resolves domain failures into results instead of throwing', async () => {
    const root = await tempDir()
    try {
      const { ctx } = await mount(join(root, 'global'))
      await ctx.toolbox.upsert({
        name: 'req',
        description: 'Needs a program and a param',
        command: 'echo {p}',
        parameters: { p: { type: 'string', required: true } },
        requires: { programs: ['definitely-not-a-real-program-xyz'] },
      }, 'global')

      expect((await ctx.toolbox.run({ name: 'missing' })).error).toContain('not found')
      expect((await ctx.toolbox.run({ name: 'req', args: {} })).error).toContain('missing required parameter')
      expect((await ctx.toolbox.run({ name: 'req', args: { p: 'x' } })).error).toContain('not found on PATH')
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  it('rejects an invalid definition and a project write without a workspace', async () => {
    const root = await tempDir()
    try {
      const { ctx } = await mount(join(root, 'global'))
      await expect(ctx.toolbox.upsert({ name: 'x', description: 'd' }, 'global')).rejects.toThrow(/exactly one/)
      await expect(ctx.toolbox.upsert({ name: 'x', description: 'd', command: 'echo' }, 'project')).rejects.toThrow(/workspace root/)
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  it('lets a project shadow a global tool', async () => {
    const root = await tempDir()
    try {
      const { ctx } = await mount(join(root, 'global'))
      await ctx.toolbox.upsert({ name: 'dup', description: 'global version', command: 'echo global' }, 'global')
      await ctx.toolbox.upsert({ name: 'dup', description: 'project version', command: 'echo project' }, 'project', { workspaceRoot: join(root, 'proj') })

      const global = await ctx.toolbox.get('dup')
      expect(global?.description).toBe('global version')

      const project = await ctx.toolbox.get('dup', { workspaceRoot: join(root, 'proj') })
      expect(project?.description).toBe('project version')
      expect(project?.scope).toBe('project')
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  it('skips sandbox confinement when the tool or the run asks to be unrestricted', async () => {
    const root = await tempDir()
    try {
      const { ctx, calls } = await mount(join(root, 'global'))
      await ctx.toolbox.upsert({
        name: 'open-desktop',
        description: 'Open the desktop folder',
        command: 'explorer.exe shell:Desktop',
        config: { unrestricted: true },
      }, 'global')
      await ctx.toolbox.run({ name: 'open-desktop' })
      expect(calls[0]).toMatchObject({ command: 'explorer.exe shell:Desktop', unrestricted: true })

      await ctx.toolbox.upsert({
        name: 'echo',
        description: 'Echo',
        command: 'echo hi',
      }, 'global')
      await ctx.toolbox.run({ name: 'echo', unrestricted: true })
      expect(calls[1]).toMatchObject({ command: 'echo hi', unrestricted: true })
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  it('applies Config defaults so a workspace list does not join an undefined projectRelDir', async () => {
    const root = await tempDir()
    try {
      expect(ToolboxLocalService.Config).toBeDefined()
      const ctx = new Context()
      await ctx.provide('shell', fakeShell([]) as never)
      // Omit projectRelDir/defaultTimeoutMs like the base-bundle !!js row: Cordis
      // fills them from static Config before the constructor runs.
      await ctx.plugin(ToolboxLocalService, { globalDir: join(root, 'global') } as never)
      await expect(ctx.toolbox.list({ workspaceRoot: join(root, 'proj') })).resolves.toEqual([])
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })
})

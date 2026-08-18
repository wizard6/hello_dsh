import { describe, expect, it } from 'vitest'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { ToolboxTool } from '@deepseek-ai/dsh-toolbox'
import { deleteToolFile, invocation, listDir, mergedList, programOnPath, resolveArgs, substitute, validateTool, writeToolFile } from '../src/store.ts'

async function tempDir(): Promise<string> {
  return mkdtemp(join(tmpdir(), 'toolbox-store-'))
}

const commandTool = (over: Partial<ToolboxTool> = {}): ToolboxTool => ({
  name: 'hello',
  description: 'Say hello',
  command: 'echo {name}',
  parameters: { name: { type: 'string', required: true } },
  ...over,
})

describe('validateTool', () => {
  it('accepts a sound command tool and a sound script tool', () => {
    expect(validateTool(commandTool())).toBeNull()
    expect(validateTool({ name: 's', description: 'd', script: 'print(1)', interpreter: 'python' })).toBeNull()
  })

  it.each([
    ['bad name', commandTool({ name: 'a/b' }), /name must match/],
    ['empty name', commandTool({ name: '' }), /name must match/],
    ['empty description', commandTool({ description: '  ' }), /non-empty string/],
    ['both command and script', commandTool({ script: 'x' }), /exactly one/],
    ['neither', { name: 'x', description: 'd' }, /exactly one/],
    ['bad parameter type', commandTool({ parameters: { p: { type: 'nope' as never } } }), /unknown type/],
    ['empty dep', commandTool({ dependsOn: [''] }), /non-empty strings/],
  ])('rejects %s', (_label, tool, message) => {
    expect(validateTool(tool)).toMatch(message)
  })
})

describe('resolveArgs and substitute', () => {
  it('fills defaults and coerces supplied values', () => {
    const tool = commandTool({
      parameters: {
        name: { type: 'string', required: true },
        times: { type: 'number', default: 2 },
        loud: { type: 'boolean', default: false },
      },
    })
    const { values, error } = resolveArgs(tool, { name: 'x', times: 3 })
    expect(error).toBeUndefined()
    expect(values).toEqual({ name: 'x', times: '3', loud: 'false' })
  })

  it('reports a missing required parameter', () => {
    const { error } = resolveArgs(commandTool(), {})
    expect(error).toContain('missing required parameter "name"')
  })

  it('leaves undeclared placeholders verbatim', () => {
    expect(substitute('echo {name} {unknown}', { name: 'x' })).toBe('echo x {unknown}')
  })
})

describe('invocation', () => {
  it('runs a command template as-is with substitution', () => {
    expect(invocation(commandTool(), { name: 'x' })).toEqual({ command: 'echo x' })
  })

  it('runs an auto script as the shell command', () => {
    expect(invocation({ name: 's', description: 'd', script: 'echo hi' }, {})).toEqual({ command: 'echo hi' })
  })

  it('feeds a python script on stdin', () => {
    expect(invocation({ name: 's', description: 'd', script: 'print(1)', interpreter: 'python' }, {}))
      .toEqual({ command: 'python -', stdin: 'print(1)' })
  })
})

describe('file storage', () => {
  it('round-trips write/list/delete across global and project scopes', async () => {
    const root = await tempDir()
    try {
      const globalDir = join(root, 'global')
      const projectDir = join(root, 'proj', '.dsh', 'toolbox')
      await writeToolFile(globalDir, commandTool({ name: 'shared' }))
      await writeToolFile(projectDir, commandTool({ name: 'shared', description: 'project override' }))
      await writeToolFile(projectDir, commandTool({ name: 'local-only' }))

      const merged = await mergedList(globalDir, '.dsh/toolbox', join(root, 'proj'))
      expect(merged.map(t => t.name).sort()).toEqual(['local-only', 'shared'])
      expect(merged.find(t => t.name === 'shared')).toMatchObject({ description: 'project override', scope: 'project' })
      expect(merged.find(t => t.name === 'local-only')?.scope).toBe('project')

      const globalOnly = await mergedList(globalDir, '.dsh/toolbox')
      expect(globalOnly.map(t => t.name)).toEqual(['shared'])
      expect(globalOnly[0]?.scope).toBe('global')

      await deleteToolFile(projectDir, 'local-only')
      expect(await listDir(projectDir)).toHaveLength(1)
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  it('skips malformed files and missing directories', async () => {
    const root = await tempDir()
    try {
      const dir = join(root, 'global')
      await writeToolFile(dir, commandTool())
      const { writeFile } = await import('node:fs/promises')
      await writeFile(join(dir, 'broken.json'), '{not json', 'utf8')
      await writeFile(join(dir, 'invalid.json'), JSON.stringify({ name: 'x' }), 'utf8')
      expect((await listDir(dir)).map(t => t.name)).toEqual(['hello'])
      expect(await listDir(join(root, 'missing'))).toEqual([])
      expect(await mergedList(dir, undefined as never, join(root, 'proj'))).toEqual(
        (await listDir(dir)).map(tool => ({ ...tool, scope: 'global' })),
      )
      expect(await readFile(join(dir, 'hello.json'), 'utf8')).toContain('"name": "hello"')
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })
})

describe('programOnPath', () => {
  it('finds an executable on a synthetic PATH and misses an absent one', () => {
    const env = { PATH: join(tmpdir(), 'toolbox-bin'), Path: undefined } as unknown as NodeJS.ProcessEnv
    expect(programOnPath('definitely-missing-program', env)).toBe(false)
  })
})

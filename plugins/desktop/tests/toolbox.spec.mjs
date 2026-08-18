import test from 'node:test'
import assert from 'node:assert/strict'
import {
  apply, API_ROOT, createExampleHandler, createListHandler, createOpenDesktopHandler,
  createPageHandler, createRemoveHandler, createRunHandler, createSaveHandler,
  exampleTools, normalizeTool, parseQuery, readBody, resolveActiveWorkspace,
  toolboxPageHtml,
} from '../src/toolbox.js'

function fakeRes() {
  const out = { status: 0, headers: null, body: null, raw: '' }
  return {
    out,
    writeHead: (status, headers) => { out.status = status; out.headers = headers },
    end: (body) => {
      out.raw = typeof body === 'string' ? body : String(body)
      try { out.body = JSON.parse(out.raw) } catch { out.body = null }
    },
  }
}

function fakeCtx(overrides = {}) {
  const calls = { register: [] }
  const webServer = {
    register: (route) => { calls.register.push(route); return () => {} },
    ...(overrides.webServer ?? {}),
  }
  const ctx = {
    webServer,
    logger: { info() {}, warn() {}, error() {} },
    effect: (fn) => fn(),
    toolbox: overrides.toolbox ?? {},
    ...(overrides.ctx ?? {}),
  }
  return { ctx, calls }
}

function reqFrom(queryOrBody) {
  const body = typeof queryOrBody === 'string'
    ? Buffer.from(queryOrBody)
    : Buffer.from(JSON.stringify(queryOrBody))
  return {
    url: typeof queryOrBody === 'string' ? queryOrBody : '',
    async *[Symbol.asyncIterator]() {
      if (body.length) yield body
    },
  }
}

test('parseQuery: splits and decodes the query string', () => {
  assert.deepEqual(parseQuery('/api/x?name=a&scope=project&workspace=C%3A%5Cproj'), {
    name: 'a', scope: 'project', workspace: 'C:\\proj',
  })
  assert.deepEqual(parseQuery('/api/x'), {})
  assert.deepEqual(parseQuery('/api/x?flag'), {})
})

test('readBody: parses JSON and rejects an oversized body', async () => {
  assert.deepEqual(await readBody(reqFrom({ name: 'x' })), { name: 'x' })
  assert.deepEqual(await readBody(reqFrom('')), {})
  await assert.rejects(() => readBody(reqFrom({ big: 'y'.repeat(1000) }), 10), /too large/)
})

test('list handler: forwards the workspace and returns tools', async () => {
  const toolbox = {
    list: async (options) => [{ name: 'a', description: 'd', scope: options.workspaceRoot ? 'project' : 'global' }],
  }
  const handler = createListHandler(fakeCtx({ toolbox }).ctx)
  const res = fakeRes()
  await handler(reqFrom('/api/dsh-desktop/toolbox?workspace=C%3A%5Cws'), res)
  assert.equal(res.out.status, 200)
  assert.equal(res.out.body.ok, true)
  assert.equal(res.out.body.tools[0].scope, 'project')
  assert.deepEqual(res.out.body.workspace, { path: 'C:\\ws', title: 'C:\\ws' })
})

test('resolveActiveWorkspace: uses the conversation session, not another project', () => {
  const ctx = {
    workspaceRegistry: {
      list: () => [
        { path: 'C:\\old', title: 'old', sessionIds: ['s1'] },
        { path: 'C:\\chat', title: 'chat', sessionIds: ['s2'] },
      ],
    },
  }
  assert.deepEqual(resolveActiveWorkspace(ctx, 's2'), { path: 'C:\\chat', title: 'chat' })
  assert.equal(resolveActiveWorkspace(ctx), null)
})

test('resolveActiveWorkspace: falls back to the live session cwd', () => {
  const ctx = {
    workspaceRegistry: { list: () => [{ path: 'C:\\ws', title: 'Demo', sessionIds: [] }] },
    sessions: { get: (id) => id === 's9' ? { header: { cwd: 'C:\\ws' } } : undefined },
  }
  assert.deepEqual(resolveActiveWorkspace(ctx, 's9'), { path: 'C:\\ws', title: 'Demo' })
})

test('resolveActiveWorkspace: prefers ctx.get so undeclared inject does not throw', () => {
  const ctx = {
    get(name) {
      if (name !== 'workspaceRegistry') return undefined
      return { list: () => [{ path: 'C:\\ws', title: 'Demo', sessionIds: ['s1'] }] }
    },
    get workspaceRegistry() { throw new Error('topology proxy') },
  }
  assert.deepEqual(resolveActiveWorkspace(ctx, 's1'), { path: 'C:\\ws', title: 'Demo' })
})

test('resolveActiveWorkspace: returns null when the registry is empty or missing', () => {
  assert.equal(resolveActiveWorkspace({}), null)
  assert.equal(resolveActiveWorkspace({ workspaceRegistry: { list: () => [] } }, 's1'), null)
})

test('list handler: uses the conversation workspace for ?session=', async () => {
  const toolbox = {
    list: async (options) => [{ name: 'a', scope: options.workspaceRoot ? 'project' : 'global' }],
  }
  const handler = createListHandler(fakeCtx({
    toolbox,
    ctx: { workspaceRegistry: { list: () => [{ path: 'C:\\ws', title: 'Demo', sessionIds: ['sess-1'] }] } },
  }).ctx)
  const res = fakeRes()
  await handler(reqFrom('/api/dsh-desktop/toolbox?session=sess-1'), res)
  assert.equal(res.out.body.ok, true)
  assert.deepEqual(res.out.body.workspace, { path: 'C:\\ws', title: 'Demo' })
  assert.equal(res.out.body.tools[0].scope, 'project')
})

test('list handler: stays global when the query has no session', async () => {
  const toolbox = {
    list: async (options) => [{ name: 'a', scope: options.workspaceRoot ? 'project' : 'global' }],
  }
  const handler = createListHandler(fakeCtx({
    toolbox,
    ctx: { workspaceRegistry: { list: () => [{ path: 'C:\\ws', title: 'Demo', sessionIds: ['sess-1'] }] } },
  }).ctx)
  const res = fakeRes()
  await handler(reqFrom('/api/dsh-desktop/toolbox'), res)
  assert.equal(res.out.body.ok, true)
  assert.equal(res.out.body.workspace, null)
  assert.equal(res.out.body.tools[0].scope, 'global')
})

test('run handler: runs a tool with args and skips the sandbox', async () => {
  const calls = []
  const toolbox = {
    run: async (request) => {
      calls.push(request)
      return { name: request.name, ok: true, exitCode: 0, stdout: 'hi', stderr: '', timedOut: false }
    },
  }
  const handler = createRunHandler(fakeCtx({ toolbox }).ctx)
  const res = fakeRes()
  await handler(reqFrom({ name: 'greet', args: { who: 'world' } }), res)
  assert.equal(res.out.body.ok, true)
  assert.equal(res.out.body.stdout, 'hi')
  assert.equal(calls[0].unrestricted, true)
})

test('normalizeTool: turns a parameter array into the provider map', () => {
  const tool = normalizeTool({
    name: 'greet',
    description: 'd',
    command: 'echo {who}',
    parameters: [{ name: 'who', type: 'string', required: true, description: '称呼' }],
  })
  assert.deepEqual(tool.parameters, { who: { type: 'string', required: true, description: '称呼' } })
})

test('exampleTools: ships open-desktop with the known-folder command', () => {
  const [tool] = exampleTools()
  assert.equal(tool.name, 'open-desktop')
  assert.equal(tool.config.unrestricted, true)
  assert.match(tool.command, /explorer\.exe shell:Desktop|open |xdg-open /)
})

test('open-desktop handler: reports ok without spawning when injected', async () => {
  let opened = 0
  const handler = createOpenDesktopHandler(() => { opened += 1 })
  const res = fakeRes()
  await handler(reqFrom({}), res)
  assert.equal(res.out.body.ok, true)
  assert.equal(opened, 1)
})

test('example handler: upserts the built-in tools', async () => {
  const calls = []
  const toolbox = { upsert: async (tool, scope) => { calls.push({ tool, scope }) } }
  const handler = createExampleHandler(fakeCtx({ toolbox }).ctx)
  const res = fakeRes()
  await handler(reqFrom({ scope: 'global' }), res)
  assert.equal(res.out.body.ok, true)
  assert.deepEqual(res.out.body.installed, ['open-desktop'])
  assert.equal(calls[0].tool.name, 'open-desktop')
})

test('save handler: upserts into the requested scope', async () => {
  const calls = []
  const toolbox = { upsert: async (tool, scope) => { calls.push({ tool, scope }) } }
  const handler = createSaveHandler(fakeCtx({ toolbox }).ctx)
  const res = fakeRes()
  await handler(reqFrom({ tool: { name: 'a', description: 'd', command: 'echo' }, scope: 'project' }), res)
  assert.equal(res.out.body.ok, true)
  assert.deepEqual(calls, [{ tool: { name: 'a', description: 'd', command: 'echo' }, scope: 'project' }])
})

test('save handler: surfaces a provider rejection as a clean result', async () => {
  const toolbox = { upsert: async () => { throw new Error('invalid tool: exactly one of `command` or `script` must be set') } }
  const handler = createSaveHandler(fakeCtx({ toolbox }).ctx)
  const res = fakeRes()
  await handler(reqFrom({ tool: { name: 'a', description: 'd' }, scope: 'global' }), res)
  assert.equal(res.out.body.ok, false)
  assert.match(res.out.body.error, /exactly one/)
})

test('remove handler: deletes from the named scope', async () => {
  const calls = []
  const toolbox = { remove: async (name, scope) => { calls.push({ name, scope }) } }
  const handler = createRemoveHandler(fakeCtx({ toolbox }).ctx)
  const res = fakeRes()
  await handler(reqFrom('/api/dsh-desktop/toolbox/remove?name=a&scope=project'), res)
  assert.equal(res.out.body.ok, true)
  assert.deepEqual(calls, [{ name: 'a', scope: 'project' }])
})

test('page handler: serves the toolbox HTML template (shell build input)', async () => {
  const handler = createPageHandler()
  const res = fakeRes()
  await handler(reqFrom('/dsh-desktop/toolbox'), res)
  assert.equal(res.out.status, 200)
  assert.match(res.out.headers['content-type'], /text\/html/)
  assert.ok(res.out.raw.includes('工具箱'))
})

test('toolboxPageHtml: carries the API root, themed tokens, and the Chinese UI', () => {
  const html = toolboxPageHtml()
  assert.ok(html.includes(API_ROOT))
  assert.ok(html.includes('工具箱'))
  assert.ok(html.includes('当前对话工作区'))
  assert.ok(html.includes('dsh.sessions.current'))
  assert.ok(html.includes('aria-label="刷新"'))
  assert.ok(html.includes('id="overlay"'))
  assert.ok(html.includes('查看 · '))
  assert.ok(html.includes('日志'))
  assert.ok(html.includes('运行'))
  assert.ok(html.includes('删除'))
  assert.ok(html.includes('--tb-card'))
  assert.ok(html.includes('data-dsh-toolbox'))
  assert.ok(html.includes('data-dsh-shell-theme'))
  assert.equal(html.includes('新建工具'), false)
  assert.equal(html.includes('安装示例'), false)
  assert.equal(html.includes('打开桌面</button>'), false)
})

test('apply: registers the API routes only (shell owns the page)', () => {
  const { ctx, calls } = fakeCtx()
  apply(ctx)
  const paths = calls.register.map(route => route.path).sort()
  assert.deepEqual(paths, [
    API_ROOT,
    `${API_ROOT}/example`,
    `${API_ROOT}/open-desktop`,
    `${API_ROOT}/remove`,
    `${API_ROOT}/run`,
    `${API_ROOT}/save`,
  ])
})

import test from 'node:test'
import assert from 'node:assert/strict'
import {
  apply, BALANCE_ROUTE, DEFAULT_API_KEY_ENV, fetchBalance, LLM_DEEPSEEK_NS,
  normalizeBalance, resolveApiKey, resolveBalanceURL, resolveConnection,
  widgetScript,
} from '../src/usage.js'

function fakeCtx(overrides = {}) {
  const calls = { register: [], tap: [] }
  const webServer = {
    register: (route) => { calls.register.push(route); return () => {} },
    tapIndex: (transform) => { calls.tap.push(transform); return () => {} },
    ...(overrides.webServer ?? {}),
  }
  const ctx = {
    webServer,
    logger: { info() {}, warn() {}, error() {} },
    get: (key) => overrides.services?.[key],
    effect: (fn) => fn(),
    ...(overrides.ctx ?? {}),
  }
  return { ctx, calls }
}

test('resolveBalanceURL: strips /v1 and trailing slashes', () => {
  assert.equal(resolveBalanceURL('https://api.deepseek.com'), 'https://api.deepseek.com/user/balance')
  assert.equal(resolveBalanceURL('https://api.deepseek.com/v1'), 'https://api.deepseek.com/user/balance')
  assert.equal(resolveBalanceURL('https://gateway.example/v1/'), 'https://gateway.example/user/balance')
  assert.equal(resolveBalanceURL(' https://api.deepseek.com/ '), 'https://api.deepseek.com/user/balance')
})

test('normalizeBalance: maps the documented response body', () => {
  const out = normalizeBalance({
    is_available: true,
    balance_infos: [
      { currency: 'CNY', total_balance: '110.00', granted_balance: '10.00', topped_up_balance: '100.00' },
    ],
  })
  assert.equal(out.isAvailable, true)
  assert.deepEqual(out.balances, [
    { currency: 'CNY', total: '110.00', granted: '10.00', toppedUp: '100.00' },
  ])
  // Tolerant of a missing / malformed body.
  assert.deepEqual(normalizeBalance(undefined), { isAvailable: false, balances: [] })
  assert.deepEqual(normalizeBalance({}), { isAvailable: false, balances: [] })
})

test('resolveConnection: reads the llm-deepseek settings section with defaults', () => {
  const ctx = {
    get: (key) => key === 'settings'
      ? { get: (ns) => ns === LLM_DEEPSEEK_NS ? { baseURL: 'https://gateway.example', apiKeyEnv: 'MY_KEY' } : undefined }
      : undefined,
  }
  assert.deepEqual(resolveConnection(ctx, {}), {
    baseURL: 'https://gateway.example',
    apiKeyEnv: 'MY_KEY',
  })
  // Absent section → public endpoint + default env var.
  assert.deepEqual(resolveConnection({ get: () => undefined }, {}), {
    baseURL: 'https://api.deepseek.com',
    apiKeyEnv: DEFAULT_API_KEY_ENV,
  })
  // $DEEPSEEK_BASE_URL environment fallback.
  assert.deepEqual(resolveConnection({ get: () => undefined }, { DEEPSEEK_BASE_URL: 'https://internal.example' }), {
    baseURL: 'https://internal.example',
    apiKeyEnv: DEFAULT_API_KEY_ENV,
  })
})

test('resolveApiKey: credentials service wins over the environment', async () => {
  const credentials = { resolve: async () => ({ value: 'sk-from-store' }) }
  const ctx = { get: (key) => key === 'credentials' ? credentials : undefined }
  assert.equal(await resolveApiKey(ctx, 'DEEPSEEK_API_KEY', { DEEPSEEK_API_KEY: 'sk-env' }), 'sk-from-store')
  // No credentials service → ambient environment, trimmed.
  assert.equal(await resolveApiKey({ get: () => undefined }, 'DEEPSEEK_API_KEY', { DEEPSEEK_API_KEY: '  sk-env  ' }), 'sk-env')
  // Neither → undefined, blank → undefined.
  assert.equal(await resolveApiKey({ get: () => undefined }, 'DEEPSEEK_API_KEY', {}), undefined)
  assert.equal(await resolveApiKey({ get: () => undefined }, 'DEEPSEEK_API_KEY', { DEEPSEEK_API_KEY: '   ' }), undefined)
})

test('fetchBalance: returns no-api-key payload without a key', async () => {
  const out = await fetchBalance({
    resolveConnection: () => ({ baseURL: 'https://api.deepseek.com', apiKeyEnv: 'K' }),
    resolveApiKey: async () => undefined,
    fetchImpl: async () => { throw new Error('must not fetch') },
  })
  assert.equal(out.ok, false)
  assert.equal(out.error, 'no-api-key')
})

test('fetchBalance: maps the upstream response and never leaks the key', async () => {
  const seen = []
  const out = await fetchBalance({
    resolveConnection: () => ({ baseURL: 'https://api.deepseek.com', apiKeyEnv: 'DEEPSEEK_API_KEY' }),
    resolveApiKey: async () => 'sk-secret',
    fetchImpl: async (url, init) => {
      seen.push({ url, headers: init.headers })
      return {
        ok: true,
        status: 200,
        json: async () => ({
          is_available: true,
          balance_infos: [{ currency: 'CNY', total_balance: '42.50', granted_balance: '0', topped_up_balance: '42.50' }],
        }),
      }
    },
  })
  assert.equal(seen.length, 1)
  assert.equal(seen[0].url, 'https://api.deepseek.com/user/balance')
  assert.equal(seen[0].headers.authorization, 'Bearer sk-secret')
  assert.equal(out.ok, true)
  assert.equal(out.isAvailable, true)
  assert.equal(out.balances[0].total, '42.50')
  assert.equal(JSON.stringify(out).includes('sk-secret'), false)
})

test('fetchBalance: maps HTTP 401 and network failures', async () => {
  const unauthorized = await fetchBalance({
    resolveConnection: () => ({ baseURL: 'https://api.deepseek.com', apiKeyEnv: 'K' }),
    resolveApiKey: async () => 'sk',
    fetchImpl: async () => ({ ok: false, status: 401 }),
  })
  assert.equal(unauthorized.ok, false)
  assert.equal(unauthorized.error, 'unauthorized')

  const network = await fetchBalance({
    resolveConnection: () => ({ baseURL: 'https://api.deepseek.com', apiKeyEnv: 'K' }),
    resolveApiKey: async () => 'sk',
    fetchImpl: async () => { throw new Error('ECONNREFUSED') },
  })
  assert.equal(network.ok, false)
  assert.equal(network.error, 'network')
})

test('apply: registers the balance route and an index tap', () => {
  const { ctx, calls } = fakeCtx()
  apply(ctx)
  assert.equal(calls.register.length, 1)
  assert.equal(calls.register[0].kind, 'exact')
  assert.equal(calls.register[0].path, BALANCE_ROUTE)
  assert.equal(typeof calls.register[0].handler, 'function')
  assert.equal(calls.tap.length, 1)
})

test('apply: the route handler answers JSON from fetchBalance', async () => {
  const { ctx, calls } = fakeCtx({
    services: {
      credentials: { resolve: async () => ({ value: 'sk' }) },
    },
  })
  // Stub global fetch for the route handler.
  const realFetch = globalThis.fetch
  globalThis.fetch = async () => ({
    ok: true,
    status: 200,
    json: async () => ({ is_available: true, balance_infos: [{ currency: 'CNY', total_balance: '9.90' }] }),
  })
  try {
    apply(ctx)
    const res = { writeHead: (code, headers) => { res.code = code; res.headers = headers }, end: (body) => { res.body = body } }
    await calls.register[0].handler({}, res)
    assert.equal(res.code, 200)
    assert.equal(res.headers['content-type'], 'application/json; charset=utf-8')
    const parsed = JSON.parse(res.body)
    assert.equal(parsed.ok, true)
    assert.equal(parsed.balances[0].total, '9.90')
  } finally {
    globalThis.fetch = realFetch
  }
})

test('apply: the index tap injects the widget before </head> safely', () => {
  const { ctx, calls } = fakeCtx()
  apply(ctx)
  const transform = calls.tap[0]
  const html = '<html><head><title>x</title></head><body></body></html>'
  const out = transform(html)
  assert.ok(out.includes('dsh-usage'), 'widget markup present')
  assert.ok(out.includes(`fetch('${BALANCE_ROUTE}'`), 'widget polls the route')
  assert.ok(out.indexOf('</head>') < out.indexOf('<body>'), 'head closes before body')
  // The injected script must be well-formed: one `<script>` opener and one
  // real `</script>` closer, both before `</head>`.
  const injected = out.slice(out.indexOf('<style>'), out.indexOf('</head>'))
  assert.equal((injected.match(/<script>/g) ?? []).length, 1)
  assert.equal((injected.match(/<\/script>/g) ?? []).length, 1)
  // The script body itself must never contain a literal closer.
  assert.ok(!widgetScript().includes('</script>'))
})

test('widgetScript: contains the balance rendering markers', () => {
  const script = widgetScript()
  assert.ok(script.includes('dsh-usage-total'))
  assert.ok(script.includes('dsh-usage-chip'))
  assert.ok(script.includes('click'))
})

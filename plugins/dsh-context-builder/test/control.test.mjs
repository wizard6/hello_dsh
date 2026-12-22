/**
 * Control-route tests (no host runtime): patch validation and the HTTP
 * handler with a stubbed config editor and request/response objects.
 *
 *   node --test test/control.test.mjs
 */

import assert from 'node:assert/strict'
import { test } from 'node:test'
import { EventEmitter } from 'node:events'
import {
  applyConfigPatch, createControlHandler, publicConfig, defaultRule,
  CONTROL_PATH, EDITABLE_FIELDS, FIELD_LIMITS,
} from '../lib/control.js'
import { resolveConfig, SLOT_LIMIT } from '../lib/config.js'

const RULES = ['keyword', 'transcript', 'blank']
const SOURCES = ['session']

test('applyConfigPatch: switches scope and keeps rule coherent', () => {
  const raw = { enabled: true, scope: 'blank' }

  // blank -> whole: no explicit rule, so the scope default is not written (the
  // default follows scope); the stored raw no longer pins a rule.
  let out = applyConfigPatch({ raw, patch: { scope: 'whole' }, rules: RULES, sources: SOURCES })
  assert.equal(out.ok, true)
  assert.deepEqual(out.next, { enabled: true, scope: 'whole' })
  assert.equal(resolveConfig(out.next).rule, 'all')

  out = applyConfigPatch({ raw: { enabled: true, scope: 'whole', rule: 'keyword' }, patch: { scope: 'slot' }, rules: RULES, sources: SOURCES })
  assert.equal(out.ok, true)
  assert.equal(out.next.rule, undefined, 'the pinned rule is dropped when only scope changes')
  assert.equal(resolveConfig(out.next).rule, 'keyword')

  out = applyConfigPatch({ raw: { enabled: true, scope: 'whole' }, patch: { scope: 'blank' }, rules: RULES, sources: SOURCES })
  assert.equal(out.ok, true)
  assert.equal(out.next.rule, undefined)
  assert.equal(resolveConfig(out.next).rule, 'blank')

  out = applyConfigPatch({ raw: { enabled: true, scope: 'slot' }, patch: { rule: 'transcript' }, rules: RULES, sources: SOURCES })
  assert.equal(out.ok, true)
  assert.equal(out.next.rule, 'transcript')

  out = applyConfigPatch({ raw: { enabled: true, scope: 'whole' }, patch: { rule: 'blank' }, rules: RULES, sources: SOURCES })
  assert.equal(out.ok, true)
  assert.equal(out.next.rule, undefined, 'the blank rule is never pinned explicitly')

  out = applyConfigPatch({ raw, patch: { rule: 'nope' }, rules: RULES, sources: SOURCES })
  assert.equal(out.ok, false)
  assert.equal(out.code, 'unknown-rule')
})

test('applyConfigPatch: the master switch and numeric limits', () => {
  let out = applyConfigPatch({ raw: { enabled: true, scope: 'slot' }, patch: { enabled: false }, rules: RULES, sources: SOURCES })
  assert.equal(out.ok, true)
  assert.equal(out.next.enabled, false)

  out = applyConfigPatch({ raw: {}, patch: { enabled: 'yes' }, rules: RULES, sources: SOURCES })
  assert.equal(out.ok, false)
  assert.equal(out.field, 'enabled')

  out = applyConfigPatch({ raw: {}, patch: { maxChars: 500 }, rules: RULES, sources: SOURCES })
  assert.equal(out.ok, true)
  assert.equal(out.next.maxChars, 500)

  for (const [field, limit] of Object.entries(FIELD_LIMITS)) {
    const below = applyConfigPatch({ raw: {}, patch: { [field]: limit.min - 1 }, rules: RULES, sources: SOURCES })
    assert.equal(below.ok, false, `${field} below min rejected`)
    const above = applyConfigPatch({ raw: {}, patch: { [field]: limit.max + 1 }, rules: RULES, sources: SOURCES })
    assert.equal(above.ok, false, `${field} above max rejected`)
    const float = applyConfigPatch({ raw: {}, patch: { [field]: 1.5 }, rules: RULES, sources: SOURCES })
    assert.equal(float.ok, false, `${field} non-integer rejected`)
  }

  out = applyConfigPatch({ raw: {}, patch: { maxChars: 10 }, rules: RULES, sources: SOURCES })
  assert.equal(out.ok, false, 'maxChars below the schema bound is rejected by resolveConfig too')
})

test('applyConfigPatch: unknown fields and bad scopes are refused', () => {
  assert.equal(applyConfigPatch({ raw: {}, patch: { nope: 1 }, rules: RULES, sources: SOURCES }).code, 'unknown-field')
  assert.equal(applyConfigPatch({ raw: {}, patch: { scope: 'all' }, rules: RULES, sources: SOURCES }).code, 'bad-value')
  assert.equal(applyConfigPatch({ raw: {}, patch: null, rules: RULES, sources: SOURCES }).code, 'bad-value')
  assert.equal(applyConfigPatch({ raw: {}, patch: { sources: ['nope'] }, rules: RULES, sources: SOURCES }).ok, false)
  // Only fields the panel edits are accepted by the route.
  assert.ok(EDITABLE_FIELDS.includes('scope'))
  assert.ok(!EDITABLE_FIELDS.includes('sources'))
})

test('publicConfig: mirrors the telemetry config block', () => {
  const slot = publicConfig(resolveConfig({ scope: 'slot', maxChars: 900 }))
  assert.equal(slot.budget, 900)
  const whole = publicConfig(resolveConfig({ scope: 'whole', wholeChars: 4000 }))
  assert.equal(whole.budget, 4000)
  assert.equal(whole.rule, 'all')
  const blank = publicConfig(resolveConfig({ scope: 'blank' }))
  assert.equal(blank.budget, 0)
  assert.equal(defaultRule('blank'), 'blank')
  assert.equal(defaultRule('whole'), 'all')
})

/** Minimal IncomingMessage/ServerResponse pair. */
function exchange(method, url, body) {
  const req = new EventEmitter()
  req.method = method
  req.url = url
  req.headers = { host: '127.0.0.1:4031' }
  const res = {
    statusCode: 200, headers: {}, body: '',
    setHeader(name, value) { this.headers[name] = value },
    end(text) { this.body = text || ''; this.done = true },
  }
  return { req, res, send(text) { if (body !== undefined) { req.emit('data', Buffer.from(String(body))); } req.emit('end'); if (text !== undefined) { req.url = text } } }
}

function call(handler, method, sub, body) {
  const { req, res } = exchange(method, CONTROL_PATH + sub, body)
  const promise = handler(req, res)
  if (body !== undefined) req.emit('data', Buffer.from(body))
  req.emit('end')
  return Promise.resolve(promise).then(() => ({ status: res.statusCode, json: res.body ? JSON.parse(res.body) : null }))
}

function makeHost(initial, agents) {
  const entry = { options: { id: 'context-builder', config: initial } }
  const edits = []
  const editor = {
    entries: () => [entry],
    edit: async (row, change) => {
      const next = change(structuredClone(row.options.config), {})
      edits.push(next)
      entry.options.config = next
    },
  }
  const ctx = {
    fiber: { entry },
    get: (name) => (name === 'configEditor' ? editor : name === 'agents' ? agents : undefined),
  }
  const warnings = []
  const handler = createControlHandler({
    ctx,
    warn: (m) => warnings.push(m),
    registry: { ruleNames: () => RULES, sourceIds: () => SOURCES },
  })
  return { handler, entry, edits, warnings, editor }
}

test('control handler: GET state reports the live settings and limits', async () => {
  const { handler } = makeHost({ enabled: true, scope: 'blank' })
  const state = await call(handler, 'GET', '/state')
  assert.equal(state.status, 200)
  assert.equal(state.json.ok, true)
  assert.equal(state.json.version, 1)
  assert.equal(state.json.entryId, 'context-builder')
  assert.equal(state.json.config.scope, 'blank')
  assert.equal(state.json.config.budget, 0)
  assert.equal(state.json.writable, true)
  assert.deepEqual(state.json.rules, RULES)
  assert.equal(state.json.limits.maxChars.min, 100)
})

test('control handler: POST config validates, persists through the editor and reports the result', async () => {
  const { handler, entry, edits } = makeHost({ enabled: true, scope: 'blank' })
  const saved = await call(handler, 'POST', '/config', JSON.stringify({ patch: { scope: 'whole' } }))
  assert.equal(saved.status, 200)
  assert.equal(saved.json.ok, true)
  assert.equal(edits.length, 1)
  assert.deepEqual(entry.options.config, { enabled: true, scope: 'whole' })
  assert.equal(saved.json.config.scope, 'whole')
  assert.equal(saved.json.config.rule, 'all')
  assert.equal(saved.json.config.budget, 20000)

  const again = await call(handler, 'POST', '/config', JSON.stringify({ patch: { maxChars: 800 } }))
  assert.equal(again.json.ok, true)
  assert.equal(entry.options.config.maxChars, 800)

  const off = await call(handler, 'POST', '/config', JSON.stringify({ patch: { enabled: false } }))
  assert.equal(off.json.ok, true)
  assert.equal(entry.options.config.enabled, false)
})

test('control handler: a refused patch writes nothing and names the field', async () => {
  const { handler, edits } = makeHost({ enabled: true, scope: 'slot' })
  for (const patch of [{ maxChars: 1 }, { scope: 'nope' }, { rule: 'nope' }, { mystery: 1 }, { maxEntries: -2 }]) {
    const res = await call(handler, 'POST', '/config', JSON.stringify({ patch }))
    assert.equal(res.json.ok, false, JSON.stringify(patch))
    assert.equal(typeof res.json.code, 'string')
    assert.equal(typeof res.json.message, 'string')
  }
  assert.equal(edits.length, 0, 'no write happened')

  const bad = await call(handler, 'POST', '/config', '{not json')
  assert.equal(bad.status, 400)
  assert.equal(bad.json.ok, false)
})

test('control handler: no config editor -> not-writable, nothing throws', async () => {
  const warnings = []
  const handler = createControlHandler({ ctx: { fiber: { entry: { options: { id: 'context-builder', config: {} } } }, get: () => undefined }, warn: (m) => warnings.push(m), registry: { ruleNames: () => RULES, sourceIds: () => SOURCES } })
  const state = await call(handler, 'GET', '/state')
  assert.equal(state.json.writable, false)
  const res = await call(handler, 'POST', '/config', JSON.stringify({ patch: { scope: 'slot' } }))
  assert.equal(res.json.ok, false)
  assert.equal(res.json.code, 'not-writable')
  assert.equal(warnings.length, 0)
})

test('control handler: unknown endpoint is 404', async () => {
  const { handler } = makeHost({})
  const res = await call(handler, 'GET', '/nope')
  assert.equal(res.status, 404)
  assert.equal(res.json.code, 'not-found')
})

test('control handler: GET message returns the complete text of a live session message', async () => {
  const long = '开头' + 'x'.repeat(400) + '结尾'
  const events = new Map([
    [7, { type: 'user/message', seq: 7, data: { content: [{ type: 'text', text: '完整用户输入 ' + long }] } }],
    [8, { type: 'assistant/message', seq: 8, data: { message: { content: [
      { type: 'reasoning', text: 'HIDDEN-REASONING' },
      { type: 'text', text: '完整回答 ' + long },
    ] } } }],
    [9, { type: 'tool/result', seq: 9, data: { message: { content: [{ type: 'text', text: '工具完整输出 ' + long }] } } }],
    [10, { type: 'system/message', seq: 10, data: { message: { content: [{ type: 'text', text: 'system full text' }] } } }],
    [11, { type: 'step/end', seq: 11, data: {} }],
  ])
  const session = { eventAt: (seq) => events.get(seq) }
  const agents = { get: (id) => (id === 'session-1' ? { session } : undefined) }
  const { handler } = makeHost({}, agents)

  const user = await call(handler, 'GET', '/message?sessionId=session-1&seq=7')
  assert.equal(user.status, 200)
  assert.equal(user.json.ok, true)
  assert.equal(user.json.text, '完整用户输入 ' + long)
  assert.equal(user.json.chars, user.json.text.length)
  assert.ok(user.json.text.length > 160, 'the endpoint is not bounded to the preview limit')

  const assistant = await call(handler, 'GET', '/message?sessionId=session-1&seq=8')
  assert.equal(assistant.status, 200)
  assert.equal(assistant.json.text, '完整回答 ' + long, 'only model-visible text blocks, never reasoning')
  const tool = await call(handler, 'GET', '/message?sessionId=session-1&seq=9')
  assert.equal(tool.json.text, '工具完整输出 ' + long)
  const system = await call(handler, 'GET', '/message?sessionId=session-1&seq=10')
  assert.equal(system.json.text, 'system full text')

  // Sessions whose event lookup is log-backed still work.
  const pageSession = {
    eventAt: () => undefined,
    async readEvents(from, to) {
      assert.equal(from, 20)
      assert.equal(to, 21)
      return [{ type: 'assistant/message', seq: 20, data: { message: { content: [{ type: 'text', text: 'from the log page' }] } } }]
    },
  }
  const pageHandler = makeHost({}, { get: (id) => (id === 'session-2' ? { session: pageSession } : undefined) }).handler
  const paged = await call(pageHandler, 'GET', '/message?sessionId=session-2&seq=20')
  assert.equal(paged.status, 200)
  assert.equal(paged.json.text, 'from the log page')

  assert.equal((await call(handler, 'GET', '/message?sessionId=missing&seq=7')).status, 404)
  assert.equal((await call(handler, 'GET', '/message?sessionId=session-1&seq=999')).status, 404)
  assert.equal((await call(handler, 'GET', '/message?sessionId=session-1&seq=11')).status, 404, 'non-message events are refused')
  assert.equal((await call(handler, 'GET', '/message?seq=7')).status, 400)
  assert.equal((await call(handler, 'GET', '/message?sessionId=session-1&seq=nope')).status, 400)
  assert.equal((await call(handler, 'GET', '/message?sessionId=session-1&seq=-1')).status, 400)
})

test('plugin apply registers the control route on webServer (prefix, default auth) and keeps it while disabled', async () => {
  const plugin = await import('../index.js')
  const routes = []
  const listeners = []
  const provided = {}
  const webServer = { register: (route) => { routes.push(route); return () => {} } }
  const ctx = {
    logger: { warn() {} },
    provide: (name, value) => { provided[name] = value },
    on: (event, fn) => { if (event === 'agent/pre-step') listeners.push(fn); return () => {} },
    inject: (deps, callback) => {
      if (deps.includes('sessionProjections')) callback({ sessionProjections: { register: () => Promise.resolve({ stateOf: () => undefined }) } })
      if (deps.includes('webServer')) callback({ get: (name) => (name === 'webServer' ? webServer : undefined), effect: (fn) => fn() })
    },
  }
  plugin.apply(ctx, { enabled: false, scope: 'blank' })
  assert.equal(routes.length, 1, 'the route is registered even while the builder is switched off')
  assert.equal(routes[0].kind, 'prefix')
  assert.equal(routes[0].path, CONTROL_PATH)
  assert.equal(typeof routes[0].handler, 'function')
  assert.equal(routes[0].auth, undefined, 'no auth override: the webServer default (required sign-in) applies')
  assert.equal(listeners.length, 0, 'a disabled builder hooks no pre-step')
  assert.equal(typeof provided.contextBuilder.registerRule, 'function', 'the registry service is still exposed')

  routes.length = 0
  plugin.apply(ctx, { enabled: true, scope: 'blank' })
  assert.equal(routes.length, 1)
  assert.equal(listeners.length, 1, 'an enabled builder hooks agent/pre-step')
})

test('multi: the panel can switch to multi and save the complete lane list', () => {
  const raw = { enabled: true, scope: 'slot', rule: 'transcript' }
  let out = applyConfigPatch({ raw, patch: { scope: 'multi' }, rules: RULES, sources: SOURCES })
  assert.equal(out.ok, true)
  assert.equal(out.next.rule, undefined, 'a pinned single-slot rule is dropped when switching scope')
  const resolved = resolveConfig(out.next)
  assert.equal(resolved.rule, 'keyword')
  assert.deepEqual(resolved.slots.map(slot => slot.id), ['focus', 'recent'])
  assert.equal(publicConfig(resolved).budget, 7200)

  const edited = publicConfig(resolved).slots.map((slot, index) => ({
    ...slot,
    title: index === 0 ? '改过的名称' : slot.title,
    sources: ['session'],
    ...(index === 0 ? { maxChars: 777 } : { wholeChars: 4321 }),
  }))
  out = applyConfigPatch({ raw: { ...out.next }, patch: { slots: edited }, rules: RULES, sources: SOURCES })
  assert.equal(out.ok, true)
  assert.equal(out.next.slots[0].title, '改过的名称')
  assert.equal(out.next.slots[0].maxChars, 777)
  assert.equal(out.next.slots[0].sources[0], 'session')
  assert.equal(out.next.slots[1].wholeChars, 4321)
  const next = resolveConfig(out.next)
  assert.equal(publicConfig(next).budget, 777 + 4321)
  assert.equal(publicConfig(next).slots[0].title, '改过的名称')
  assert.ok(EDITABLE_FIELDS.includes('slots'))
})

test('multi: slot edits validate registration, uniqueness, bounds and title limits before writing', () => {
  const base = { enabled: true, scope: 'multi' }
  const slots = publicConfig(resolveConfig(base)).slots
  const patch = change => ({ slots: slots.map((slot, index) => index === 0 ? { ...slot, ...change } : slot) })
  let out = applyConfigPatch({ raw: base, patch: patch({ rule: 'nope' }), rules: RULES, sources: SOURCES })
  assert.equal(out.ok, false)
  assert.equal(out.code, 'unknown-rule')
  assert.equal(out.field, 'slots')
  out = applyConfigPatch({ raw: base, patch: patch({ sources: ['nope'] }), rules: RULES, sources: SOURCES })
  assert.equal(out.ok, false)
  assert.equal(out.code, 'unknown-source')
  for (const bad of [
    { rule: 'blank' },
    { id: 'recent' },
    { id: 'bad id' },
    { title: '   ' },
    { title: 'x'.repeat(81) },
    { maxChars: 99 },
    { wholeToolResults: -1 },
    { extra: true },
  ]) {
    out = applyConfigPatch({ raw: base, patch: patch(bad), rules: RULES, sources: SOURCES })
    assert.equal(out.ok, false, JSON.stringify(bad))
  }
  out = applyConfigPatch({ raw: base, patch: { slots: [] }, rules: RULES, sources: SOURCES })
  assert.equal(out.ok, false, 'multi cannot have zero lanes')
  out = applyConfigPatch({ raw: base, patch: { slots: Array.from({ length: SLOT_LIMIT + 1 }, (_, i) => ({ id: 's' + i })) }, rules: RULES, sources: SOURCES })
  assert.equal(out.ok, false, 'over the lane limit')
})

test('multi: control handler persists slots and reports source ids, lane counts and limits', async () => {
  const { handler, entry, edits } = makeHost({ enabled: true, scope: 'slot' })
  const switched = await call(handler, 'POST', '/config', JSON.stringify({ patch: { scope: 'multi' } }))
  assert.equal(switched.json.ok, true)
  assert.equal(switched.json.config.scope, 'multi')
  assert.equal(switched.json.config.slots.length, 2)
  assert.equal(switched.json.config.budget, 7200)
  assert.equal(edits.length, 1)

  const nextSlots = switched.json.config.slots.map((slot, index) => ({
    ...slot, ...(index === 0 ? { title: '关键信息', maxChars: 950 } : { rule: 'keyword', maxChars: 450 }),
  }))
  const saved = await call(handler, 'POST', '/config', JSON.stringify({ patch: { slots: nextSlots } }))
  assert.equal(saved.json.ok, true)
  assert.equal(saved.json.config.slots[0].title, '关键信息')
  assert.equal(saved.json.config.slots[1].rule, 'keyword')
  assert.equal(saved.json.config.budget, 1400)
  assert.equal(entry.options.config.slots.length, 2, 'persisted through configEditor, not a local mutation only')
  const state = await call(handler, 'GET', '/state')
  assert.deepEqual(state.json.sources, SOURCES)
  assert.equal(state.json.slotLimit.max, 8)
  assert.equal(state.json.defaults.slots.length, 2)

  const before = edits.length
  const refused = await call(handler, 'POST', '/config', JSON.stringify({ patch: { slots: [{ id: 'x', rule: 'missing' }] } }))
  assert.equal(refused.json.ok, false)
  assert.equal(refused.json.code, 'unknown-rule')
  assert.equal(edits.length, before, 'refused slot edit wrote nothing')
})

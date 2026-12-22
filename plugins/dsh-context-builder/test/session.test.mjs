/**
 * Integration test against the real DSH Session implementation (no mocks for
 * the log, surface, or validation). Run inside the DSH Electron runtime:
 *
 *   ELECTRON_RUN_AS_NODE=1 "<DeepSeek Harness.exe>" test/session.test.mjs
 */

import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'
import path from 'node:path'

// Resolve the host packages from the installed DSH runtime, not from the workspace.
const hostBase = process.env.DSH_INSTALL_DIR
  ?? 'C:/Users/shado/AppData/Local/Programs/DeepSeek Harness/resources/app.asar/dsh/node_modules/@deepseek-ai'
const requireFromHost = createRequire(path.join(hostBase, 'dsh/package.json'))

async function hostImport(name) {
  const manifest = requireFromHost.resolve(`${name}/package.json`)
  return import(pathToFileURL(path.join(path.dirname(manifest), 'lib/index.js')).href)
}

const llm = await hostImport('@deepseek-ai/dsh-llm')
const sessionPkg = await hostImport('@deepseek-ai/dsh-session')
const dataPkg = await hostImport('@deepseek-ai/dsh-session-data')
const storePkg = await hostImport('@deepseek-ai/dsh-session-store')

const plugin = await import(pathToFileURL(path.resolve(import.meta.dirname, '..', 'index.js')).href)
const { OMITTED_TEXT } = await import(pathToFileURL(path.resolve(import.meta.dirname, '..', 'lib', 'surface.js')).href)
const { TELEMETRY_VERSION, WHOLE_CHECK_EVENT } = await import(pathToFileURL(path.resolve(import.meta.dirname, '..', 'lib', 'telemetry.js')).href)

function newSession() {
  const id = 'session-context-builder-test'
  const log = sessionPkg.checkSessionLog(id, undefined, undefined, undefined, 'snapshot')
  const data = new dataPkg.ArraySessionData(log, {})
  return storePkg.Session.fromData(data, { mode: 'create' })
}

function userMessage(text) {
  return llm.createUserMessage({ content: [{ type: 'text', text }], source: { kind: 'user' } })
}

function assistantMessage(text, turn, step) {
  return {
    turn, step,
    message: {
      id: randomUUID(),
      role: 'assistant',
      content: [{ type: 'text', text }],
      source: { kind: 'model', provider: 'p', model: 'm' },
    },
  }
}

/** Seed a small real history: one user line and one assistant line. */
function seedHistory(session) {
  session.append('user/message', userMessage('what does the buildContext cache do?'), { surfaceOp: 'append' })
  session.append('assistant/message', assistantMessage('buildContext caches the token budget per step.', 1, 1), { surfaceOp: 'append' })
}

function makeHarness(overrides = {}) {
  const listeners = []
  const provided = {}
  const warnings = []
  const injections = []
  const registered = []
  const sessionProjections = {
    register: (definition) => { registered.push(definition); return Promise.resolve({ stateOf: () => undefined }) },
  }
  const ctx = {
    logger: { warn: (...args) => warnings.push(args.join(' ')) },
    provide: (name, value) => { provided[name] = value },
    on: (event, fn, opts) => { if (event === 'agent/pre-step') listeners.push({ fn, opts }); return () => {} },
    inject: (deps, callback) => {
      injections.push(deps)
      if (deps.includes('sessionProjections')) callback({ sessionProjections })
    },
    get: (name) => (name === 'sessionProjections' ? sessionProjections : undefined),
  }
  plugin.apply(ctx, { rule: 'keyword', maxEntries: 4, snippetChars: 120, maxChars: 400, ...overrides })
  assert.equal(listeners.length, 1)
  return { listener: listeners[0], provided, warnings, injections, registered }
}

async function runStep(session, listener, text, turn = 1, step = 1) {
  const agent = { session, status: 'running' }
  const human = userMessage(text)
  const decision = await listener.fn(
    { agent, messages: [human], turn, step, signal: new AbortController().signal, modelSelection: { provider: 'p', model: 'm' } },
    async () => ({ kind: 'enter', messages: [human] }),
  )
  // Emulate the loop: append the entered messages as ordinary appends.
  for (const message of decision.messages) session.append('user/message', message, { surfaceOp: 'append' })
  return decision
}

function builderNodes(session) {
  return session.surface.nodes
    .map(seq => session.eventAt(seq))
    .filter(event => event?.type === 'user/message' && event.data.source.kind === 'context-builder')
}

test('first build appends one context-builder node and the model sees it', async () => {
  const session = newSession()
  const { listener } = makeHarness()
  seedHistory(session)

  const decision = await runStep(session, listener, 'explain the buildContext cache')
  assert.equal(decision.kind, 'enter')
  assert.equal(decision.messages.length, 2)
  const built = builderNodes(session)
  assert.equal(built.length, 1)
  assert.equal(built[0].data.source.kind, 'context-builder')
  assert.equal(built[0].data.source.form, 'snapshot')
  assert.ok(built[0].data.content[0].text.includes('<system-reminder>'))
  assert.ok(built[0].data.source.sections.length >= 1)
})

test('second input replaces the previous node in place: exactly one slot remains', async () => {
  const session = newSession()
  const { listener } = makeHarness()
  seedHistory(session)

  await runStep(session, listener, 'buildContext cache details please')
  const first = builderNodes(session)
  assert.equal(first.length, 1)
  const firstSeq = first[0].seq

  await runStep(session, listener, 'another buildContext question')
  const after = builderNodes(session)
  assert.equal(after.length, 1, 'only the newest replaced node stays on the surface')
  assert.ok(after[0].seq !== firstSeq, 'a new event replaced the old node')
  assert.deepEqual(after[0].sourceEventSeqs, [firstSeq])
  assert.deepEqual(after[0].surfaceOp, { op: 'replace', startSeq: firstSeq, endSeq: firstSeq })
  // The shadowed event is still in the log for replay/inspection.
  assert.ok(session.eventAt(firstSeq) !== undefined)
  const derived = session.deriveMessages()
  const contextTexts = derived.filter(m => m.source?.kind === 'context-builder').map(m => m.content[0].text)
  assert.equal(contextTexts.length, 1)
  assert.equal(contextTexts[0], after[0].data.content[0].text)
})

test('identical rebuild is skipped (digest match, no write) — via a registered custom rule', async () => {
  const session = newSession()
  const { listener, provided } = makeHarness({ rule: 'stable' })
  assert.equal(typeof provided.contextBuilder?.registerRule, 'function', 'registry service is exposed')
  provided.contextBuilder.registerRule('stable', {
    select: () => [{ label: 'fixed', text: 'same every time' }],
  })
  seedHistory(session)
  await runStep(session, listener, 'first')
  const before = builderNodes(session)
  assert.equal(before.length, 1)
  const seqBefore = session.seq
  const agent = { session, status: 'running' }
  const human = userMessage('second unrelated words')
  const decision = await listener.fn(
    { agent, messages: [human], turn: 2, step: 1, signal: new AbortController().signal, modelSelection: { provider: 'p', model: 'm' } },
    async () => ({ kind: 'enter', messages: [human] }),
  )
  assert.equal(decision.messages.length, 1, 'nothing appended when the digest is unchanged')
  assert.equal(session.seq, seqBefore, 'no new event was written')
})

test('subagents are skipped and empty input is a no-op', async () => {
  const session = newSession()
  const { listener } = makeHarness({ skipSubagents: true })
  session.header  // read-only access smoke
  const human = userMessage('hello')
  const subagentSession = { header: { ...session.header, origin: 'subagent', delegationDepth: 1 }, surface: session.surface, readEvents: session.readEvents, append: session.append }
  const d = await listener.fn(
    { agent: { session: subagentSession, status: 'running' }, messages: [human], turn: 1, step: 1, signal: new AbortController().signal, modelSelection: { provider: 'p', model: 'm' } },
    async () => ({ kind: 'enter', messages: [human] }),
  )
  assert.equal(d.messages.length, 1)
  assert.equal(builderNodes(session).length, 0)
})

test('a duplicated slot from an old build is collapsed into a tombstone and only one slot stays', async () => {
  const session = newSession()
  const { listener } = makeHarness()
  seedHistory(session)
  await runStep(session, listener, 'buildContext cache details')
  const firstSlot = builderNodes(session)[0]

  // Simulate the pre-fix duplicate: push a copy of the slot to the very END of
  // the surface, then put the "real" current slot right after it.
  session.append('user/message', firstSlot.data, { surfaceOp: 'append' })
  const current = session.deriveMessages().find(m => m.source?.kind === 'context-builder')
  await runStep(session, listener, 'another buildContext question')

  const own = builderNodes(session)
  const live = own.filter(e => e.data.source.retired !== true)
  const retired = own.filter(e => e.data.source.retired === true)
  assert.equal(live.length, 1, 'exactly one live slot remains')
  assert.equal(retired.length, 1, 'the old duplicate became a tombstone')
  assert.ok(retired[0].data.content[0].text.includes('superseded'))
  assert.notEqual(live[0].seq, retired[0].seq)
})

test('reject decision passes through untouched', async () => {
  const session = newSession()
  const { listener } = makeHarness()
  const d = await listener.fn(
    { agent: { session, status: 'running' }, messages: [], turn: 1, step: 1, signal: new AbortController().signal, modelSelection: { provider: 'p', model: 'm' } },
    async () => ({ kind: 'reject' }),
  )
  assert.deepEqual(d, { kind: 'reject' })
  assert.equal(session.seq, 0)
})

/** A session whose surface starts with a real system prompt node. */
function newSessionWithSystemPrompt() {
  const session = newSession()
  const system = llm.createSystemMessage({
    content: [{ type: 'text', text: 'You are an AI agent powered by DeepSeek Harness.' }],
    source: { kind: 'system-prompt', sections: [] },
  })
  session.append('system/message', { turn: 1, step: 1, message: system }, { surfaceOp: 'append' })
  return session
}

test('whole scope: kept messages stay separate messages; nothing is merged into one snapshot', async () => {
  const session = newSessionWithSystemPrompt()
  const { listener } = makeHarness({ scope: 'whole', rule: 'transcript', wholeChars: 2000, wholeSnippetChars: 400 })
  seedHistory(session)
  const before = [...session.surface.nodes]
  assert.equal(before.length, 3, 'system prompt + seeded user + seeded assistant')

  const decision = await runStep(session, listener, 'explain the buildContext cache')
  assert.equal(decision.messages.length, 1, 'nothing extra rides the decision; writes are already on the surface')

  // Every seeded node fits the budget and is kept verbatim: the surface is
  // unchanged apart from the new human input appended by the loop.
  const nodes = session.surface.nodes
  assert.equal(nodes.length, 4, 'system prompt + seeded user + seeded assistant + this input')
  assert.deepEqual(nodes.slice(0, 3), before, 'kept nodes were not rewritten')
  const own = nodes.map(seq => session.eventAt(seq)).filter(event => event.data?.source?.kind === 'context-builder')
  assert.equal(own.length, 0, 'no snapshot was written when every node was kept verbatim')
  const derived = session.deriveMessages()
  assert.deepEqual(derived.map(m => m.role), ['system', 'user', 'assistant', 'user'])
  assert.equal(derived[1].content[0].text, 'what does the buildContext cache do?')
  assert.equal(derived[2].content[0].text, 'buildContext caches the token budget per step.')
  assert.equal(derived[3].source.kind, 'user')
})

test('whole scope: over-cap messages are rebuilt alone IN PLACE with their original roles', async () => {
  const session = newSessionWithSystemPrompt()
  const { listener } = makeHarness({ scope: 'whole', rule: 'transcript', wholeChars: 400, wholeSnippetChars: 30 })
  seedHistory(session)
  const oldAssistantSeq = session.surface.nodes[2]
  const built = await runStep(session, listener, 'x')
  assert.equal(built.messages.length, 1)
  const nodes = [...session.surface.nodes]
  assert.equal(nodes.length, 4, 'still one node per original message + this input')
  const replacements = nodes.map(seq => session.eventAt(seq)).filter(event => event.data?.source?.contextBuilder?.rebuilt === true)
  // The seeded user line (35 chars) and assistant line (47 chars) are both
  // longer than the 30-char snippet cap, so each is rebuilt individually. The
  // new human input is appended by the loop, not by the builder.
  assert.equal(replacements.length, 2, 'each over-cap node is rebuilt as its own message')
  for (const event of replacements) {
    assert.equal(event.surfaceOp.op, 'replace')
    assert.equal(event.surfaceOp.startSeq, event.surfaceOp.endSeq, 'single-node replace, never a whole-range merge')
    assert.ok(event.data.content[0].text.length <= 30)
    assert.ok(event.data.content[0].text.endsWith('…'))
  }
  const replacedUser = replacements.find(event => event.data.source.contextBuilder.originalRole === 'user')
  const replacedAssistant = replacements.find(event => event.data.source.contextBuilder.originalRole === 'assistant')
  assert.ok(replacedUser, 'the user node was rebuilt as its own user message')
  assert.equal(replacedUser.type, 'user/message')
  assert.equal(replacedUser.data.role, 'user')
  assert.equal(replacedUser.data.source.kind, 'user', 'the message remains a real user message, only annotated with rebuild provenance')
  assert.ok(replacedAssistant, 'the assistant node was rebuilt as its own assistant message')
  assert.equal(replacedAssistant.type, 'user/message', 'DSH forbids assistant/message replacements; the envelope carries role assistant')
  assert.equal(replacedAssistant.data.role, 'assistant')
  assert.equal(replacedAssistant.data.source.kind, 'model')
  assert.ok(Array.isArray(replacedAssistant.data.content))
  assert.deepEqual(replacedAssistant.surfaceOp, { op: 'replace', startSeq: oldAssistantSeq, endSeq: oldAssistantSeq })
  assert.equal(replacedAssistant.data.source.contextBuilder.originalSeq, oldAssistantSeq)
  assert.equal(session.eventAt(nodes[0]).type, 'system/message')
  assert.equal(session.eventAt(nodes.at(-1)).data.source.kind, 'user')
  const derived = session.deriveMessages()
  assert.deepEqual(derived.map(m => m.role), ['system', 'user', 'assistant', 'user'], 'roles and message order are preserved')
  assert.equal(derived[1].id, replacedUser.data.id)
  assert.equal(derived[2].id, replacedAssistant.data.id)
  assert.equal(derived[2].source.kind, 'model')
  assert.equal(derived.at(-1).source.kind, 'user')
})

test('whole scope: nodes within the cap are left completely untouched', async () => {
  const session = newSessionWithSystemPrompt()
  const { listener } = makeHarness({ scope: 'whole', rule: 'transcript', wholeChars: 400, wholeSnippetChars: 200 })
  seedHistory(session)
  const before = [...session.surface.nodes]
  await runStep(session, listener, 'x')
  assert.deepEqual(session.surface.nodes.slice(0, 3), before, 'every kept node stayed exactly as it was')
  const own = session.surface.nodes.map(seq => session.eventAt(seq)).filter(event => event.data?.source?.kind === 'context-builder')
  assert.equal(own.length, 0, 'no rewrite when everything fits')
})

test('whole scope: a second input rechecks the whole surface but does not rewrite already-fitting messages', async () => {
  const session = newSessionWithSystemPrompt()
  const { listener } = makeHarness({ scope: 'whole', rule: 'transcript', wholeChars: 400, wholeSnippetChars: 30 })
  seedHistory(session)
  await runStep(session, listener, 'first whole question')
  const afterFirst = [...session.surface.nodes]

  await runStep(session, listener, 'second whole question')
  const afterSecond = [...session.surface.nodes]
  // The first question's answer (now far over the 30-char snippet cap) is
  // trimmed again; the newest input gets appended as usual.
  assert.equal(afterSecond.length, afterFirst.length + 1, 'same number of original nodes + the new input')
  const own = afterSecond.map(seq => session.eventAt(seq)).filter(event => event.data?.source?.contextBuilder?.rebuilt === true)
  assert.equal(own.length, 2, 'the first turn rebuilt the two over-cap messages; the second found them already within the cap')
  for (const event of own) assert.equal(event.surfaceOp.op, 'replace')
  assert.deepEqual(session.deriveMessages().map(message => message.role), ['system', 'user', 'assistant', 'user', 'user'])
  assert.equal(session.deriveMessages().at(-1).source.kind, 'user')
})

test('whole scope: the transcript keeps the newest tool results and drops the rest', async () => {
  const session = newSessionWithSystemPrompt()
  const { listener } = makeHarness({ scope: 'whole', rule: 'transcript', wholeChars: 3000, wholeSnippetChars: 500, wholeToolResults: 1 })
  seedHistory(session)
  // Two tool results via real events.
  for (let index = 0; index < 2; index++) {
    const callId = `call-${index}`
    session.append('assistant/message', assistantMessage('calling tool', 1, index + 1), { surfaceOp: 'append' })
    session.append('tool/result', {
      turn: 1, step: index + 1,
      message: { id: randomUUID(), role: 'tool', content: [{ type: 'text', text: `tool output number ${index}` }], toolCallId: callId, source: { kind: 'tool', callId } },
    }, { surfaceOp: 'append' })
  }
  // Both results fit the char budget, but wholeToolResults=1 allows only the
  // newest. With everything kept verbatim nothing is rewritten (the old result
  // stays as it was); tighten the caps to force a rebuild where only the
  // newest result is kept.
  const tiny = newSessionWithSystemPrompt()
  const tight = makeHarness({ scope: 'whole', rule: 'transcript', wholeChars: 700, wholeSnippetChars: 20, wholeToolResults: 1 })
  seedHistory(tiny)
  for (let index = 0; index < 2; index++) {
    const callId = `call-${index}`
    tiny.append('assistant/message', assistantMessage('calling ' + 'y'.repeat(40), 1, index + 1), { surfaceOp: 'append' })
    tiny.append('tool/result', {
      turn: 1, step: index + 1,
      message: { id: randomUUID(), role: 'tool', content: [{ type: 'text', text: `tool output number ${index}` }], toolCallId: callId, source: { kind: 'tool', callId } },
    }, { surfaceOp: 'append' })
  }
  await runStep(tiny, tight.listener, 'what did the tool say?')
  const texts = tiny.deriveMessages().map(message => message.content.map(block => block.text ?? '').join(''))
  assert.ok(texts.some(text => text.startsWith('tool output number 1')), 'the newest tool result is kept')
  assert.ok(!texts.some(text => text.includes('tool output number 0')), 'the older tool result is not in the rebuilt history')
})

test('blank scope: the rebuilt snapshot carries NOTHING from the earlier conversation', async () => {
  const session = newSessionWithSystemPrompt()
  // rule: undefined → the scope's own default ("blank"); no rule is consulted.
  const { listener, provided } = makeHarness({ scope: 'blank', wholeChars: 20000, rule: undefined })
  // A source that would scream if it were ever consulted.
  provided.contextBuilder.registerSource('loud', { gather: async () => { throw new Error('blank scope must not read sources') } })
  seedHistory(session)
  session.append('assistant/message', assistantMessage('UNIQUE-OLD-ANSWER-TOKEN', 1, 2), { surfaceOp: 'append' })
  const before = [...session.surface.nodes]

  const decision = await runStep(session, listener, 'brand new question')
  assert.equal(decision.messages.length, 1, 'the replace is already written; the decision stays clean')

  const nodes = session.surface.nodes
  assert.equal(nodes.length, 3, 'system prompt + rebuilt notice + this input')
  const built = session.eventAt(nodes[1])
  assert.equal(built.data.source.kind, 'context-builder')
  assert.equal(built.data.source.scope, 'blank')
  assert.equal(built.data.source.rule, 'blank')
  const text = built.data.content[0].text
  for (const old of ['buildContext', 'UNIQUE-OLD-ANSWER-TOKEN', 'what does the buildContext cache do?']) {
    assert.ok(!text.includes(old), `old conversation text "${old}" must not be passed on`)
  }
  assert.ok(text.includes('NOT included'))
  assert.equal(built.data.source.sections.length, 1)
  // Everything after the system prompt was superseded, as in whole mode.
  assert.deepEqual(built.surfaceOp, { op: 'replace', startSeq: before[1], endSeq: before[before.length - 1] })
  assert.deepEqual(built.sourceEventSeqs, before.slice(1))
  const derived = session.deriveMessages()
  assert.equal(derived.length, 3)
  assert.equal(derived[0].role, 'system')
  assert.equal(derived[1].source.kind, 'context-builder')
  assert.equal(derived[1].content[0].text, text)
  assert.equal(derived[2].source.kind, 'user')
  // The old events are still in the durable log (replay is intact).
  assert.ok(session.eventAt(nodes[0]) !== undefined)
})

test('blank scope: a second input replaces the previous snapshot again', async () => {
  const session = newSessionWithSystemPrompt()
  const { listener } = makeHarness({ scope: 'blank' })
  seedHistory(session)
  await runStep(session, listener, 'first blank question')
  const first = session.surface.nodes[1]
  const before = [...session.surface.nodes]

  await runStep(session, listener, 'second blank question')
  assert.equal(session.surface.nodes.length, 3)
  const second = session.surface.nodes[1]
  assert.notEqual(second, first)
  const event = session.eventAt(second)
  assert.deepEqual(event.surfaceOp, { op: 'replace', startSeq: before[1], endSeq: before[before.length - 1] })
  assert.ok(!event.data.content[0].text.includes('first blank question'), 'the earlier input is not carried forward')
  const own = session.surface.nodes.map(s => session.eventAt(s)).filter(e => e.data?.source?.kind === 'context-builder')
  assert.equal(own.length, 1)
})

test('blank scope: telemetry reports scope blank and no budget', async () => {
  const session = newSessionWithSystemPrompt()
  const { listener, registered } = makeHarness({ scope: 'blank' })
  const definition = registered[0]
  seedHistory(session)
  await runStep(session, listener, 'blank question')
  let state = definition.init(session.header, 0)
  for (const event of session.snapshotEvents(0, session.seq)) state = definition.apply(state, event)
  assert.equal(state.config.scope, 'blank')
  assert.equal(state.config.budget, 0, 'a blank rebuild has no character budget')
  assert.equal(state.slot.scope, 'blank')
  assert.equal(state.slot.mode, 'replace')
  assert.ok(state.slot.superseded >= 2)
  assert.equal(state.slot.sections.length, 1)
})

test('telemetry projection folds the real log into the client view', async () => {
  const session = newSession()
  const { listener, registered } = makeHarness()
  assert.equal(registered.length, 1, 'the host registers one projection definition')
  const definition = registered[0]
  assert.equal(definition.key, 'contextBuilder')
  assert.ok(definition.wire && typeof definition.wire.view === 'function')

  const events = () => session.snapshotEvents(0, session.seq)
  const fold = () => {
    let state = definition.init(session.header, 0)
    for (const event of events()) state = definition.apply(state, event)
    return state
  }
  const initial = fold()
  assert.equal(initial.builds, 0)
  assert.equal(initial.slot, null)
  assert.equal(definition.stateSchema.parse(JSON.parse(JSON.stringify(initial))).builds, 0)

  seedHistory(session)
  session.append('turn/start', { turn: 1 })
  await runStep(session, listener, 'buildContext cache details')
  const first = fold()
  assert.equal(first.builds, 1)
  assert.equal(first.appends, 1)
  assert.equal(first.replaces, 0)
  assert.equal(first.turns, 1)
  assert.equal(first.inputs, 2, 'the seeded user line plus this step input')
  assert.equal(first.slot.mode, 'append')
  assert.ok(first.slot.chars > 0)
  assert.ok(first.slot.sections.length >= 1)
  assert.ok(first.slot.sections[0].name.length > 0)
  assert.equal(first.history.length, 1)

  await runStep(session, listener, 'another buildContext question')
  const second = fold()
  assert.equal(second.builds, 2)
  assert.equal(second.replaces, 1)
  assert.equal(second.slot.mode, 'replace')
  assert.equal(second.slot.replacedSeq, first.slot.seq)
  assert.equal(second.history.length, 2)

  // The wire view is the same plain JSON the client renders.
  const view = definition.wire.view(second)
  assert.equal(JSON.parse(JSON.stringify(view)).slot.seq, second.slot.seq)
  assert.equal(definition.wire.summary, false)

  // Replaying the same log yields the same value (no hidden state).
  assert.deepEqual(JSON.parse(JSON.stringify(fold())), JSON.parse(JSON.stringify(second)))
})

test('multi scope: each configured lane appends its own snapshot, with independent selectors', async () => {
  const session = newSession()
  const { listener } = makeHarness({ scope: 'multi' })
  seedHistory(session)

  const decision = await runStep(session, listener, 'explain the buildContext cache')
  assert.equal(decision.kind, 'enter')
  assert.equal(decision.messages.length, 3, 'the human message plus one snapshot per lane')
  const built = builderNodes(session)
  assert.deepEqual(built.map(event => event.data.source.slotId).sort(), ['focus', 'recent'])
  for (const event of built) {
    assert.equal(event.data.source.kind, 'context-builder')
    assert.equal(event.data.source.scope, 'multi')
    assert.ok(event.surfaceOp === 'append' || event.surfaceOp === undefined, 'a fresh lane rides the normal append path')
    assert.ok(event.data.source.slotTitle.length > 0)
    assert.ok(event.data.content[0].text.includes(`context slot (${event.data.source.slotId})`))
  }
  const focus = built.find(event => event.data.source.slotId === 'focus')
  const recent = built.find(event => event.data.source.slotId === 'recent')
  assert.equal(focus.data.source.rule, 'keyword')
  assert.equal(recent.data.source.rule, 'transcript')
  assert.ok(recent.data.content[0].text.includes('what does the buildContext cache do?'), 'transcript lane reads the conversation from the durable log')
  assert.notEqual(focus.data.source.digest, recent.data.source.digest)

  const derived = session.deriveMessages()
  assert.equal(derived.filter(message => message.source?.kind === 'context-builder').length, 2)
  assert.equal(derived.some(message => message.source?.kind === 'user'), true)
})

test('multi scope: updating lanes replaces only their own previous snapshots', async () => {
  const session = newSession()
  const { listener } = makeHarness({ scope: 'multi' })
  seedHistory(session)
  await runStep(session, listener, 'first buildContext question')
  const first = builderNodes(session)
  assert.equal(first.length, 2)
  const oldFocus = first.find(event => event.data.source.slotId === 'focus').seq
  const oldRecent = first.find(event => event.data.source.slotId === 'recent').seq

  await runStep(session, listener, 'second buildContext question with more words')
  const second = builderNodes(session)
  assert.equal(second.length, 2, 'still one live snapshot per lane, not a growing pile')
  const newFocus = second.find(event => event.data.source.slotId === 'focus')
  const newRecent = second.find(event => event.data.source.slotId === 'recent')
  assert.notEqual(newFocus.seq, oldFocus)
  assert.deepEqual(newFocus.surfaceOp, { op: 'replace', startSeq: oldFocus, endSeq: oldFocus })
  assert.deepEqual(newFocus.sourceEventSeqs, [oldFocus])
  if (newRecent.seq !== oldRecent) {
    assert.deepEqual(newRecent.surfaceOp, { op: 'replace', startSeq: oldRecent, endSeq: oldRecent })
    assert.deepEqual(newRecent.sourceEventSeqs, [oldRecent])
  }
  assert.equal(session.eventAt(oldFocus).data.source.slotId, 'focus', 'the shadowed event stays in the log')
  assert.equal(session.deriveMessages().filter(message => message.source?.kind === 'context-builder').length, 2)
})

test('multi scope: one unchanged lane keeps its node while another lane rebuilds', async () => {
  const session = newSession()
  const harness = makeHarness({
    scope: 'multi',
    slots: [
      { id: 'stable', title: '稳定槽位', rule: 'stable-rule' },
      { id: 'moving', title: '变化槽位', rule: 'moving-rule' },
    ],
  })
  harness.provided.contextBuilder.registerRule('stable-rule', { select: () => [{ label: '固定', text: 'never changes' }] })
  let movingCount = 0
  harness.provided.contextBuilder.registerRule('moving-rule', { select: () => [{ label: '变化', text: 'version ' + (++movingCount) }] })
  seedHistory(session)
  await runStep(session, harness.listener, 'first input')
  const first = builderNodes(session)
  const stableSeq = first.find(event => event.data.source.slotId === 'stable').seq
  const movingSeq = first.find(event => event.data.source.slotId === 'moving').seq
  assert.equal(first.length, 2)

  await runStep(session, harness.listener, 'second input')
  const after = builderNodes(session)
  assert.equal(after.length, 2)
  assert.equal(after.find(event => event.data.source.slotId === 'stable').seq, stableSeq, 'unchanged digest wrote nothing for stable')
  const moved = after.find(event => event.data.source.slotId === 'moving')
  assert.notEqual(moved.seq, movingSeq)
  assert.deepEqual(moved.sourceEventSeqs, [movingSeq])
  assert.ok(moved.data.content[0].text.includes('version 2'))
})

test('multi scope: duplicates are tombstoned per lane and a removed lane is retired', async () => {
  const session = newSession()
  const { listener } = makeHarness({ scope: 'multi' })
  seedHistory(session)
  await runStep(session, listener, 'first buildContext question')
  const firstFocus = builderNodes(session).find(event => event.data.source.slotId === 'focus')
  // A leftover duplicate in the focus lane, newer than the real one.
  session.append('user/message', firstFocus.data, { surfaceOp: 'append' })
  await runStep(session, listener, 'second buildContext question')
  const focusNodes = builderNodes(session).filter(event => event.data.source.slotId === 'focus' || event.data.source.retired === true)
  const focusLive = focusNodes.filter(event => event.data.source.retired !== true)
  assert.equal(focusLive.length, 1)
  assert.ok(focusNodes.some(event => event.data.source.retired === true && /same slot/.test(event.data.content[0].text)), 'only the older duplicate became a tombstone')
  assert.equal(builderNodes(session).filter(event => event.data.source.slotId === 'recent' && event.data.source.retired !== true).length, 1)

  // A new configuration removes `recent`; the next input retires its old node.
  const narrowed = makeHarness({ scope: 'multi', slots: [{ id: 'focus', title: '重点回顾', rule: 'none-rule' }] })
  narrowed.provided.contextBuilder.registerRule('none-rule', { select: () => [] })
  await runStep(session, narrowed.listener, 'a question without a selected focus snippet')
  const recentLive = builderNodes(session).filter(event => event.data.source.slotId === 'recent')
  assert.equal(recentLive.length, 1)
  assert.equal(recentLive[0].data.source.retired, true, 'removing a lane retires its previous snapshot')
  assert.ok(recentLive[0].data.content[0].text.includes('no longer part of a configured slot'))
  assert.equal(builderNodes(session).filter(event => event.data.source.retired !== true).every(event => event.data.source.slotId === 'focus'), true)
})

test('multi scope: real telemetry reports every lane and the per-lane budgets', async () => {
  const session = newSession()
  const { listener, registered } = makeHarness({ scope: 'multi' })
  seedHistory(session)
  await runStep(session, listener, 'first buildContext question')
  const definition = registered[0]
  const fold = () => {
    let state = definition.init(session.header, 0)
    for (const event of session.snapshotEvents(0, session.seq)) state = definition.apply(state, event)
    return state
  }
  let state = fold()
  assert.equal(definition.stateVersion, TELEMETRY_VERSION)
  assert.equal(state.config.scope, 'multi')
  assert.equal(state.config.budget, 6400, 'the harness sets maxChars=400; the recent lane keeps its wholeChars=6000')
  assert.deepEqual(Object.keys(state.slots).sort(), ['focus', 'recent'])
  assert.equal(state.slots.focus.budget, 400)
  assert.equal(state.slots.focus.rule, 'keyword')
  assert.equal(state.slots.recent.budget, 6000)
  assert.equal(state.slots.recent.rule, 'transcript')
  assert.equal(state.builds, 2)
  assert.equal(state.appends, 2)
  assert.equal(state.history.length, 2)
  assert.equal(state.history.every(row => typeof row.slotTitle === 'string'), true)
  assert.equal(definition.stateSchema.parse(JSON.parse(JSON.stringify(state))).slots.focus.slotId, 'focus')

  await runStep(session, listener, 'second buildContext question')
  state = fold()
  assert.equal(builderNodes(session).length, 2)
  assert.equal(state.builds, 4)
  assert.ok(state.replaces >= 1)
  assert.deepEqual(JSON.parse(JSON.stringify(fold())), JSON.parse(JSON.stringify(state)), 'pure replay')
})

test('multi scope: every lane sees the same claimed messages, never a snapshot from an earlier lane', async () => {
  const session = newSession()
  const harness = makeHarness({
    scope: 'multi',
    sources: ['probe'],
    slots: [
      { id: 'first', title: '第一槽位', rule: 'echo', sources: ['probe'] },
      { id: 'second', title: '第二槽位', rule: 'echo', sources: ['probe'] },
    ],
  })
  harness.provided.contextBuilder.registerSource('probe', {
    gather: ({ messages }) => [{
      label: 'claimed messages',
      text: 'count=' + messages.length + '; kinds=' + messages.map(message => message?.source?.kind).join(','),
    }],
  })
  harness.provided.contextBuilder.registerRule('echo', {
    select: ({ contributions }) => contributions,
  })
  seedHistory(session)

  await runStep(session, harness.listener, 'first lane independence probe')
  const built = builderNodes(session).filter(event => event.data.source.scope === 'multi')
  assert.equal(built.length, 2)
  for (const event of built) {
    const text = event.data.content[0].text
    assert.ok(text.includes('count=1; kinds=user'), event.data.source.slotId + ' saw only the claimed human message')
    assert.ok(!text.includes('kind=context-builder'), "a lane never reads another lane's freshly built reminder")
  }
  assert.deepEqual(built.map(event => event.data.source.slotId), ['first', 'second'], 'configured order is preserved in the decision')
})

test('multi scope: one lane failing or selecting nothing does not erase or block another lane', async () => {
  const session = newSession()
  const harness = makeHarness({
    scope: 'multi',
    slots: [
      { id: 'broken', title: '会失败', rule: 'flaky' },
      { id: 'healthy', title: '正常', rule: 'flaky' },
    ],
  })
  let calls = 0
  harness.provided.contextBuilder.registerRule('flaky', {
    select: ({ config }) => {
      calls += 1
      if (config.id === 'broken' && calls > 2) throw new Error('deliberate lane failure')
      return [{ label: '本槽位', text: config.id === 'healthy' ? 'healthy v' + calls : 'broken v' + calls }]
    },
  })
  seedHistory(session)

  await runStep(session, harness.listener, 'first input')
  const first = builderNodes(session).filter(event => event.data.source.scope === 'multi')
  assert.equal(first.length, 2)
  const brokenSeq = first.find(event => event.data.source.slotId === 'broken').seq
  const healthySeq = first.find(event => event.data.source.slotId === 'healthy').seq
  assert.ok(first.find(event => event.data.source.slotId === 'broken').data.content[0].text.includes('broken v1'))
  assert.ok(first.find(event => event.data.source.slotId === 'healthy').data.content[0].text.includes('healthy v2'))

  const decision = await runStep(session, harness.listener, 'second input')
  assert.equal(decision.kind, 'enter')
  const second = builderNodes(session).filter(event => event.data.source.scope === 'multi')
  assert.equal(second.length, 2)
  const brokenAfter = second.find(event => event.data.source.slotId === 'broken')
  const healthyAfter = second.find(event => event.data.source.slotId === 'healthy')
  assert.equal(brokenAfter.seq, brokenSeq, 'failed lane keeps its previous snapshot')
  assert.ok(brokenAfter.data.content[0].text.includes('broken v1'))
  assert.notEqual(healthyAfter.seq, healthySeq)
  assert.deepEqual(healthyAfter.sourceEventSeqs, [healthySeq], 'healthy lane replaces only its own previous node')
  assert.ok(healthyAfter.data.content[0].text.includes('healthy v4'))
  assert.equal(session.deriveMessages().filter(message => message.source?.kind === 'context-builder').length, 2)
  assert.equal(harness.warnings.some(line => line.includes('[slot broken]') && line.includes('deliberate lane failure')), true)
})

test('multi scope: switching to whole retires the old lane nodes and leaves no stale lane', async () => {
  const session = newSession()
  const multi = makeHarness({ scope: 'multi' })
  seedHistory(session)
  const definition = multi.registered[0]
  const fold = () => {
    let state = definition.init(session.header, 0)
    for (const event of session.snapshotEvents(0, session.seq)) state = definition.apply(state, event)
    return state
  }
  await runStep(session, multi.listener, 'first buildContext question')
  assert.deepEqual(Object.keys(fold().slots).sort(), ['focus', 'recent'])
  const laneSeqs = builderNodes(session).map(event => event.seq)

  // A whole rebuild with a cap that forces node rewrites. The old multi lane
  // nodes are previous builder snapshots rather than conversation: the whole
  // pass retires each of them to an empty notice, so the model never reads
  // stale lane snapshots next to the rebuilt history.
  const whole = makeHarness({ scope: 'whole', wholeChars: 300, wholeSnippetChars: 20 })
  await runStep(session, whole.listener, 'second buildContext question')
  const state = fold()
  const liveLanes = Object.entries(state.slots ?? {}).filter(([, record]) => !record?.retired)
  assert.deepEqual(liveLanes, [], 'no named lane stays active')
  assert.equal(state.slot, null, 'no shared slot alias points at a retired lane')
  for (const seq of laneSeqs) {
    const event = session.eventAt(seq) && session.surface.nodes.includes(seq) ? session.eventAt(seq) : null
    if (event === null) continue
    // Either old lane node was retired by a tombstone or replaced by an empty
    // whole-surface notice; either way the model no longer reads the old text.
    const retired = event.data.source?.retired === true || (event.data.source?.discarded === true && event.data.content.length === 0)
    assert.ok(retired, `lane node ${seq} was retired (${event.data.source?.retired === true ? 'tombstone' : 'empty notice'})`)
  }
  const texts = session.deriveMessages().map(message => message.content.map(block => block.text ?? '').join(''))
  assert.ok(texts.every(text => !text.includes('context snapshot') && !text.includes('context slot (')), 'stale lane snapshots and tombstones are not shown as messages')
  assert.ok(session.deriveMessages().some(message => message.source?.kind === 'user' && message.content[0]?.text === 'second buildContext question'))
})

/** A realistic assistant turn with reasoning, visible text and a tool call. */
function richAssistant(text, toolCallId = 'call-keep', turn = 1, step = 1) {
  return {
    turn,
    step,
    message: {
      id: randomUUID(),
      role: 'assistant',
      content: [
        { type: 'reasoning', text: 'PRIVATE-REASONING-BLOCK' },
        { type: 'text', text },
        { type: 'tool-call', id: toolCallId, name: 'pwsh', arguments: '{"command":"echo hi"}' },
      ],
      source: { kind: 'model', provider: 'p', model: 'm' },
    },
  }
}

test('whole default: the all strategy keeps every message byte-for-byte (tiny caps do not matter)', async () => {
  const session = newSessionWithSystemPrompt()
  // rule: undefined makes the scope default apply: whole -> all.
  const harness = makeHarness({ scope: 'whole', rule: undefined, wholeChars: 100, wholeSnippetChars: 20, wholeToolResults: 0 })
  assert.ok(harness.provided.contextBuilder.ruleNames().includes('all'), 'the identity strategy is registered')
  seedHistory(session)
  session.append('assistant/message', richAssistant('ASSISTANT-ANSWER ' + 'a'.repeat(80), 'call-identity'), { surfaceOp: 'append' })
  session.append('tool/result', {
    turn: 1, step: 1,
    message: {
      id: randomUUID(), role: 'tool', toolCallId: 'call-identity',
      content: [{ type: 'text', text: 'TOOL-OUTPUT ' + 't'.repeat(80) }],
      source: { kind: 'tool', callId: 'call-identity' },
    },
  }, { surfaceOp: 'append' })

  const beforeNodes = [...session.surface.nodes]
  const beforeMessages = session.deriveMessages()
  const beforeSeq = session.seq
  const beforeEvents = session.snapshotEvents(0, session.seq).map(event => JSON.stringify(event.data))

  await runStep(session, harness.listener, 'new input')

  assert.deepEqual(session.surface.nodes.slice(0, beforeNodes.length), beforeNodes, 'no standing node is replaced')
  assert.equal(session.seq, beforeSeq + 2, 'only the ignorable check record and the new human message are added')
  assert.equal(session.eventAt(beforeSeq).type, WHOLE_CHECK_EVENT)
  assert.equal(session.eventAt(beforeSeq).ignorable, true)
  assert.equal(session.eventAt(beforeSeq).surfaceOp, undefined)
  assert.deepEqual(session.snapshotEvents(0, beforeSeq).map(event => JSON.stringify(event.data)), beforeEvents, 'not even an unchanged message is rewritten')
  const after = session.deriveMessages()
  assert.deepEqual(after.slice(0, beforeMessages.length), beforeMessages, 'same ids, roles, content blocks and sources')
  assert.deepEqual(after.map(message => message.role), ['system', 'user', 'assistant', 'assistant', 'tool', 'user'])
  assert.equal(after[2].content[0].text, 'buildContext caches the token budget per step.')
  assert.equal(after[3].content[1].text, 'ASSISTANT-ANSWER ' + 'a'.repeat(80))
  assert.equal(after[4].content[0].text, 'TOOL-OUTPUT ' + 't'.repeat(80))
  assert.ok(session.surface.nodes.every(seq => {
    const message = session.deriveEventMessage(session.eventAt(seq))
    return message === null || message.source?.contextBuilder === undefined
  }), 'no rebuilt message or provenance marker was written')

  // The pass itself is recorded (ignorable, off-surface) so telemetry can
  // distinguish "checked, nothing rewritten" from "never ran".
  const definition = harness.registered[0]
  let folded = definition.init(session.header, 0)
  for (const event of session.snapshotEvents(0, session.seq)) folded = definition.apply(folded, event)
  assert.equal(folded.slot, null, 'whole rebuild has no single replaceable slot')
  assert.equal(folded.builds, 0, 'no message was rewritten')
  assert.equal(folded.wholeChecks, 2, 'the seeded human input plus this pass')
  assert.equal(folded.wholeRewrites, 0)
  assert.equal(folded.lastWhole.rule, 'all')
  assert.equal(folded.lastWhole.rewritten, 0)
  assert.equal(folded.lastWhole.kept, 4)
  assert.deepEqual(folded.lastWhole.messages.map(message => [message.role, message.kind, message.status]), [
    ['system', 'system', 'fixed'],
    ['user', 'user', 'kept'],
    ['assistant', 'assistant', 'kept'],
    ['assistant', 'assistant', 'kept'],
    ['tool', 'tool', 'kept'],
    ['user', 'incoming', 'incoming'],
  ], 'every model-visible message is listed even though nothing was rewritten')
  assert.equal(folded.lastWhole.messages[0].preview, 'You are an AI agent powered by DeepSeek Harness.')
  assert.equal(folded.lastWhole.messages[1].preview, 'what does the buildContext cache do?')
  assert.equal(folded.lastWhole.messages[4].chars, 'TOOL-OUTPUT '.length + 80)
  assert.ok(folded.lastWhole.messages[4].preview.startsWith('TOOL-OUTPUT '), 'untouched tool results keep their preview')
  assert.equal(folded.lastWhole.messages[5].preview, 'new input', 'the incoming human message is the last row')
})

test('whole: message summaries keep their original turn numbers across a rewrite', async () => {
  const session = newSessionWithSystemPrompt()
  const harness = makeHarness({ scope: 'whole', rule: 'pick-last' })
  harness.provided.contextBuilder.registerRule('pick-last', {
    select: ({ contributions }) => contributions.slice(-1),
  })
  session.append('turn/start', { turn: 1 })
  session.append('user/message', userMessage('first question'), { surfaceOp: 'append' })
  session.append('assistant/message', assistantMessage('first answer', 1, 1), { surfaceOp: 'append' })
  session.append('turn/start', { turn: 2 })
  session.append('user/message', userMessage('second question'), { surfaceOp: 'append' })
  session.append('assistant/message', assistantMessage('second answer', 2, 1), { surfaceOp: 'append' })

  const definition = harness.registered[0]
  const readTelemetry = () => {
    let state = definition.init(session.header, 0)
    for (const event of session.snapshotEvents(0, session.seq)) state = definition.apply(state, event)
    return state
  }

  session.append('turn/start', { turn: 3 })
  await runStep(session, harness.listener, 'third question', 3, 1)
  const first = readTelemetry()
  assert.deepEqual(first.lastWhole.messages.map(message => [message.kind, message.status]), [
    ['system', 'fixed'],
    ['user', 'omitted'],
    ['assistant', 'omitted'],
    ['user', 'omitted'],
    ['assistant', 'kept'],
    ['incoming', 'incoming'],
  ], 'the fixture really rewrote some messages before the grouping check')
  assert.deepEqual(first.lastWhole.messages.map(message => message.turn), [1, 1, 1, 2, 2, 3],
    'every row carries the turn the message belongs to; incoming uses the current pre-step turn')
  const originalUserSeq = first.lastWhole.messages[1].seq

  session.append('turn/start', { turn: 4 })
  await runStep(session, harness.listener, 'fourth question', 4, 1)
  const second = readTelemetry()
  assert.deepEqual(second.lastWhole.messages.map(message => message.turn), [1, 1, 1, 2, 2, 3, 4],
    'rewritten replacements inherit the original turn instead of the turn that rewrote them')
  assert.notEqual(second.lastWhole.messages[1].seq, originalUserSeq, 'the first user row is now a replacement event')
  assert.equal(second.lastWhole.messages[1].status, 'omitted')
  assert.equal(second.lastWhole.messages[2].turn, 1, 'the assistant replacement also stays in its original turn')
})

test('whole: a replaced first message still finds its turn below the read window', async () => {
  const session = newSession()
  const harness = makeHarness({ scope: 'whole', rule: 'pick-last' })
  harness.provided.contextBuilder.registerRule('pick-last', {
    select: ({ contributions }) => contributions.slice(-1),
  })
  const definition = harness.registered[0]
  const fold = () => {
    let state = definition.init(session.header, 0)
    for (const event of session.snapshotEvents(0, session.seq)) state = definition.apply(state, event)
    return state
  }

  session.append('turn/start', { turn: 1 })
  session.append('user/message', userMessage('first question'), { surfaceOp: 'append' })
  session.append('assistant/message', assistantMessage('first answer', 1, 1), { surfaceOp: 'append' })
  session.append('turn/start', { turn: 2 })
  await runStep(session, harness.listener, 'second question', 2, 1)
  const first = fold()
  assert.deepEqual(first.lastWhole.messages.map(message => [message.kind, message.status, message.turn]), [
    ['user', 'omitted', 1],
    ['assistant', 'kept', 1],
    ['incoming', 'incoming', 2],
  ], 'the first pass finds turn/start before the smallest remaining node seq')

  session.append('turn/start', { turn: 3 })
  await runStep(session, harness.listener, 'third question', 3, 1)
  const second = fold()
  assert.deepEqual(second.lastWhole.messages.map(message => message.turn), [1, 1, 2, 3],
    'after the earliest node is replaced, its original event is read from below the window')
  assert.ok(second.lastWhole.messages[0].seq > first.lastWhole.messages[1].seq,
    'the replacement now sorts after the originally later assistant message')
})

test('whole: a brand-new session lists its first-turn context before any editable history exists', async () => {
  const session = newSession()
  const harness = makeHarness({ scope: 'whole', rule: 'all' })
  const definition = harness.registered[0]
  const fold = () => {
    let state = definition.init(session.header, 0)
    for (const event of session.snapshotEvents(0, session.seq)) state = definition.apply(state, event)
    return state
  }

  session.append('turn/start', { turn: 1 })
  const human = userMessage('first question')
  const decision = await harness.listener.fn(
    { agent: { session, status: 'running' }, messages: [human], turn: 1, step: 1, signal: new AbortController().signal, modelSelection: { provider: 'p', model: 'm' } },
    async () => ({ kind: 'enter', messages: [human] }),
  )
  assert.equal(decision.kind, 'enter')
  const afterCheck = fold()
  assert.ok(afterCheck.lastWhole !== null, 'a check record is written even when there is no editable history yet')
  assert.equal(afterCheck.wholeChecks, 1)
  assert.deepEqual(afterCheck.lastWhole.messages.map(message => [message.kind, message.status]), [
    ['incoming', 'incoming'],
  ], 'the check knows the incoming input, then live events fill in what DSH appends next')

  // The real loop logs the system prompt and the human input after pre-step.
  const system = llm.createSystemMessage({
    content: [{ type: 'text', text: 'You are an AI agent.' }],
    source: { kind: 'system-prompt', sections: [] },
  })
  session.append('system/message', { turn: 1, step: 1, message: system }, { surfaceOp: 'append' })
  for (const message of decision.messages) session.append('user/message', message, { surfaceOp: 'append' })
  const timed = llm.createUserMessage({
    content: [{ type: 'text', text: '<system-reminder>\nTime note</system-reminder>' }],
    source: { kind: 'time-context' },
  })
  session.append('user/message', timed, { surfaceOp: 'append' })
  session.append('assistant/message', assistantMessage('first reply', 1, 1), { surfaceOp: 'append' })

  const live = fold()
  assert.equal(live.wholeChecks, 1, 'the first turn stays on its single check')
  assert.deepEqual(live.lastWhole.messages.map(message => [message.kind, message.status, message.turn]), [
    ['system', 'live', 1],
    ['incoming', 'incoming', 1],
    ['note', 'live', 1],
    ['assistant', 'live', 1],
  ], 'the system prompt is inserted before the pending incoming row; later messages append in event order')
  assert.ok(Number.isSafeInteger(live.lastWhole.messages[1].seq), 'the human event supplies the incoming row seq')
  assert.ok(!session.deriveMessages().some(message => message.source?.kind === 'context-builder'),
    'the inspection-only first pass writes no context-builder message')

  session.append('turn/start', { turn: 2 })
  await runStep(session, harness.listener, 'second question', 2, 1)
  const second = fold()
  assert.equal(second.wholeChecks, 2)
  assert.deepEqual(second.lastWhole.messages.map(message => [message.kind, message.status]), [
    ['system', 'fixed'],
    ['user', 'kept'],
    ['note', 'kept'],
    ['assistant', 'kept'],
    ['incoming', 'incoming'],
  ], 'the next regular check classifies every turn-one message normally')
})

test('whole: a rule selecting nothing records the standing context as kept without rewriting it', async () => {
  const session = newSessionWithSystemPrompt()
  const harness = makeHarness({ scope: 'whole', rule: 'select-none' })
  harness.provided.contextBuilder.registerRule('select-none', { select: () => [] })
  seedHistory(session)
  const before = [...session.surface.nodes]
  const definition = harness.registered[0]
  const fold = () => {
    let state = definition.init(session.header, 0)
    for (const event of session.snapshotEvents(0, session.seq)) state = definition.apply(state, event)
    return state
  }

  await runStep(session, harness.listener, 'unmatched question', 1, 1)
  const state = fold()
  assert.equal(state.wholeChecks, 2, 'the pass is still recorded (the seeded legacy input counts as an earlier pass)')
  assert.equal(state.wholeRewrites, 0)
  assert.deepEqual(state.lastWhole.messages.map(message => [message.kind, message.status]), [
    ['system', 'fixed'],
    ['user', 'kept'],
    ['assistant', 'kept'],
    ['incoming', 'incoming'],
  ])
  assert.deepEqual(session.surface.nodes.slice(0, before.length), before, 'no standing node was rewritten')
  assert.ok(!state.lastWhole.messages.some(message => message.status === 'omitted'))
})

test('whole: mid-turn assistant and tool messages appear live without another whole check', async () => {
  const session = newSessionWithSystemPrompt()
  const harness = makeHarness({ scope: 'whole', rule: 'all' })
  const definition = harness.registered[0]
  const fold = () => {
    let state = definition.init(session.header, 0)
    for (const event of session.snapshotEvents(0, session.seq)) state = definition.apply(state, event)
    return state
  }

  seedHistory(session)
  session.append('turn/start', { turn: 1 })
  await runStep(session, harness.listener, 'first question', 1, 1)
  const afterCheck = fold()
  const checksAfterFirst = afterCheck.wholeChecks
  assert.ok(checksAfterFirst >= 1, 'the first run records a whole check')
  assert.equal(afterCheck.lastWhole.messages.at(-1).kind, 'incoming')
  assert.ok(Number.isSafeInteger(afterCheck.lastWhole.messages.at(-1).seq),
    'the real human event supplies the seq of the incoming row')
  const beforeLive = afterCheck.lastWhole.messages.length

  session.append('assistant/message', assistantMessage('checking files', 1, 1), { surfaceOp: 'append' })
  session.append('tool/result', {
    turn: 1, step: 1,
    message: {
      id: randomUUID(), role: 'tool', toolCallId: 'call-live', content: [{ type: 'text', text: 'LIVE-TOOL-OUTPUT' }],
      source: { kind: 'tool', callId: 'call-live' },
    },
  }, { surfaceOp: 'append' })

  const midTurn = fold()
  assert.equal(midTurn.wholeChecks, checksAfterFirst, 'no second whole check record is needed')
  assert.equal(midTurn.wholeRewrites, 0)
  assert.equal(midTurn.lastWhole.messages.length, beforeLive + 2)
  assert.deepEqual(midTurn.lastWhole.messages.slice(beforeLive).map(message => [
    message.role, message.kind, message.status, message.preview, message.turn,
  ]), [
    ['assistant', 'assistant', 'live', 'checking files', 1],
    ['tool', 'tool', 'live', 'LIVE-TOOL-OUTPUT', 1],
  ], 'messages generated after the check join its list immediately')

  session.append('turn/start', { turn: 2 })
  await runStep(session, harness.listener, 'follow up', 2, 1)
  const afterNextCheck = fold()
  assert.equal(afterNextCheck.wholeChecks, checksAfterFirst + 1)
  assert.deepEqual(afterNextCheck.lastWhole.messages.map(message => [message.role, message.status]), [
    ['system', 'fixed'],
    ['user', 'kept'],
    ['assistant', 'kept'],
    ['user', 'kept'],
    ['assistant', 'kept'],
    ['tool', 'kept'],
    ['user', 'incoming'],
  ], 'the next human check turns the live rows into regular checked rows')
  assert.equal(afterNextCheck.lastWhole.messages.some(message => message.status === 'live'), false)
})

test('whole transcript: a clipped assistant keeps role, id, reasoning and tool-call; the tool result stays a tool result', async () => {
  const session = newSessionWithSystemPrompt()
  const { listener, registered } = makeHarness({ scope: 'whole', rule: 'transcript', wholeChars: 1000, wholeSnippetChars: 20, wholeToolResults: 1 })
  seedHistory(session)
  const originalAssistant = richAssistant('ASSISTANT-ANSWER ' + 'a'.repeat(80))
  session.append('assistant/message', originalAssistant, { surfaceOp: 'append' })
  session.append('tool/result', {
    turn: 1, step: 1,
    message: {
      id: randomUUID(), role: 'tool', toolCallId: 'call-keep',
      content: [{ type: 'text', text: 'TOOL-OUTPUT ' + 't'.repeat(80) }],
      source: { kind: 'tool', callId: 'call-keep' },
    },
  }, { surfaceOp: 'append' })
  const before = session.deriveMessages()
  assert.deepEqual(before.map(message => message.role), ['system', 'user', 'assistant', 'assistant', 'tool'])
  const originalCall = structuredClone(before[3].content.find(block => block.type === 'tool-call'))

  await runStep(session, listener, 'next question')

  const after = session.deriveMessages()
  assert.deepEqual(after.map(message => message.role), ['system', 'user', 'assistant', 'assistant', 'tool', 'user'])
  const assistant = after[3]
  assert.equal(assistant.role, 'assistant')
  assert.equal(assistant.id, originalAssistant.message.id, 'the assistant keeps its identity')
  assert.equal(assistant.source.kind, 'model')
  assert.equal(assistant.source.provider, 'p')
  const reasoning = assistant.content.find(block => block.type === 'reasoning')
  assert.equal(reasoning.text, 'PRIVATE-REASONING-BLOCK', 'non-text blocks are not governed by the text strategy')
  assert.deepEqual(assistant.content.find(block => block.type === 'tool-call'), originalCall, 'the call still pairs with its result')
  const assistantText = assistant.content.find(block => block.type === 'text')
  assert.ok(assistantText.text.endsWith('…') && assistantText.text.length <= 20)

  const tool = after[4]
  assert.equal(tool.role, 'tool')
  assert.equal(tool.toolCallId, 'call-keep')
  assert.equal(tool.source.kind, 'tool')
  assert.ok(tool.content[0].text.endsWith('…') && tool.content[0].text.length <= 20)

  // Each replacement covers exactly its own original node.
  const replacements = session.surface.nodes.map(seq => session.eventAt(seq)).filter(event => event.surfaceOp?.op === 'replace' && event.sourceEventSeqs?.length === 1)
  assert.equal(replacements.length, 4, 'each of the two seeded messages, the rich assistant and the tool result was rewritten alone')
  for (const event of replacements) {
    assert.equal(event.surfaceOp.startSeq, event.surfaceOp.endSeq)
    assert.deepEqual(event.sourceEventSeqs, [event.surfaceOp.startSeq])
  }
  const assistantReplacement = session.eventAt(session.surface.nodes[3])
  assert.equal(assistantReplacement.type, 'user/message', 'host envelope limitation: assistant role travels in a user/message event')
  assert.equal(assistantReplacement.data.role, 'assistant')
  assert.equal(assistantReplacement.data.source.contextBuilder.originalRole, 'assistant')
  const toolReplacement = session.eventAt(session.surface.nodes[4])
  assert.equal(toolReplacement.type, 'tool/result')

  const definition = registered[0]
  const readTelemetry = () => {
    let snapshot = definition.init(session.header, 0)
    for (const event of session.snapshotEvents(0, session.seq)) snapshot = definition.apply(snapshot, event)
    return snapshot
  }
  const firstFold = readTelemetry()
  assert.deepEqual(firstFold.lastWhole.messages.map(message => [message.role, message.kind, message.status]), [
    ['system', 'system', 'fixed'],
    ['user', 'user', 'rewritten'],
    ['assistant', 'assistant', 'rewritten'],
    ['assistant', 'assistant', 'rewritten'],
    ['tool', 'tool', 'rewritten'],
    ['user', 'incoming', 'incoming'],
  ], 'rewritten messages are listed alongside the fixed system message and the new input')
  assert.ok(firstFold.lastWhole.messages[1].preview.endsWith('…'), 'the listed preview is the post-rebuild text')
  assert.ok(firstFold.lastWhole.messages[4].chars <= 20)

  // The substituted assistant and the trimmed tool result are recognised as
  // standing messages on the next input; already-fitting text is not rewritten.
  const seqAfterFirst = session.seq
  await runStep(session, listener, 'one more question')
  assert.equal(session.seq, seqAfterFirst + 2, 'the check record and the new human input are added; no message is rewritten')
  const afterSecond = session.deriveMessages()
  assert.deepEqual(afterSecond.map(message => message.role), ['system', 'user', 'assistant', 'assistant', 'tool', 'user', 'user'])
  assert.ok(afterSecond[3].content.find(block => block.type === 'tool-call'))
  const folded = readTelemetry()
  assert.equal(folded.wholeRewrites, 4, 'all four rewritten messages are counted, including the tool result')
  assert.equal(folded.lastWhole.rewritten, 0, 'the second pass kept every already-fitted message')
  assert.ok(folded.wholeChecks >= 2, 'both passes left a check record')
  assert.deepEqual(folded.lastWhole.messages.map(message => message.status), [
    'fixed', 'kept', 'kept', 'kept', 'kept', 'kept', 'incoming',
  ], 'the next pass lists the already-rebuilt messages as kept plus the new input')
})

test('whole: a strategy can omit message text without changing roles or losing structural blocks', async () => {
  const session = newSessionWithSystemPrompt()
  const harness = makeHarness({ scope: 'whole', rule: 'pick-last' })
  harness.provided.contextBuilder.registerRule('pick-last', { select: ({ contributions }) => contributions.slice(-1) })
  seedHistory(session)
  const rich = richAssistant('ASSISTANT-OMITTED')
  session.append('assistant/message', rich, { surfaceOp: 'append' })
  session.append('tool/result', {
    turn: 1, step: 1,
    message: {
      id: randomUUID(), role: 'tool', toolCallId: 'call-keep',
      content: [{ type: 'text', text: 'TOOL-KEPT' }],
      source: { kind: 'tool', callId: 'call-keep' },
    },
  }, { surfaceOp: 'append' })
  const before = session.deriveMessages()
  const originalCall = structuredClone(before[3].content.find(block => block.type === 'tool-call'))
  const toolSeq = session.surface.nodes[4]

  await runStep(session, harness.listener, 'new input')

  const after = session.deriveMessages()
  assert.deepEqual(after.map(message => message.role), ['system', 'user', 'assistant', 'assistant', 'tool', 'user'], 'omission keeps every role and position')
  assert.equal(after[1].content[0].text, OMITTED_TEXT)
  assert.equal(after[1].source.kind, 'user', 'the human-role message keeps its role and source kind')
  assert.equal(after[2].content[0].text, OMITTED_TEXT, 'a plain assistant message stays assistant with an omission placeholder')
  assert.equal(after[3].content.find(block => block.type === 'text').text, OMITTED_TEXT)
  assert.equal(after[3].content.find(block => block.type === 'reasoning').text, 'PRIVATE-REASONING-BLOCK')
  assert.deepEqual(after[3].content.find(block => block.type === 'tool-call'), originalCall, 'omitting assistant text does not orphan the tool call')
  assert.equal(after[3].role, 'assistant')
  assert.equal(after[4].content[0].text, 'TOOL-KEPT', 'the selected tool result is kept verbatim')
  assert.equal(session.surface.nodes[4], toolSeq, 'an unchanged selected message is not rewritten')
  assert.equal(after.at(-1).content[0].text, 'new input')
  const definition = harness.registered[0]
  let folded = definition.init(session.header, 0)
  for (const event of session.snapshotEvents(0, session.seq)) folded = definition.apply(folded, event)
  assert.deepEqual(folded.lastWhole.messages.map(message => message.status), [
    'fixed', 'omitted', 'omitted', 'omitted', 'kept', 'incoming',
  ], 'the all-messages list also includes omitted placeholders and every kept message')
  assert.equal(folded.lastWhole.messages[1].preview, OMITTED_TEXT, 'the preview shows what that message now contains')
  assert.equal(folded.lastWhole.messages[4].preview, 'TOOL-KEPT')
})

test('whole: the first run restores messages rewritten by the earlier role-collapsing prototype', async () => {
  const session = newSessionWithSystemPrompt()
  seedHistory(session)
  const originalSeq = session.surface.nodes[2]
  const original = session.eventAt(originalSeq)
  const fullText = original.data.message.content[0].text
  // Shape written by the earlier prototype: every rebuilt node became a
  // context-builder user message, with provenance pointing at the original.
  session.append('user/message', {
    id: randomUUID(), role: 'user', content: [{ type: 'text', text: fullText.slice(0, 17) + '…' }],
    source: {
      kind: 'context-builder', form: 'snapshot', scope: 'whole', wholeNode: true,
      originalSeq, originalRole: 'assistant', discarded: false, digest: 'legacy', rule: 'transcript',
      sources: ['session'], sections: [{ name: 'assistant #1', text: fullText.slice(0, 17) + '…' }],
    },
  }, { surfaceOp: { op: 'replace', startSeq: originalSeq, endSeq: originalSeq }, sourceEventSeqs: [originalSeq] })
  assert.equal(session.deriveMessages()[2].role, 'user', 'the prototype really collapsed the assistant role')

  const harness = makeHarness({ scope: 'whole', rule: undefined })
  const rebuiltSeq = session.surface.nodes[2]
  await runStep(session, harness.listener, 'after upgrade')

  const after = session.deriveMessages()
  assert.deepEqual(after.map(message => message.role), ['system', 'user', 'assistant', 'user'])
  assert.equal(after[2].content[0].text, fullText, 'full original text is recovered from the durable log')
  assert.equal(after[2].source.kind, 'model')
  const standing = session.eventAt(session.surface.nodes[2])
  assert.ok(session.surface.nodes[2] !== rebuiltSeq)
  assert.equal(standing.data.role, 'assistant')
  assert.equal(standing.data.source.contextBuilder.originalSeq, rebuiltSeq)

  const seqAfterRestore = session.seq
  await runStep(session, harness.listener, 'keep all again')
  assert.equal(session.seq, seqAfterRestore + 2, 'the restored message is left untouched; only the check record and human input are added')
  assert.equal(session.deriveMessages()[2].content[0].text, fullText)
})

test('whole: the earlier prototype’s wrapped tool result is restored as role tool and stays stable', async () => {
  const session = newSessionWithSystemPrompt()
  seedHistory(session)
  session.append('assistant/message', richAssistant('calling the tool', 'call-legacy-tool'), { surfaceOp: 'append' })
  session.append('tool/result', {
    turn: 1, step: 1,
    message: {
      id: randomUUID(), role: 'tool', toolCallId: 'call-legacy-tool',
      content: [{ type: 'text', text: 'FULL-LEGACY-TOOL-OUTPUT ' + 'z'.repeat(120) }],
      source: { kind: 'tool', callId: 'call-legacy-tool' },
    },
  }, { surfaceOp: 'append' })
  const originalToolSeq = session.surface.nodes[4]
  const originalTool = session.eventAt(originalToolSeq)
  const fullText = originalTool.data.message.content[0].text
  // The earlier prototype put every rebuilt node in a context-builder
  // user/message envelope, including tool results. Its role was lost.
  const legacySeq = session.append('user/message', {
    id: randomUUID(), role: 'user', content: [{ type: 'text', text: fullText.slice(0, 24) + '…' }],
    source: {
      kind: 'context-builder', form: 'snapshot', scope: 'whole', wholeNode: true,
      originalSeq: originalToolSeq, originalRole: 'tool', digest: 'legacy', rule: 'transcript',
    },
  }, { surfaceOp: { op: 'replace', startSeq: originalToolSeq, endSeq: originalToolSeq }, sourceEventSeqs: [originalToolSeq] }).seq
  assert.equal(session.deriveMessages()[4].role, 'user', 'the prototype really collapsed the tool role')

  const harness = makeHarness({ scope: 'whole', rule: undefined })
  await runStep(session, harness.listener, 'after upgrade')

  const after = session.deriveMessages()
  assert.deepEqual(after.map(message => message.role), ['system', 'user', 'assistant', 'assistant', 'tool', 'user'])
  const tool = after[4]
  assert.equal(tool.id, originalTool.data.message.id)
  assert.equal(tool.toolCallId, 'call-legacy-tool')
  assert.equal(tool.source.kind, 'tool')
  assert.equal(tool.content[0].text, fullText, 'the complete original tool output is recovered')

  // The host does not let tool/result replace a user/message node. The
  // restored tool therefore travels in the generic user/message envelope;
  // deriveMessages still exposes a real, independent tool message.
  const standing = session.eventAt(session.surface.nodes[4])
  assert.equal(standing.type, 'user/message')
  assert.equal(standing.data.role, 'tool')
  assert.equal(standing.data.source.contextBuilder.originalRole, 'tool')
  assert.equal(standing.data.source.contextBuilder.originalSeq, legacySeq)

  const seqAfterRestore = session.seq
  await runStep(session, harness.listener, 'keep all again')
  assert.equal(session.seq, seqAfterRestore + 2, 'the restored tool is left untouched; only the check record and human input are added')
  assert.equal(session.deriveMessages()[4].role, 'tool')
  assert.equal(session.deriveMessages()[4].content[0].text, fullText)
})

test('whole: a legacy merged whole snapshot is preserved instead of being deleted', async () => {
  const session = newSessionWithSystemPrompt()
  seedHistory(session)
  const [userSeq, assistantSeq] = session.surface.nodes.slice(1)
  session.append('user/message', {
    id: randomUUID(), role: 'user',
    content: [{ type: 'text', text: 'LEGACY MERGED SNAPSHOT — the earlier whole implementation' }],
    source: {
      kind: 'context-builder', form: 'snapshot', scope: 'whole', rule: 'transcript',
      digest: 'legacy-merged', sources: ['session'], sections: [{ name: 'legacy', text: 'legacy' }],
    },
  }, { surfaceOp: { op: 'replace', startSeq: userSeq, endSeq: assistantSeq }, sourceEventSeqs: [userSeq, assistantSeq] })
  assert.deepEqual(session.deriveMessages().map(message => message.role), ['system', 'user'])

  const harness = makeHarness({ scope: 'whole', rule: undefined })
  const seqBefore = session.seq
  await runStep(session, harness.listener, 'new input after upgrade')

  assert.equal(session.seq, seqBefore + 2, 'only the check record and the human input are added; the upgrade does not guess a destructive recovery')
  const after = session.deriveMessages()
  assert.deepEqual(after.map(message => message.role), ['system', 'user', 'user'])
  assert.equal(after[1].source.kind, 'context-builder')
  assert.equal(after[1].content[0].text, 'LEGACY MERGED SNAPSHOT — the earlier whole implementation')
  assert.ok(after.slice(0, 2).every(message => message.source?.contextBuilder === undefined), 'the legacy node is not rewritten with new provenance')
  assert.equal(after[2].source.kind, 'user')
})

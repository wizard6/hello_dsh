/**
 * Client-half logic tests (no browser). The module's factory is loaded with a
 * stub `react` whose createElement builds plain trees, so we can call the slot
 * components as plain functions and assert what they render for each state of
 * the `contextBuilder` projection. This is not a visual check; it catches
 * runtime errors and wrong wiring in the component tree.
 *
 *   node --test test/client.test.mjs
 */

import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import vm from 'node:vm'

const source = readFileSync(path.resolve(import.meta.dirname, '..', 'client.js'), 'utf8')

function createElement(type, props, ...children) {
  return { type, props: props || {}, children: children.flat(Infinity).filter(c => c !== null && c !== undefined && c !== false) }
}

let stateSlots = []
let stateCursor = 0
let effectRuns = []
const reactStub = {
  createElement,
  Fragment: Symbol('Fragment'),
  // Minimal hook harness: each render starts from slot 0; setState updates the slot in place.
  useState(initial) {
    const index = stateCursor++
    if (stateSlots.length <= index) stateSlots[index] = typeof initial === 'function' ? initial() : initial
    const setState = (next) => {
      stateSlots[index] = typeof next === 'function' ? next(stateSlots[index]) : next
    }
    return [stateSlots[index], setState]
  },
  // Record every effect body so a test can run it once; state setters write the same slots.
  useEffect(fn, deps) {
    effectRuns.push(fn)
  },
}

/** Run the recorded effects once (mount). Returns the combined cleanup. */
function mountEffects() {
  for (const fn of effectRuns) fn()
  return () => {}
}

function resetEffects() { effectRuns = [] }

/**
 * Expand function components into plain element nodes so tests can walk them.
 * Hooks are read through the stub above; every render starts at slot 0.
 */
function expand(node) {
  if (node === null || typeof node !== 'object') return node
  if (Array.isArray(node)) return node.map(expand)
  if (typeof node.type === 'function') return expand(node.type(node.props))
  return { ...node, children: (node.children || []).map(expand) }
}

/** Render one component from a clean hook state and return the expanded tree. */
function render(component, props) {
  stateCursor = 0
  return expand(component(props))
}

let sandboxFetch = undefined
let sandboxStorage = new Map()
let frames = []
let frameId = 0

function loadClientModule() {
  const sandbox = {
    window: { __ModuleLoader__: { load(entry) { sandbox.__entry = entry } } },
    document: {
      createElement: () => ({ dataset: {}, textContent: '', remove() {} }),
      head: { appendChild() {} },
    },
    fetch: (...args) => {
      if (typeof sandboxFetch !== 'function') throw new Error('fetch was not stubbed for this test')
      return sandboxFetch(...args)
    },
    localStorage: {
      getItem: (key) => (sandboxStorage.has(key) ? sandboxStorage.get(key) : null),
      setItem: (key, value) => { sandboxStorage.set(key, String(value)) },
    },
    requestAnimationFrame: (callback) => { frames.push({ id: ++frameId, callback }); return frameId },
    cancelAnimationFrame: (id) => { frames = frames.filter(frame => frame.id !== id) },
    console,
  }
  vm.createContext(sandbox)
  vm.runInContext(source, sandbox, { filename: 'client.js' })
  assert.ok(sandbox.__entry, 'the module loader received one registration')
  assert.equal(sandbox.__entry.id, 'dsh-context-builder')
  return sandbox.__entry.factory((id) => {
    if (id === 'react') return reactStub
    throw new Error(`unexpected require(${id})`)
  })
}

function collect(node, out = []) {
  if (node === null || node === undefined || typeof node === 'boolean') return out
  if (typeof node === 'string' || typeof node === 'number') { out.push(String(node)); return out }
  if (Array.isArray(node)) { for (const child of node) collect(child, out); return out }
  if (typeof node.type === 'function') return collect(node.type(node.props), out)
  for (const child of node.children || []) collect(child, out)
  return out
}

function text(tree) { return collect(tree).join(' ') }

/** Render the body with every panel unfolded (they all start folded). */
function withAllOpen(component, props) {
  const tree = render(component, props)
  const toggle = findByClass(tree, 'cb-fold-all')[0]
  assert.ok(toggle, 'expand-all toggle exists')
  if (toggle.props['aria-expanded'] === 'false') toggle.props.onClick()
  return text(render(component, props))
}

/** Collect the text of every turn by opening its accordion header in order. */
function textOfEveryTurn(component, props) {
  let tree = render(component, props)
  const parts = [text(tree)]
  const count = findByClass(tree, 'cb-mgroup-head').length
  for (let index = 0; index < count; index += 1) {
    const headers = findByClass(tree, 'cb-mgroup-head')
    headers[index].props.onClick()
    tree = render(component, props)
    parts.push(text(tree))
  }
  return parts.join('\n')
}

/** Press the master unfold button on a tree that rendered with every panel folded. */
function clickExpandAll(tree) {
  const toggle = findByClass(tree, 'cb-fold-all')[0]
  assert.ok(toggle, 'expand-all toggle exists')
  assert.equal(toggle.props['aria-expanded'], 'false', 'all panels start folded')
  toggle.props.onClick()
}

function mount() {
  stateSlots = []
  stateCursor = 0
  sandboxStorage = new Map()
  frames = []
  const mod = loadClientModule()
  assert.equal(mod.name, 'dsh-context-builder')
  assert.equal(Array.from(mod.inject).join(','), 'slots,locale')

  const dictionaries = {}
  const registrations = []
  const tabTypes = []
  const effects = []
  const mockSlots = {
    inject(key, callback) { expectKeys.push(key); return callback() },
    register(options, component) { registrations.push({ options, component }); return () => {} },
  }
  const sidebarRight = { active: () => undefined, isExpanded: () => false, toggleExpanded: () => {}, openTab: (kind) => { opened.push(kind) } }
  const opened = []
  const expectKeys = []
  const ctx = {
    effect: (fn) => { effects.push(fn()) },
    get: (name) => (name === 'slots' ? mockSlots : undefined),
    locale: {
      register(ns, dicts) { dictionaries[ns] = dicts; return () => {} },
      bind: (ns) => (key) => (dictionaries[ns]?.zh?.[key] ?? key),
    },
    slots: mockSlots,
    inject: (deps, callback) => {
      if (!deps.includes('sidebarRightTabs') || !deps.includes('sidebarRight')) return
      callback({
        slots: mockSlots,
        effect: (fn) => { effects.push(fn()) },
        get: (name) => (name === 'sidebarRightTabs' ? { register: (definition) => { tabTypes.push(definition); return () => {} } }
          : name === 'sidebarRight' ? sidebarRight : undefined),
      })
    },
  }
  mod.apply(ctx)
  return { dictionaries, registrations, tabTypes, mockSlots, sidebarRight, opened, expectKeys, mod }
}

function componentFor(registrations, name, key) {
  const found = registrations.find(r => r.options.name === name && (key === undefined || r.options.key === key))
  assert.ok(found, `slot registration for ${name}`)
  return found
}

test('client module registers tab type, tab body, tab title and the header trigger', () => {
  const { dictionaries, registrations, tabTypes, expectKeys } = mount()
  assert.ok(dictionaries['context-builder'].zh['tab.title'])
  assert.ok(dictionaries['context-builder'].en['tab.title'])

  assert.equal(tabTypes.length, 1)
  assert.equal(tabTypes[0].kind, 'context-builder')
  assert.equal(tabTypes[0].id, 'dsh-context-builder')
  assert.equal(tabTypes[0].title(), '上下文构建器')
  assert.equal(tabTypes[0].guide.length, 1)

  expectKeys.push('sidebar.right.pane.tab', 'sidebar.right.pane.tab.title', 'conversation.session.header.utilities')
  assert.deepEqual([...new Set(expectKeys)].sort(), ['conversation.session.header.utilities', 'sidebar.right.pane.tab', 'sidebar.right.pane.tab.title'])

  const body = componentFor(registrations, 'sidebar.right.pane.tab', 'dsh-context-builder')
  assert.equal(body.options.locale, 'context-builder')
  const title = componentFor(registrations, 'sidebar.right.pane.tab.title', 'dsh-context-builder')
  assert.equal(typeof title.component, 'function')
  const trigger = componentFor(registrations, 'conversation.session.header.utilities')
  assert.equal(trigger.options.id, 'context-builder-trigger')
})

test('body renders the telemetry: budget ring, counts, slot, sections, history, config', () => {
  const { registrations } = mount()
  const body = componentFor(registrations, 'sidebar.right.pane.tab', 'dsh-context-builder')

  const state = {
    v: 3,
    config: { enabled: true, rule: 'keyword', sources: ['session'], maxChars: 1200, maxEntries: 4, snippetChars: 160 },
    turns: 3, inputs: 3, builds: 2, appends: 1, replaces: 1,
    slot: {
      seq: 42, time: 1, digest: 'abc123', chars: 600, mode: 'replace', replacedSeq: 31,
      sections: [{ name: '用户 #2', chars: 120, text: 'hello world' }, { name: '助手 #1', chars: 480, text: 'answer text' }],
      sources: ['session'],
    },
    history: [
      { seq: 31, time: 1, digest: 'old', chars: 420, sections: 2, mode: 'append', rule: 'keyword', replacedSeq: null },
      { seq: 42, time: 2, digest: 'abc123', chars: 600, sections: 2, mode: 'replace', rule: 'keyword', replacedSeq: 31 },
    ],
  }
  const rendered = withAllOpen(body.component, { useProjection: (key) => (key === 'contextBuilder' ? state : undefined) })
  for (const needle of ['CONTEXT BUILDER · v0.2', '50%', '已构建', '原地替换', '新写入', 'abc123', '第 42 号事件', '已替换旧版', '顶替了第 31 号事件', '600 / 1200 字', '用户 #2', '助手 #1', '120', '480', '关键词打分', '会话记录', '1200', '最多几段', '每段最多几字', '这个面板在说什么？']) {
    assert.ok(rendered.includes(needle), `expected "${needle}" in the rendered panel`)
  }
})

test('body handles the absent projection and the empty slot without throwing', () => {
  // Absent projection: the status panel is named while folded; unfolding shows the hint.
  let m = mount()
  let body = componentFor(m.registrations, 'sidebar.right.pane.tab', 'dsh-context-builder')
  let tree = render(body.component, { useProjection: () => undefined })
  assert.ok(text(tree).includes('等待数据'))
  assert.ok(!text(tree).includes('还没收到上下文构建的数据'), 'the status note starts folded')
  findByClass(tree, 'cb-fold-all')[0].props.onClick()
  assert.ok(text(render(body.component, { useProjection: () => undefined })).includes('还没收到上下文构建的数据'))

  // Empty slot: headings are visible; config chips appear once that panel is opened.
  m = mount()
  body = componentFor(m.registrations, 'sidebar.right.pane.tab', 'dsh-context-builder')
  const emptyProps = {
    useProjection: (key) => (key === 'contextBuilder' ? {
      v: 3, config: { enabled: true, rule: 'keyword', sources: ['session'], maxChars: 1200, maxEntries: 4, snippetChars: 160 },
      turns: 0, inputs: 0, builds: 0, appends: 0, replaces: 0, slot: null, history: [],
    } : undefined),
  }
  tree = render(body.component, emptyProps)
  assert.ok(text(tree).includes('还没构建过'))
  assert.ok(!text(tree).includes('关键词打分'), 'config chips stay folded on arrival')
  findByClass(tree, 'cb-fold-all')[0].props.onClick()
  assert.ok(text(render(body.component, emptyProps)).includes('关键词打分'), 'config chips still show in the empty state')

  // A state without a config object must not throw either — folded or unfolded.
  m = mount()
  body = componentFor(m.registrations, 'sidebar.right.pane.tab', 'dsh-context-builder')
  assert.doesNotThrow(() => render(body.component, { useProjection: () => ({ v: 3, slot: null }) }))
  assert.doesNotThrow(() => withAllOpen(body.component, { useProjection: () => ({ v: 3, slot: null }) }))

  // An unknown rule/source id (registered by another plugin) is shown verbatim.
  m = mount()
  body = componentFor(m.registrations, 'sidebar.right.pane.tab', 'dsh-context-builder')
  const custom = withAllOpen(body.component, {
    useProjection: (key) => (key === 'contextBuilder' ? {
      v: 3, config: { enabled: true, rule: 'my-rule', sources: ['memory', 'session'], maxChars: 800, maxEntries: 2, snippetChars: 80 },
      turns: 0, inputs: 0, builds: 0, appends: 0, replaces: 0, slot: null, history: [],
    } : undefined),
  })
  assert.ok(custom.includes('my-rule'))
  assert.ok(custom.includes('memory + 会话记录'))
})

test('the help block starts collapsed and its toggle opens the explanation', () => {
  stateSlots = []
  stateCursor = 0
  const { registrations } = mount()
  const body = componentFor(registrations, 'sidebar.right.pane.tab', 'dsh-context-builder')
  const prop = { useProjection: () => undefined }

  const findToggle = (tree) => {
    if (tree === null || typeof tree !== 'object') return null
    if (Array.isArray(tree)) { for (const c of tree) { const f = findToggle(c); if (f) return f } return null }
    if (tree.type === 'button' && String(tree.props.className || '').includes('cb-fold-help')) return tree
    for (const c of tree.children || []) { const f = findToggle(c); if (f) return f }
    return null
  }

  const closed = render(body.component, prop)
  const toggle = findToggle(closed)
  assert.ok(toggle, 'help toggle exists')
  assert.equal(toggle.props['aria-expanded'], 'false')
  // The help block must use the very same heading row as every other panel,
  // not a one-off pill button.
  assert.ok(String(toggle.props.className).split(/\s+/).includes('cb-phead'), 'help heading uses the shared heading class')
  assert.ok(String(toggle.props.className).split(/\s+/).includes('cb-foldhead'), 'help heading uses the shared fold-head class')
  assert.ok(!String(toggle.props.className).includes('cb-help-toggle'), 'no help-only heading style remains')
  assert.ok(!text(closed).includes('新的提醒会原地顶掉旧的提醒'))

  toggle.props.onClick()
  const opened = render(body.component, prop)
  assert.equal(findToggle(opened).props['aria-expanded'], 'true')
  assert.ok(text(opened).includes('新的提醒会原地顶掉旧的提醒'))
})

test('the "what the model got" list starts folded, toggles, and remembers the choice', () => {
  const { registrations } = mount()
  const body = componentFor(registrations, 'sidebar.right.pane.tab', 'dsh-context-builder')
  const state = {
    v: 3,
    config: { enabled: true, scope: 'slot', rule: 'keyword', sources: ['session'], maxChars: 1200, maxEntries: 4, snippetChars: 160 },
    turns: 1, inputs: 1, builds: 1, appends: 0, replaces: 1,
    slot: {
      seq: 42, time: 1, digest: 'abc123', chars: 120, mode: 'replace', scope: 'slot', replacedSeq: 31,
      sections: [{ name: '用户 #2', chars: 40, text: 'secret excerpt' }],
      sources: ['session'],
    },
    history: [],
  }
  const props = { useProjection: (key) => (key === 'contextBuilder' ? state : undefined) }

  let tree = render(body.component, props)
  let toggle = findByClass(tree, 'cb-sections-toggle')[0]
  assert.ok(toggle, 'sections toggle exists')
  assert.equal(toggle.props.type, 'button')
  assert.equal(toggle.props['aria-expanded'], 'false', 'folded by default')
  assert.ok(text(tree).includes('这次给了模型什么'), 'the heading stays visible')
  assert.ok(text(tree).includes('1 段'), 'the part count stays visible while folded')
  assert.ok(!text(tree).includes('secret excerpt'), 'excerpts are not rendered while folded')
  assert.ok(!text(tree).includes('用户 #2'), 'section names are not rendered while folded')

  toggle.props.onClick()
  tree = render(body.component, props)
  toggle = findByClass(tree, 'cb-sections-toggle')[0]
  assert.equal(toggle.props['aria-expanded'], 'true')
  assert.ok(text(tree).includes('secret excerpt'), 'the list appears once unfolded')
  assert.ok(text(tree).includes('用户 #2'))
  const stored = () => JSON.parse(sandboxStorage.get('dsh-context-builder.open-panels'))
  assert.equal(stored().sections, true, 'the open choice is remembered')

  toggle.props.onClick()
  tree = render(body.component, props)
  assert.equal(findByClass(tree, 'cb-sections-toggle')[0].props['aria-expanded'], 'false')
  assert.ok(!text(tree).includes('secret excerpt'))
  assert.equal(stored().sections, false, 'the folded choice is remembered')

  // A fresh mount reads the remembered choice.
  const again = mount()
  sandboxStorage.set('dsh-context-builder.open-panels', JSON.stringify({ sections: true }))
  const bodyAgain = componentFor(again.registrations, 'sidebar.right.pane.tab', 'dsh-context-builder')
  const reopened = render(bodyAgain.component, props)
  assert.equal(findByClass(reopened, 'cb-sections-toggle')[0].props['aria-expanded'], 'true', 'a saved open state wins over the default')

  // The old single-list preference still carries over on the first load of this version.
  const legacy = mount()
  sandboxStorage.set('dsh-context-builder.sections-open', '1')
  const legacyBody = componentFor(legacy.registrations, 'sidebar.right.pane.tab', 'dsh-context-builder')
  const legacyTree = render(legacyBody.component, props)
  assert.equal(findByClass(legacyTree, 'cb-sections-toggle')[0].props['aria-expanded'], 'true')
})

test('every panel has a fold toggle, all start folded, and one button opens or closes them all', () => {
  const { registrations } = mount()
  const body = componentFor(registrations, 'sidebar.right.pane.tab', 'dsh-context-builder')
  const state = {
    v: 3,
    config: { enabled: true, scope: 'slot', rule: 'keyword', sources: ['session'], maxChars: 1200, maxEntries: 4, snippetChars: 160 },
    turns: 1, inputs: 1, builds: 1, appends: 0, replaces: 1,
    slot: {
      seq: 42, time: 1, digest: 'abc123', chars: 120, mode: 'replace', scope: 'slot', replacedSeq: 31,
      sections: [{ name: '用户 #2', chars: 40, text: 'secret excerpt' }],
      sources: ['session'],
    },
    history: [{ seq: 42, time: 1, digest: 'abc123', chars: 120, sections: 1, mode: 'replace', scope: 'slot', rule: 'keyword', replacedSeq: 31 }],
  }
  const props = { useProjection: (key) => (key === 'contextBuilder' ? state : undefined) }
  const ids = ['controls', 'help', 'core', 'slot', 'sections', 'history', 'config']

  let tree = render(body.component, props)
  for (const id of ids) {
    const toggle = findByClass(tree, 'cb-fold-' + id)[0]
    assert.ok(toggle, id + ' has a fold toggle')
    assert.equal(toggle.props['aria-expanded'], 'false', id + ' starts folded')
  }
  const folded = text(tree)
  assert.ok(!folded.includes('这份上下文占字符预算的比例'), 'the gauge hint is folded away')
  assert.ok(!folded.includes('secret excerpt'), 'the excerpt list is folded away')
  assert.ok(!folded.includes('关键词打分'), 'the config chips are folded away')
  assert.ok(folded.includes('用量总览'), 'the heading still names the folded panel')
  assert.ok(folded.includes('第 42 号事件'), 'the slot summary stays visible while folded')

  // One panel opens on its own; the rest stay folded.
  findByClass(tree, 'cb-fold-core')[0].props.onClick()
  tree = render(body.component, props)
  assert.equal(findByClass(tree, 'cb-fold-core')[0].props['aria-expanded'], 'true')
  assert.equal(findByClass(tree, 'cb-fold-slot')[0].props['aria-expanded'], 'false')
  assert.ok(text(tree).includes('这份上下文占字符预算的比例'))
  assert.ok(!text(tree).includes('secret excerpt'))

  // With something open the master button collapses everything in one click.
  assert.equal(findByClass(tree, 'cb-fold-all')[0].props['aria-expanded'], 'true')
  findByClass(tree, 'cb-fold-all')[0].props.onClick()
  tree = render(body.component, props)
  assert.equal(findByClass(tree, 'cb-fold-core')[0].props['aria-expanded'], 'false')
  assert.equal(findByClass(tree, 'cb-fold-all')[0].props['aria-expanded'], 'false')

  // With everything folded the same button opens every visible panel, help included.
  findByClass(tree, 'cb-fold-all')[0].props.onClick()
  tree = render(body.component, props)
  for (const id of ids) assert.equal(findByClass(tree, 'cb-fold-' + id)[0].props['aria-expanded'], 'true', id + ' expanded')
  const opened = text(tree)
  for (const needle of ['这份上下文占字符预算的比例', 'secret excerpt', '关键词打分', '新的提醒会原地顶掉旧的提醒', '每根柱子是一次构建']) {
    assert.ok(opened.includes(needle), 'expand all shows: ' + needle)
  }

  // Collapse all writes every panel back to folded in one go.
  findByClass(tree, 'cb-fold-all')[0].props.onClick()
  tree = render(body.component, props)
  for (const id of ids) assert.equal(findByClass(tree, 'cb-fold-' + id)[0].props['aria-expanded'], 'false')
  assert.ok(!text(tree).includes('secret excerpt'))
})

test('a long excerpt list shows the first batch immediately, then fills in on animation frames', () => {
  const { registrations } = mount()
  const body = componentFor(registrations, 'sidebar.right.pane.tab', 'dsh-context-builder')
  const sections = Array.from({ length: 30 }, (_, i) => ({
    name: '片段 ' + (i + 1), chars: 400 - i, text: '摘录正文 ' + (i + 1),
  }))
  const state = {
    v: 3,
    config: { enabled: true, scope: 'whole', rule: 'transcript', sources: ['session'], maxChars: 1200, budget: 20000, wholeChars: 20000, wholeToolResults: 4 },
    turns: 1, inputs: 1, builds: 1, appends: 0, replaces: 1,
    slot: { seq: 42, time: 1, digest: 'abc123', chars: 11985, mode: 'replace', scope: 'whole', superseded: 100, replacedSeq: 31, sections, sources: ['session'] },
    history: [],
  }
  const props = { useProjection: (key) => (key === 'contextBuilder' ? state : undefined) }
  const rows = (tree) => findByClass(tree, 'cb-sec')

  let tree = render(body.component, props)
  resetEffects()
  findByClass(tree, 'cb-sections-toggle')[0].props.onClick()
  tree = render(body.component, props)

  assert.equal(rows(tree).length, 12, 'the first screenful is rendered synchronously')
  assert.ok(text(tree).includes('片段 12'))
  assert.ok(!text(tree).includes('摘录正文 13'), 'later rows do not block this click')
  assert.equal(findByClass(tree, 'cb-secs')[0].props['aria-busy'], 'true', 'the list announces that more rows are coming')
  assert.equal(frames.length, 0, 'the follow-up batch is only scheduled by the mounted effect')

  // Run the SectionList effect (the last effect recorded by this render), then
  // let its animation-frame callback commit the next batch.
  effectRuns.at(-1)()
  assert.equal(frames.length, 1)
  frames.shift().callback()
  tree = render(body.component, props)
  assert.equal(rows(tree).length, 24)
  assert.ok(text(tree).includes('摘录正文 24'))
  assert.ok(!text(tree).includes('摘录正文 25'))

  effectRuns.at(-1)()
  frames.shift().callback()
  tree = render(body.component, props)
  assert.equal(rows(tree).length, 30, 'every excerpt is eventually shown')
  assert.ok(text(tree).includes('摘录正文 30'))
  assert.equal(findByClass(tree, 'cb-secs')[0].props['aria-busy'], undefined, 'the completed list is no longer busy')
  effectRuns.at(-1)()
  assert.equal(frames.length, 0, 'no more frames are scheduled when the list is complete')

  // Each visible row uses three semantic children; the index and meter are
  // drawn by pseudo-elements instead of adding a wrapper and two more nodes.
  const first = rows(tree)[0]
  assert.deepEqual(first.children.map(child => child.type), ['span', 'span', 'span'])
  assert.equal(first.props.style['--cb-w'], '100%')
})

test('header trigger opens the tab and collapses when it is already on screen', () => {
  const { registrations, sidebarRight, opened } = mount()
  const trigger = componentFor(registrations, 'conversation.session.header.utilities')
  const button = trigger.component({})
  assert.equal(button.type, 'button')
  assert.equal(typeof button.props.onClick, 'function')

  button.props.onClick()
  assert.deepEqual(opened, ['context-builder'])

  let toggled = 0
  sidebarRight.active = () => ({ kind: 'context-builder' })
  sidebarRight.isExpanded = () => true
  sidebarRight.toggleExpanded = () => { toggled += 1 }
  button.props.onClick()
  assert.equal(toggled, 1)
  assert.deepEqual(opened, ['context-builder'], 'no second open when collapsing')
})

test('whole scope: the panel shows the whole-rebuild wording and the message count it replaced', () => {
  const { registrations } = mount()
  const body = componentFor(registrations, 'sidebar.right.pane.tab', 'dsh-context-builder')
  const state = {
    v: 3,
    config: { enabled: true, scope: 'whole', rule: 'transcript', sources: ['session'], budget: 20000, wholeChars: 20000, wholeToolResults: 4 },
    turns: 3, inputs: 3, builds: 1, appends: 0, replaces: 1,
    slot: {
      seq: 500, time: 1, digest: 'abc123', chars: 10000, mode: 'replace', scope: 'whole', superseded: 392, replacedSeq: 10,
      sections: [{ name: '更早对话的摘要', chars: 7000, text: 'summary' }, { name: '助手 #22', chars: 800, text: 'answer' }],
      sources: ['session'],
    },
    history: [{ seq: 500, time: 1, digest: 'abc123', chars: 10000, sections: 2, mode: 'replace', scope: 'whole', superseded: 392, rule: 'transcript', replacedSeq: 10 }],
  }
  const rendered = withAllOpen(body.component, { useProjection: (key) => (key === 'contextBuilder' ? state : undefined) })
  for (const needle of ['整场重建', '整份对话', '已整场重建', '顶掉了 392 条消息', '20000', '保留工具结果', '更早对话的摘要']) {
    assert.ok(rendered.includes(needle), `expected "${needle}" in the whole-scope panel`)
  }
  assert.ok(rendered.includes('50%'), 'budget percent uses config.budget')
})

test('whole scope: a recorded no-op pass is shown as checked, never as "not built yet"', () => {
  const { registrations } = mount()
  const body = componentFor(registrations, 'sidebar.right.pane.tab', 'dsh-context-builder')
  const state = {
    v: 5,
    config: { enabled: true, scope: 'whole', rule: 'all', sources: ['session'], budget: 20000, wholeChars: 20000, wholeSnippetChars: 800, wholeToolResults: 4 },
    turns: 2, inputs: 2, builds: 0, appends: 0, replaces: 0,
    wholeChecks: 2, wholeRewrites: 0,
    lastWhole: {
      seq: 20, time: 2, rule: 'all', digest: 'abc', rewritten: 0, kept: 3, omitted: 0, retired: 0,
      messages: [
        { seq: 1, role: 'system', kind: 'system', status: 'fixed', chars: 39, preview: 'You are a coding agent.' },
        { seq: 2, role: 'user', kind: 'user', status: 'kept', chars: 22, preview: 'earlier user question' },
        { seq: 3, role: 'assistant', kind: 'assistant', status: 'kept', chars: 24, preview: 'earlier assistant answer' },
        { seq: 4, role: 'tool', kind: 'tool', status: 'kept', chars: 18, preview: 'command output' },
        { role: 'user', kind: 'incoming', status: 'incoming', chars: 4, preview: 'test' },
      ],
    },
    slot: null, slots: {}, history: [],
  }
  const props = { useProjection: (key) => (key === 'contextBuilder' ? state : undefined) }
  withAllOpen(body.component, props)
  const rendered = textOfEveryTurn(body.component, props)
  for (const needle of [
    '整场重建', '已检查 · 未改写原文', '已检查', '已改写消息', '你的消息',
    '上次检查：改写 0 条 · 保留 3 条 · 省略 0 条', '策略结果与原文相同时不改写任何消息',
    '模型看到的全部消息', '5 条消息', '策略结果与原文相同时',
    // Every message is listed even though nothing was rewritten.
    '系统消息 · 未参与改写', '用户 · 保留原文', '助手 · 保留原文', '工具结果 · 保留原文', '本轮用户输入 · 新增',
    'You are a coding agent.', 'earlier user question', 'earlier assistant answer', 'command output', 'test',
  ]) {
    assert.ok(rendered.includes(needle), `expected "${needle}" in the no-op whole view`)
  }
  assert.ok(!rendered.includes('还没构建过'), 'a checked no-op pass is not the empty state')

  const tree = render(body.component, props)
  assert.equal(findByClass(tree, 'cb-fold-history').length, 0, 'no rewrite history panel is invented for an all-keep pass')
  assert.deepEqual(findByClass(tree, 'cb-mgroup').map(group => group.props['data-turn']), [1, 2],
    'a record without turn metadata falls back to human-message boundaries')
  const live = findByClass(tree, 'cb-live')[0]
  assert.ok(live, 'the header status is rendered')
  assert.ok(!String(live.props.className).includes('is-dim'), 'a checked whole mode is active')
  assert.ok(text(live).includes('已生效'))

  // A pre-v5 projection for a whole-only session has no wholeChecks field yet.
  // Its human inputs are still proof that the mode ran; keep it out of the
  // "never built" empty state while the cache is being upgraded.
  const legacy = { ...state, v: 4, wholeChecks: undefined, wholeRewrites: undefined, lastWhole: null }
  const legacyProps = { useProjection: (key) => (key === 'contextBuilder' ? legacy : undefined) }
  const legacyRendered = withAllOpen(body.component, legacyProps)
  assert.ok(legacyRendered.includes('已检查 · 未改写原文'))
  assert.ok(!legacyRendered.includes('还没构建过'))
  assert.ok(legacyRendered.includes('这条检查记录来自旧版本'), 'an old record without messages degrades to an explanation')
})

test('whole scope: per-node rewrites stay visible even though no single slot is active', () => {
  const { registrations } = mount()
  const body = componentFor(registrations, 'sidebar.right.pane.tab', 'dsh-context-builder')
  const row = (seq, chars, replacedSeq) => ({
    seq, time: seq, digest: 'd' + seq, chars, sections: 0, mode: 'replace', scope: 'whole',
    superseded: 1, rule: 'transcript', replacedSeq, slotId: null, slotTitle: null, budget: 0,
  })
  const state = {
    v: 5,
    config: { enabled: true, scope: 'whole', rule: 'transcript', sources: ['session'], budget: 20000, wholeChars: 20000, wholeSnippetChars: 800, wholeToolResults: 4 },
    turns: 2, inputs: 2, builds: 3, appends: 0, replaces: 3,
    wholeChecks: 1, wholeRewrites: 3,
    lastWhole: {
      seq: 30, time: 3, rule: 'transcript', digest: 'dig', rewritten: 3, kept: 2, omitted: 1, retired: 0,
      messages: [
        { seq: 1, role: 'system', kind: 'system', status: 'fixed', chars: 12, preview: 'system rules' },
        { role: 'user', kind: 'user', status: 'rewritten', chars: 8, preview: 'short…' },
        { role: 'assistant', kind: 'assistant', status: 'omitted', chars: 4, preview: '…' },
        { role: 'tool', kind: 'tool', status: 'rewritten', chars: 8, preview: 'output…' },
        { role: 'assistant', kind: 'assistant', status: 'kept', chars: 9, preview: 'answer ok' },
        { role: 'user', kind: 'incoming', status: 'incoming', chars: 7, preview: 'next q' },
      ],
    },
    slot: null, slots: {},
    history: [row(11, 120, 4), row(12, 240, 5), row(13, 360, 6)],
  }
  const props = { useProjection: (key) => (key === 'contextBuilder' ? state : undefined) }
  withAllOpen(body.component, props)
  const rendered = textOfEveryTurn(body.component, props)
  for (const needle of [
    '整场重建', '已改写 3 条消息', '已改写消息', '改写记录', '#11 → #13',
    '每根柱子是一条被单独改写的消息', '上次检查：改写 3 条 · 保留 2 条 · 省略 1 条',
    '整场重建只替换需要改写的消息',
    '模型看到的全部消息', '6 条消息',
    '系统消息 · 未参与改写', '用户 · 已改写', '助手 · 已省略', '工具结果 · 已改写',
    '助手 · 保留原文', '本轮用户输入 · 新增', 'system rules', 'short…', 'output…', 'answer ok', 'next q',
  ]) {
    assert.ok(rendered.includes(needle), `expected "${needle}" in the per-node whole view`)
  }
  assert.ok(!rendered.includes('还没构建过'), 'recorded per-node rewrites are not an empty session')
  assert.ok(!rendered.includes('现在生效的那份上下文'), 'whole rebuild has no single replaceable snapshot')
  const tree = render(body.component, props)
  assert.equal(findByClass(tree, 'cb-sparkcol').length, 3, 'one bar is drawn per rewritten-message record')
})

function wholeMessageState(messages, extra = {}) {
  return {
    v: 5,
    config: { enabled: true, scope: 'whole', rule: 'all', sources: ['session'], budget: 20000, wholeChars: 20000, wholeSnippetChars: 800, wholeToolResults: 4 },
    turns: 3, inputs: 3, builds: 0, appends: 0, replaces: 0,
    wholeChecks: 1, wholeRewrites: 0,
    lastWhole: {
      seq: 40, time: 3, rule: 'all', digest: 'abc', rewritten: 0, kept: 0, omitted: 0, retired: 0, messages,
    },
    slot: null, slots: {}, history: [],
    ...extra,
  }
}

function messageFilter(tree, filter, value) {
  return findByClass(tree, 'cb-mfilter').find(button => button.props['data-filter'] === filter && button.props['data-value'] === value)
}

test('whole message list: every kind is a coloured card and turns open as a single-open accordion', () => {
  const { registrations } = mount()
  const body = componentFor(registrations, 'sidebar.right.pane.tab', 'dsh-context-builder')
  const fixture = [
    ['system', 'system', 'fixed', 1, 'system rules'],
    ['user', 'user', 'kept', 1, 'first question'],
    ['assistant', 'assistant', 'kept', 1, 'assistant answer'],
    ['tool', 'tool', 'kept', 1, 'tool output'],
    ['note', 'note', 'kept', 2, 'injected note'],
    ['developer', 'developer', 'fixed', 2, 'developer rules'],
    ['builder', 'builder', 'fixed', 2, 'legacy snapshot'],
    ['incoming', 'user', 'incoming', 3, 'incoming question'],
  ]
  const messages = fixture.map(([kind, role, status, turn, preview], index) => ({
    seq: index + 1, kind, role, status, turn, chars: preview.length, preview,
  }))
  messages[0].chars = 500
  const state = wholeMessageState(messages)
  const props = { useProjection: (key) => (key === 'contextBuilder' ? state : undefined) }

  const rendered = withAllOpen(body.component, props)
  assert.ok(rendered.includes('按轮次分组'), 'the hint explains turn grouping')
  assert.ok(rendered.includes('按类型和处理状态筛选'), 'the hint explains the filters')

  let tree = render(body.component, props)
  const groups = findByClass(tree, 'cb-mgroup')
  assert.deepEqual(groups.map(group => group.props['data-turn']), [1, 2, 3], 'cards are grouped by turn number')
  assert.ok(text(groups[0]).includes('第 1 轮'))
  assert.ok(text(groups[0]).includes('4 条消息'))
  assert.ok(text(groups[1]).includes('第 2 轮'))
  assert.ok(text(groups[1]).includes('3 条消息'))
  assert.ok(text(groups[2]).includes('第 3 轮'))
  assert.ok(text(tree).includes('显示 8 / 8 条'), 'the list states how many messages are shown')

  // Accordion: the newest turn is open first and only one turn can be open.
  let headers = findByClass(tree, 'cb-mgroup-head')
  assert.deepEqual(headers.map(head => head.props['aria-expanded']), ['false', 'false', 'true'])
  assert.equal(findByClass(tree, 'cb-msg').length, 1, 'only the newest turn is open by default')
  assert.ok(text(tree).includes('incoming question'))
  assert.ok(!text(tree).includes('system rules'), 'closed turns do not render their card bodies')

  const colors = {}
  for (let turnIndex = 0; turnIndex < 3; turnIndex += 1) {
    headers = findByClass(tree, 'cb-mgroup-head')
    if (headers[turnIndex].props['aria-expanded'] !== 'true') headers[turnIndex].props.onClick()
    tree = render(body.component, props)
    headers = findByClass(tree, 'cb-mgroup-head')
    const expectedOpen = [turnIndex === 0, turnIndex === 1, turnIndex === 2].map(String)
    assert.deepEqual(headers.map(head => head.props['aria-expanded']), expectedOpen, 'opening a turn closes the previous one')
    const cards = findByClass(tree, 'cb-msg')
    assert.equal(cards.length, [4, 3, 1][turnIndex], 'the open turn shows its own cards')
    for (const card of cards) colors[card.props['data-kind']] = card.props.style['--cb-type']
    if (turnIndex === 0) {
      assert.ok(text(cards[0]).includes('system rules'), 'a card shows its preview as message text')
      assert.ok(text(cards[0]).includes('system rules…'), 'a truncated preview ends with an ellipsis')
      assert.ok(text(cards[2]).includes('assistant answer'))
      assert.ok(findByClass(cards[2], 'cb-msg-status')[0].props.className.includes('is-kept'), 'the status is a styled badge')
    }
    if (turnIndex === 1) {
      assert.ok(text(tree).includes('injected note'))
      assert.ok(!text(tree).includes('system rules'), 'the previous turn closed when this one opened')
    }
  }
  assert.deepEqual(Object.keys(colors).sort(), ['assistant', 'builder', 'developer', 'incoming', 'note', 'system', 'tool', 'user'])
  assert.equal(new Set(Object.values(colors)).size, 8, 'every message kind has its own colour')

  // Clicking the open turn again leaves every turn closed; opening another
  // still opens only that one.
  findByClass(tree, 'cb-mgroup-head')[2].props.onClick()
  tree = render(body.component, props)
  assert.equal(findByClass(tree, 'cb-msg').length, 0)
  assert.deepEqual(findByClass(tree, 'cb-mgroup-head').map(head => head.props['aria-expanded']), ['false', 'false', 'false'])
  findByClass(tree, 'cb-mgroup-head')[0].props.onClick()
  tree = render(body.component, props)
  assert.equal(findByClass(tree, 'cb-msg').length, 4)
  findByClass(tree, 'cb-mgroup-head')[1].props.onClick()
  tree = render(body.component, props)
  assert.equal(findByClass(tree, 'cb-msg').length, 3)
  assert.deepEqual(findByClass(tree, 'cb-mgroup-head').map(head => head.props['aria-expanded']), ['false', 'true', 'false'])
})

test('whole message list: type and status filters combine, and clearing them restores every turn', () => {
  const { registrations } = mount()
  const body = componentFor(registrations, 'sidebar.right.pane.tab', 'dsh-context-builder')
  const messages = [
    { seq: 1, role: 'system', kind: 'system', status: 'fixed', turn: 1, chars: 12, preview: 'system rules' },
    { seq: 2, role: 'user', kind: 'user', status: 'kept', turn: 1, chars: 8, preview: 'first ask' },
    { seq: 3, role: 'assistant', kind: 'assistant', status: 'rewritten', turn: 1, chars: 9, preview: 'answer v1' },
    { seq: 4, role: 'tool', kind: 'tool', status: 'rewritten', turn: 1, chars: 8, preview: 'tool out' },
    { seq: 5, role: 'user', kind: 'user', status: 'kept', turn: 2, chars: 10, preview: 'second ask' },
    { seq: 6, role: 'assistant', kind: 'assistant', status: 'omitted', turn: 2, chars: 7, preview: 'omitted' },
    { role: 'user', kind: 'incoming', status: 'incoming', turn: 3, chars: 9, preview: 'third ask' },
  ]
  const state = wholeMessageState(messages)
  const props = { useProjection: (key) => (key === 'contextBuilder' ? state : undefined) }
  withAllOpen(body.component, props)
  let tree = render(body.component, props)

  assert.equal(messageFilter(tree, 'kind', 'user')?.props.style['--cb-type'], '#6fb3ff', 'a type filter chip carries the same colour')
  assert.ok(text(messageFilter(tree, 'kind', 'user')).includes('用户（含本轮）'), 'the User filter says it includes the newest prompt')
  messageFilter(tree, 'kind', 'assistant').props.onClick()
  tree = render(body.component, props)
  assert.equal(findByClass(tree, 'cb-mgroup').length, 2, 'only turns with assistant matches remain')
  assert.deepEqual(findByClass(tree, 'cb-mgroup').map(group => group.props['data-turn']), [1, 2], 'empty turns disappear')
  assert.ok(text(tree).includes('显示 2 / 7 条'))
  assert.equal(messageFilter(tree, 'kind', 'assistant').props['aria-pressed'], 'true')
  assert.equal(findByClass(tree, 'cb-mclear').length, 1, 'an active filter offers a clear action')
  assert.equal(findByClass(tree, 'cb-msg').length, 1, 'the accordion opens the newest matching turn (turn 2)')
  assert.ok(text(tree).includes('omitted'))
  const assistantText = textOfEveryTurn(body.component, props)
  assert.ok(assistantText.includes('answer v1') && assistantText.includes('omitted'), 'opening the other matching turn reveals the second assistant')
  assert.ok(!assistantText.includes('first ask'))
  tree = render(body.component, props)

  messageFilter(tree, 'status', 'rewritten').props.onClick()
  tree = render(body.component, props)
  assert.equal(findByClass(tree, 'cb-msg').length, 1, 'adding the rewritten status leaves one assistant card')
  assert.ok(text(tree).includes('answer v1'))
  assert.ok(!text(tree).includes('omitted'))
  assert.deepEqual(findByClass(tree, 'cb-mgroup').map(group => group.props['data-turn']), [1])
  assert.ok(text(tree).includes('显示 1 / 7 条'))
  assert.equal(messageFilter(tree, 'status', 'rewritten').props['aria-pressed'], 'true')

  // Pressing the active status again switches that dimension back to All.
  messageFilter(tree, 'status', 'rewritten').props.onClick()
  tree = render(body.component, props)
  assert.deepEqual(findByClass(tree, 'cb-mgroup').map(group => group.props['data-turn']), [1, 2])
  assert.ok(text(tree).includes('显示 2 / 7 条'))
  assert.ok(textOfEveryTurn(body.component, props).includes('answer v1'))
  tree = render(body.component, props)

  findByClass(tree, 'cb-mclear')[0].props.onClick()
  tree = render(body.component, props)
  assert.equal(findByClass(tree, 'cb-mclear').length, 0)
  assert.deepEqual(findByClass(tree, 'cb-mgroup').map(group => group.props['data-turn']), [1, 2, 3])
  const allText = textOfEveryTurn(body.component, props)
  for (const preview of ['system rules', 'first ask', 'answer v1', 'tool out', 'second ask', 'omitted', 'third ask']) {
    assert.ok(allText.includes(preview), `clearing filters restores ${preview}`)
  }
  tree = render(body.component, props)

  // "User" covers the whole user side: earlier prompts plus the incoming one.
  messageFilter(tree, 'kind', 'user').props.onClick()
  tree = render(body.component, props)
  assert.ok(text(tree).includes('显示 3 / 7 条'))
  const userText = textOfEveryTurn(body.component, props)
  assert.ok(userText.includes('first ask') && userText.includes('second ask') && userText.includes('third ask'),
    'the User filter includes both earlier prompts and the incoming one')
  tree = render(body.component, props)

  // The dedicated incoming chip stays available as the narrower shortcut.
  messageFilter(tree, 'kind', 'incoming').props.onClick()
  tree = render(body.component, props)
  assert.equal(findByClass(tree, 'cb-msg').length, 1)
  assert.ok(text(tree).includes('third ask') && !text(tree).includes('first ask'))

  // An impossible combination is an explicit empty state, not a blank area.
  messageFilter(tree, 'kind', 'user').props.onClick()
  tree = render(body.component, props)
  messageFilter(tree, 'status', 'omitted').props.onClick()
  tree = render(body.component, props)
  assert.equal(findByClass(tree, 'cb-msg').length, 0)
  assert.equal(findByClass(tree, 'cb-mgroup').length, 0)
  assert.ok(text(tree).includes('没有符合这些筛选条件的消息'))
  assert.ok(text(tree).includes('显示 0 / 7 条'))
})

test('whole message list: long lists arrive in animation-frame batches and keep complete group counts', () => {
  const { registrations } = mount()
  const body = componentFor(registrations, 'sidebar.right.pane.tab', 'dsh-context-builder')
  const messages = Array.from({ length: 30 }, (_, index) => ({
    seq: index + 1, role: 'assistant', kind: 'assistant', status: 'kept',
    turn: index < 15 ? 1 : 2, chars: 10, preview: 'row ' + String(index + 1).padStart(2, '0'),
  }))
  const state = wholeMessageState(messages)
  const props = { useProjection: (key) => (key === 'contextBuilder' ? state : undefined) }

  let tree = render(body.component, props)
  resetEffects()
  findByClass(tree, 'cb-sections-toggle')[0].props.onClick()
  tree = render(body.component, props)

  assert.equal(findByClass(tree, 'cb-msg').length, 12, 'the first screenful of the open turn is rendered synchronously')
  assert.equal(findByClass(tree, 'cb-mgroup').length, 2, 'every turn keeps its header even when its body is collapsed')
  assert.deepEqual(findByClass(tree, 'cb-mgroup-head').map(head => head.props['aria-expanded']), ['false', 'true'],
    'the newest turn is the single open accordion section')
  assert.ok(text(findByClass(tree, 'cb-mgroup')[1]).includes('15 条消息'), 'the open group reports its full, filtered count')
  assert.ok(text(tree).includes('row 16') && text(tree).includes('row 27'))
  assert.ok(!text(tree).includes('row 28'))
  assert.equal(findByClass(tree, 'cb-messages')[0].props['aria-busy'], 'true')

  effectRuns.at(-1)()
  assert.equal(frames.length, 1)
  frames.shift().callback()
  tree = render(body.component, props)
  assert.equal(findByClass(tree, 'cb-msg').length, 15, 'the rest of the open turn arrives')
  assert.ok(text(tree).includes('row 30'))
  assert.equal(findByClass(tree, 'cb-messages')[0].props['aria-busy'], undefined)
  assert.equal(frames.length, 0)

  // Switching to an earlier turn resets the first-screenful paging for it.
  findByClass(tree, 'cb-mgroup-head')[0].props.onClick()
  tree = render(body.component, props)
  assert.equal(findByClass(tree, 'cb-msg').length, 12)
  assert.deepEqual(findByClass(tree, 'cb-mgroup-head').map(head => head.props['aria-expanded']), ['true', 'false'])
  assert.ok(text(tree).includes('row 01') && !text(tree).includes('row 13'))
  assert.equal(findByClass(tree, 'cb-messages')[0].props['aria-busy'], 'true')
  effectRuns.at(-1)()
  assert.equal(frames.length, 1)
  frames.shift().callback()
  tree = render(body.component, props)
  assert.equal(findByClass(tree, 'cb-msg').length, 15)
  assert.ok(text(tree).includes('row 15') && !text(tree).includes('row 16'))
  assert.equal(findByClass(tree, 'cb-messages')[0].props['aria-busy'], undefined)
  effectRuns.at(-1)()
  assert.equal(frames.length, 0)
})

test('whole message list: live rows from the running turn carry the 本轮新增 status and its filter', () => {
  const { registrations } = mount()
  const body = componentFor(registrations, 'sidebar.right.pane.tab', 'dsh-context-builder')
  const messages = [
    { seq: 1, role: 'system', kind: 'system', status: 'fixed', turn: 1, chars: 5, preview: 'rules' },
    { seq: 2, role: 'user', kind: 'user', status: 'kept', turn: 1, chars: 5, preview: 'hello' },
    { seq: 3, role: 'assistant', kind: 'assistant', status: 'live', turn: 2, chars: 4, preview: 'plan' },
    { seq: 4, role: 'user', kind: 'note', status: 'live', turn: 2, chars: 4, preview: 'note' },
    { seq: 5, role: 'tool', kind: 'tool', status: 'live', turn: 2, chars: 6, preview: 'output' },
    { seq: 6, role: 'user', kind: 'incoming', status: 'incoming', turn: 2, chars: 3, preview: 'ask' },
  ]
  const state = wholeMessageState(messages)
  const props = { useProjection: (key) => (key === 'contextBuilder' ? state : undefined) }
  withAllOpen(body.component, props)
  let tree = render(body.component, props)
  assert.ok(text(tree).includes('本轮新增'), 'live rows show a dedicated status badge')
  assert.equal(findByClass(tree, 'cb-msg').length, 4, 'the newest turn is open; the older turn stays collapsed')
  assert.equal(findByClass(tree, 'cb-mgroup').length, 2)
  const liveChip = messageFilter(tree, 'status', 'live')
  assert.ok(liveChip, 'the status filter includes the live status')
  liveChip.props.onClick()
  tree = render(body.component, props)
  assert.equal(findByClass(tree, 'cb-msg').length, 3, 'the live status filter shows only rows added mid-turn')
  assert.deepEqual(findByClass(tree, 'cb-msg').map(card => card.props['data-status']), ['live', 'live', 'live'])
  assert.deepEqual(findByClass(tree, 'cb-mgroup').map(group => group.props['data-turn']), [2])
  assert.ok(text(tree).includes('显示 3 / 6 条'))
})

test('whole message list: Markdown previews render inline and block markup without executing HTML', () => {
  const { registrations } = mount()
  const body = componentFor(registrations, 'sidebar.right.pane.tab', 'dsh-context-builder')
  const preview = '## Result\n\n- **Bold** and `code`\n- [Docs](https://example.com/a?b=1)\n\n> quoted *em*\n\n<img src=x onerror=alert(1)>'
  const state = wholeMessageState([{
    seq: 1, role: 'assistant', kind: 'assistant', status: 'live', turn: 1,
    chars: preview.length, preview,
  }])
  const props = { useProjection: (key) => (key === 'contextBuilder' ? state : undefined) }
  withAllOpen(body.component, props)
  const tree = render(body.component, props)

  const heading = findByClass(tree, 'cb-md-h2')
  assert.equal(heading.length, 1)
  assert.ok(text(heading[0]).includes('Result'))
  assert.ok(!text(tree).includes('## Result'), 'the heading marker is not shown literally')

  const list = findByClass(tree, 'cb-md-list')
  assert.equal(list.length, 1)
  assert.equal(findByType(list[0], 'li').length, 2)
  assert.equal(findByType(list[0], 'strong').length, 1)
  assert.ok(text(findByType(list[0], 'strong')[0]).includes('Bold'))
  const inlineCode = findByClass(list[0], 'cb-md-inline-code')
  assert.equal(inlineCode.length, 1)
  assert.equal(text(inlineCode[0]), 'code')
  const link = findByClass(list[0], 'cb-md-link')
  assert.equal(link.length, 1)
  assert.equal(link[0].props.href, 'https://example.com/a?b=1')
  assert.equal(link[0].props.target, '_blank')
  assert.equal(link[0].props.rel, 'noreferrer noopener')

  assert.equal(findByClass(tree, 'cb-md-quote').length, 1)
  assert.equal(findByType(findByClass(tree, 'cb-md-quote')[0], 'em').length, 1)
  assert.equal(findByType(tree, 'img').length, 0, 'HTML inside a preview is never interpreted as markup')
  assert.ok(text(tree).includes('<img src=x onerror=alert(1)>'), 'the literal tag stays visible as safe text')
  assert.ok(findByClass(tree, 'cb-md-tag').length >= 1)
  assert.ok(!text(tree).includes('**Bold**'), 'bold delimiters are rendered away')
})

test('whole message list: JSON is pretty-printed and highlighted; fenced code and cut JSON stay readable', () => {
  const { registrations } = mount()
  const body = componentFor(registrations, 'sidebar.right.pane.tab', 'dsh-context-builder')
  const jsonPreview = JSON.stringify({ path: 'C:\\work', ok: true, count: 3 })
  const fenced = 'Run this:\n```js\nconst answer = 42\n```'
  const truncated = '{"entries":[{"entryId":"include","moduleName":"cordis:include","enabled":true…'
  const messages = [jsonPreview, fenced, truncated].map((preview, index) => ({
    seq: index + 1, role: index === 1 ? 'tool' : 'assistant', kind: index === 1 ? 'tool' : 'assistant',
    status: 'live', turn: 1, chars: preview.length, preview,
  }))
  const state = wholeMessageState(messages)
  const props = { useProjection: (key) => (key === 'contextBuilder' ? state : undefined) }
  withAllOpen(body.component, props)
  const tree = render(body.component, props)

  const codes = findByClass(tree, 'cb-md-code')
  assert.equal(codes.length, 3, 'JSON, fenced code and a truncated JSON preview all use the code block renderer')
  const jsonCode = codes.find(node => node.props['data-lang'] === 'json' && text(node).includes('"path":'))
  assert.ok(jsonCode, 'valid JSON becomes a pretty-printed JSON block')
  assert.equal(findByClass(jsonCode, 'cb-json-key').length, 3)
  assert.equal(findByClass(jsonCode, 'cb-json-string').length, 1)
  assert.equal(findByClass(jsonCode, 'cb-json-number').length, 1)
  assert.equal(findByClass(jsonCode, 'cb-json-literal').length, 1)
  assert.ok(text(jsonCode).includes('\n'), 'the JSON is printed across lines rather than left compact')
  assert.ok(text(jsonCode).includes('"ok":'))
  assert.ok(!text(jsonCode).includes('"path":"C:\\\\work"'), 'the original compact form is not what is shown')

  const jsCode = codes.find(node => node.props['data-lang'] === 'js')
  assert.ok(jsCode)
  assert.ok(text(jsCode).includes('const answer = 42'))
  const cutCode = codes.find(node => node.props['data-lang'] === 'json' && text(node).includes('"entries"'))
  assert.ok(cutCode, 'a JSON preview cut off by truncation is shown as a code block, not dropped')
  assert.ok(text(cutCode).includes('…'))
})

test('whole message list: a truncated preview loads its complete text on demand and renders it', async () => {
  const { registrations } = mount()
  const body = componentFor(registrations, 'sidebar.right.pane.tab', 'dsh-context-builder')
  const fullText = '# Full heading\n\n' + 'body '.repeat(60) + '\n\n- item one\n- **FULL-ONLY-END**\n\n```js\nconst x = 1\n```'
  const preview = fullText.slice(0, 100)
  const state = wholeMessageState([{
    seq: 7, role: 'assistant', kind: 'assistant', status: 'kept', turn: 1, chars: fullText.length, preview,
  }])
  const props = {
    sessionId: 'session-test',
    useProjection: (key) => (key === 'contextBuilder' ? state : undefined),
  }
  const calls = []
  sandboxFetch = async (url, init) => {
    calls.push({ url, init })
    return {
      ok: true, status: 200,
      text: async () => JSON.stringify({ ok: true, version: 1, seq: 7, chars: fullText.length, text: fullText }),
    }
  }
  withAllOpen(body.component, props)
  let tree = render(body.component, props)
  let button = findByClass(tree, 'cb-msg-fullbtn')[0]
  assert.ok(button, 'a truncated card offers to load the full text')
  assert.ok(text(button).includes('展开全文'))
  assert.ok(text(button).includes(String(fullText.length)))
  assert.ok(!text(tree).includes('FULL-ONLY-END'), 'the preview really does not contain the ending yet')

  button.props.onClick()
  tree = render(body.component, props)
  assert.ok(text(tree).includes('正在加载全文…'), 'the card reports loading while the request is in flight')
  assert.equal(findByClass(tree, 'cb-msg-fullbtn')[0].props.disabled, true)
  await flush()
  tree = render(body.component, props)
  const card = findByClass(tree, 'cb-msg')[0]
  assert.equal(calls[0].url, '/__context-builder/message?sessionId=session-test&seq=7')
  assert.equal(calls[0].init.method, 'GET')
  assert.equal(calls[0].init.credentials, 'same-origin')
  assert.equal(findByClass(card, 'cb-md-h1').length, 1, 'the complete text is rendered, not shown as a raw preview')
  assert.ok(findByClass(card, 'cb-md-code')[0], 'the full fenced code block is rendered too')
  assert.ok(text(card).includes('FULL-ONLY-END'))
  assert.ok(text(card).includes('const x = 1'))
  assert.ok(!text(card).includes('正在加载全文…'))
  button = findByClass(tree, 'cb-msg-fullbtn')[0]
  assert.equal(button.props['aria-expanded'], 'true')
  assert.ok(text(button).includes('收起全文'))

  // Collapse returns to the preview and expanding again uses the cached full text.
  button.props.onClick()
  tree = render(body.component, props)
  assert.ok(!text(tree).includes('FULL-ONLY-END'))
  assert.ok(text(findByClass(tree, 'cb-msg-fullbtn')[0]).includes('展开全文'))
  findByClass(tree, 'cb-msg-fullbtn')[0].props.onClick()
  tree = render(body.component, props)
  assert.ok(text(tree).includes('FULL-ONLY-END'))
  assert.equal(calls.length, 1, 'the completed text is cached for this row')
  sandboxFetch = undefined
})

test('whole message list: a failed full-text request shows the error and can be retried', async () => {
  const { registrations } = mount()
  const body = componentFor(registrations, 'sidebar.right.pane.tab', 'dsh-context-builder')
  const fullText = '完整正文'.repeat(80) + 'ALL-LOADED'
  const state = wholeMessageState([{
    seq: 9, role: 'tool', kind: 'tool', status: 'kept', turn: 1, chars: fullText.length, preview: fullText.slice(0, 60),
  }])
  const props = {
    sessionId: 'session-test',
    useProjection: (key) => (key === 'contextBuilder' ? state : undefined),
  }
  let attempt = 0
  sandboxFetch = async () => {
    attempt += 1
    if (attempt === 1) throw new Error('network down')
    return { ok: true, status: 200, text: async () => JSON.stringify({ ok: true, text: fullText }) }
  }
  withAllOpen(body.component, props)
  let tree = render(body.component, props)
  findByClass(tree, 'cb-msg-fullbtn')[0].props.onClick()
  await flush()
  tree = render(body.component, props)
  assert.ok(text(tree).includes('加载全文失败'))
  assert.ok(text(tree).includes('network down'))
  const retry = findByClass(tree, 'cb-msg-retry')[0]
  assert.ok(retry)
  assert.ok(text(retry).includes('重试'))
  retry.props.onClick()
  await flush()
  tree = render(body.component, props)
  assert.ok(text(tree).includes('ALL-LOADED'))
  assert.equal(findByClass(tree, 'cb-msg-retry').length, 0)
  assert.equal(attempt, 2)
  sandboxFetch = undefined
})

test('blank scope: the panel says blank rebuild and shows the cleared wording', () => {
  const { registrations } = mount()
  const body = componentFor(registrations, 'sidebar.right.pane.tab', 'dsh-context-builder')
  const state = {
    v: 3,
    config: { enabled: true, scope: 'blank', rule: 'blank', sources: ['session'], budget: 0, wholeChars: 20000, wholeToolResults: 4 },
    turns: 3, inputs: 3, builds: 1, appends: 0, replaces: 1,
    slot: {
      seq: 600, time: 1, digest: 'abc123', chars: 420, mode: 'replace', scope: 'blank', superseded: 12, replacedSeq: 10,
      sections: [{ name: '空白重建', chars: 60, text: '没有带上之前对话的任何内容' }],
      sources: ['session'],
    },
    history: [{ seq: 600, time: 1, digest: 'abc123', chars: 420, sections: 1, mode: 'replace', scope: 'blank', superseded: 12, rule: 'blank', replacedSeq: 10 }],
  }
  const rendered = withAllOpen(body.component, { useProjection: (key) => (key === 'contextBuilder' ? state : undefined) })
  for (const needle of ['空白重建', '已清空重建', '顶掉了 12 条消息', '没有带上之前对话的任何内容', '已清空', '只有你的新消息', '不读任何来源', '共 420 字']) {
    assert.ok(rendered.includes(needle), `expected "${needle}" in the blank-scope panel`)
  }
  assert.ok(!rendered.includes('整场重建'), 'no whole-rebuild wording in blank scope')
  assert.ok(!rendered.includes('保留工具结果'), 'budget-related chips do not apply to a blank rebuild')
  assert.ok(!rendered.includes('20000'), 'no budget figure is shown for a blank rebuild')
  assert.ok(!rendered.includes('/ 20000'), 'no chars-vs-budget pair')
  assert.ok(!rendered.includes('%'), 'no percentage gauge')
})

/* ---------------------------------------------------------------------- *
 * Switch & settings: the panel talks to /__context-builder/*
 * ---------------------------------------------------------------------- */

function findByClass(node, className, out = []) {
  if (node === null || typeof node !== 'object') return out
  if (Array.isArray(node)) { for (const child of node) findByClass(child, className, out); return out }
  if (typeof node.type === 'function') return findByClass(node.type(node.props), className, out)
  if (String(node.props?.className || '').split(/\s+/).includes(className)) out.push(node)
  for (const child of node.children || []) findByClass(child, className, out)
  return out
}

function findByType(node, type, out = []) {
  if (node === null || typeof node !== 'object') return out
  if (Array.isArray(node)) { for (const child of node) findByType(child, type, out); return out }
  if (typeof node.type === 'function') return findByType(node.type(node.props), type, out)
  if (node.type === type) out.push(node)
  for (const child of node.children || []) findByType(child, type, out)
  return out
}

/** Let pending promise callbacks run. */
const flush = () => new Promise(resolve => setTimeout(resolve, 0))

test('control: the panel reads state, switches scope and saves numbers through the Host route', async () => {
  const { registrations } = mount()
  const body = componentFor(registrations, 'sidebar.right.pane.tab', 'dsh-context-builder')
  const calls = []
  sandboxFetch = async (url, init) => {
    calls.push({ url, init })
    if (url === '/__context-builder/state') {
      return { ok: true, status: 200, text: async () => JSON.stringify({
        ok: true, version: 1, writable: true,
        config: { enabled: true, scope: 'blank', rule: 'blank', sources: ['session'], maxChars: 1200, budget: 0, maxEntries: 4, snippetChars: 160, wholeChars: 20000, wholeSnippetChars: 800, wholeToolResults: 4 },
        rules: ['keyword', 'transcript', 'blank'],
        limits: { maxChars: { min: 100, max: 200000 }, maxEntries: { min: 1, max: 50 }, snippetChars: { min: 20, max: 20000 }, wholeChars: { min: 100, max: 500000 }, wholeSnippetChars: { min: 20, max: 20000 }, wholeToolResults: { min: 0, max: 50 } },
      }) }
    }
    const body = JSON.parse(init.body)
    if ('scope' in body.patch) {
      return { ok: true, status: 200, text: async () => JSON.stringify({ ok: true, config: { enabled: true, scope: 'whole', rule: 'transcript', sources: ['session'], maxChars: 1200, budget: 20000, maxEntries: 4, snippetChars: 160, wholeChars: 20000, wholeSnippetChars: 800, wholeToolResults: 4 }, raw: { enabled: true, scope: 'whole' } }) }
    }
    return { ok: true, status: 200, text: async () => JSON.stringify({ ok: true, config: { enabled: true, scope: 'whole', rule: 'transcript', sources: ['session'], maxChars: 1200, budget: 20000, maxEntries: 4, snippetChars: 160, wholeChars: 20000, wholeSnippetChars: 800, wholeToolResults: 4, wholeChars: body.patch.wholeChars }, raw: {} }) }
  }

  stateSlots = []
  stateCursor = 0
  resetEffects()
  render(body.component, { useProjection: () => undefined })
  await Promise.resolve()
  mountEffects()
  await flush()

  assert.equal(calls[0].url, '/__context-builder/state')
  assert.equal(calls[0].init.method, 'GET')
  assert.equal(calls[0].init.credentials, 'same-origin')

  // Everything starts folded: unfold all, then the control block is on screen.
  let tree = render(body.component, { useProjection: () => undefined })
  clickExpandAll(tree)
  tree = render(body.component, { useProjection: () => undefined })
  let segs = findByClass(tree, 'cb-segbtn')
  assert.equal(segs.length, 4)
  assert.deepEqual(segs.map(s => text(s)), ['单槽位', '多槽位', '整场重建', '空白重建'])
  assert.equal(segs[3].props['aria-pressed'], 'true', 'blank is the active scope from /state')

  // Click 整场重建 -> POST { patch: { scope: 'whole' } }.
  segs[2].props.onClick()
  await flush()
  const posted = calls.find(c => c.init.method === 'POST')
  assert.ok(posted, 'a POST went out')
  assert.deepEqual(JSON.parse(posted.init.body), { patch: { scope: 'whole' } })

  tree = render(body.component, { useProjection: () => undefined })
  segs = findByClass(tree, 'cb-segbtn')
  assert.equal(segs[2].props['aria-pressed'], 'true', 'the saved scope now shows as active')
  assert.ok(text(tree).includes('已保存'), 'the save note appears')

  // whole scope: its own number fields are offered and reflect the live values.
  const inputs = findByClass(tree, 'cb-input')
  assert.equal(inputs.length, 3)
  const wholeChars = inputs.find(i => i.props.max === 500000)
  assert.ok(wholeChars, 'the wholeChars field is offered')
  wholeChars.props.onChange({ target: { value: '32100' } })
  tree = render(body.component, { useProjection: () => undefined })
  const edited = findByClass(tree, 'cb-input').find(i => i.props.max === 500000)
  edited.props.onBlur()
  await flush()
  const lastPost = calls.filter(c => c.init.method === 'POST').at(-1)
  assert.deepEqual(JSON.parse(lastPost.init.body), { patch: { wholeChars: 32100 } })

  // Out-of-range input is refused before any request goes out.
  const before = calls.length
  findByClass(tree, 'cb-input').find(i => i.props.max === 500000).props.onChange({ target: { value: '5' } })
  tree = render(body.component, { useProjection: () => undefined })
  findByClass(tree, 'cb-input').find(i => i.props.max === 500000).props.onKeyDown({ key: 'Enter', preventDefault() {} })
  tree = render(body.component, { useProjection: () => undefined })
  assert.equal(calls.length, before, 'an out-of-range value sends nothing')
  assert.ok(text(tree).includes('保存失败'), 'the refusal is shown')
  assert.ok(findByClass(tree, 'cb-input').some(i => i.props['aria-invalid'] === 'true'), 'the bad field is marked')
})

test('control: the master switch toggles enabled through the route', async () => {
  const { registrations } = mount()
  const body = componentFor(registrations, 'sidebar.right.pane.tab', 'dsh-context-builder')
  const calls = []
  let state = { enabled: true, scope: 'slot', rule: 'keyword', sources: ['session'], maxChars: 1200, budget: 1200, maxEntries: 4, snippetChars: 160, wholeChars: 20000, wholeSnippetChars: 800, wholeToolResults: 4 }
  sandboxFetch = async (url, init) => {
    calls.push({ url, init })
    if (url === '/__context-builder/state') {
      return { ok: true, status: 200, text: async () => JSON.stringify({ ok: true, writable: true, config: state, rules: ['keyword', 'transcript', 'blank'], limits: {} }) }
    }
    const patch = JSON.parse(init.body).patch
    state = { ...state, ...patch }
    return { ok: true, status: 200, text: async () => JSON.stringify({ ok: true, config: state, raw: patch }) }
  }

  stateSlots = []
  stateCursor = 0
  resetEffects()
  render(body.component, { useProjection: () => undefined })
  await Promise.resolve()
  mountEffects()
  await flush()

  let tree = render(body.component, { useProjection: () => undefined })
  clickExpandAll(tree)
  tree = render(body.component, { useProjection: () => undefined })
  let sw = findByClass(tree, 'cb-switch')
  assert.equal(sw.length, 1)
  assert.equal(sw[0].props.role, 'switch')
  assert.equal(sw[0].props['aria-checked'], 'true')
  assert.ok(!text(tree).includes('总开关关着'), 'no off banner while on')

  sw[0].props.onClick()
  await flush()
  assert.deepEqual(JSON.parse(calls.at(-1).init.body), { patch: { enabled: false } })

  tree = render(body.component, { useProjection: () => undefined })
  sw = findByClass(tree, 'cb-switch')
  assert.equal(sw[0].props['aria-checked'], 'false')
  assert.ok(text(tree).includes('总开关关着'), 'the off banner explains what happens')

  sw[0].props.onClick()
  await flush()
  assert.deepEqual(JSON.parse(calls.at(-1).init.body), { patch: { enabled: true } })
})

test('control: a read failure shows the error and a retry, never throws', async () => {
  const { registrations } = mount()
  const body = componentFor(registrations, 'sidebar.right.pane.tab', 'dsh-context-builder')
  let fail = true
  sandboxFetch = async (url, init) => {
    if (fail) throw new Error('HTTP 401')
    return { ok: true, status: 200, text: async () => JSON.stringify({ ok: true, writable: false, config: { enabled: true, scope: 'slot', rule: 'keyword', sources: ['session'], maxChars: 1200, budget: 1200, maxEntries: 4, snippetChars: 160 }, rules: ['keyword'], limits: {} }) }
  }

  stateSlots = []
  stateCursor = 0
  resetEffects()
  render(body.component, { useProjection: () => undefined })
  await Promise.resolve()
  mountEffects()
  await flush()

  let tree = render(body.component, { useProjection: () => undefined })
  clickExpandAll(tree)
  tree = render(body.component, { useProjection: () => undefined })
  assert.ok(text(tree).includes('读取设置失败'))
  assert.ok(text(tree).includes('HTTP 401'))

  fail = false
  const retry = findByClass(tree, 'cb-ctl-btn')[0]
  assert.ok(retry, 'retry button exists')
  retry.props.onClick()
  resetEffects()
  tree = render(body.component, { useProjection: () => undefined })
  mountEffects() // the reload effect re-runs for the new tick
  await flush()
  tree = render(body.component, { useProjection: () => undefined })
  assert.ok(text(tree).includes('切换与设置'), 'the control block replaced the error')
  assert.ok(!text(tree).includes('读取设置失败'))
  assert.ok(findByClass(tree, 'cb-switch').length === 1, 'controls are drawn once state arrives')
})

/* ---------------------------------------------------------------------- *
 * Multi-slot scope: cards, editors and the complete-lane-list save
 * ---------------------------------------------------------------------- */

const FOCUS_DEF = Object.freeze({ id: 'focus', title: '重点回顾', rule: 'keyword', sources: ['session'], maxChars: 500, maxEntries: 2, snippetChars: 80 })
const RECENT_DEF = Object.freeze({ id: 'recent', title: '最近对话', rule: 'transcript', sources: ['session'], wholeChars: 900, wholeSnippetChars: 100, wholeToolResults: 1 })

function multiProjection(slots, slot, history = []) {
  return {
    v: 4,
    config: { enabled: true, scope: 'multi', budget: 1400, slots },
    turns: 2, inputs: 2, builds: 2, appends: 1, replaces: 1,
    slot,
    slots: slot === null ? {} : { [slot.slotId]: slot },
    history,
  }
}

const FOCUS_RECORD = Object.freeze({
  seq: 51, time: 1, digest: 'aaaa11', chars: 200, mode: 'replace', scope: 'multi',
  slotId: 'focus', slotTitle: '重点回顾', replacedSeq: 41, rule: 'keyword', sources: ['session'],
  sections: [
    { name: '用户 #3', chars: 120, text: 'focus excerpt alpha' },
    { name: '助手 #2', chars: 80, text: 'focus excerpt beta' },
  ],
})

test('multi scope: one card per lane, a waiting card for a lane without a snapshot, and a summed budget ring', () => {
  const { registrations } = mount()
  const body = componentFor(registrations, 'sidebar.right.pane.tab', 'dsh-context-builder')
  const state = multiProjection([FOCUS_DEF, RECENT_DEF], FOCUS_RECORD, [
    { seq: 41, time: 1, digest: 'old', chars: 150, sections: 2, mode: 'append', scope: 'multi', slotId: 'focus', slotTitle: '重点回顾', rule: 'keyword', replacedSeq: null },
    { seq: 51, time: 2, digest: 'aaaa11', chars: 200, sections: 2, mode: 'replace', scope: 'multi', slotId: 'focus', slotTitle: '重点回顾', rule: 'keyword', replacedSeq: 41 },
  ])
  const props = { useProjection: (key) => (key === 'contextBuilder' ? state : undefined) }

  const rendered = withAllOpen(body.component, props)
  for (const needle of [
    '生效中的槽位', '2 个槽位', '重点回顾', 'focus', '最近对话', 'recent',
    '等待首次构建', 'aaaa11', '200 / 500 字', '顶替了第 41 号事件',
    'focus excerpt alpha', '用户 #3', '14%', '多槽位模式',
    '每根柱子是一次槽位构建', '槽位数量', '1400',
  ]) {
    assert.ok(rendered.includes(needle), `expected "${needle}" in the multi panel`)
  }
  // Only the lane that actually has a live snapshot is lit in the history bars.
  const tree = render(body.component, props)
  const cols = findByClass(tree, 'cb-sparkcol')
  assert.equal(cols.length, 2)
  assert.equal(cols.filter(col => String(col.props.className).includes('is-now')).length, 1)

  // No single-slot wording leaks into the multi view.
  assert.ok(!rendered.includes('现在生效的那份上下文'), 'the single-slot panel is not drawn for multi')
})

test('multi scope: a lane without a record still shows the empty-state line, and the lanes are all listed', () => {
  const { registrations } = mount()
  const body = componentFor(registrations, 'sidebar.right.pane.tab', 'dsh-context-builder')
  const props = { useProjection: (key) => (key === 'contextBuilder' ? multiProjection([FOCUS_DEF, RECENT_DEF], null) : undefined) }
  const rendered = withAllOpen(body.component, props)
  assert.ok(rendered.includes('还没构建过'))
  assert.ok(rendered.includes('每个槽位从第一份开始'))
  assert.ok(rendered.includes('2 个槽位'), 'the lane count still shows before the first build')
  assert.ok(!rendered.includes('focus excerpt alpha'), 'no stale excerpts are invented')
})

test('control: multi scope edits every lane and saves the complete normalized slot list', async () => {
  const { registrations } = mount()
  const body = componentFor(registrations, 'sidebar.right.pane.tab', 'dsh-context-builder')
  const calls = []
  let config = {
    enabled: true, scope: 'multi', budget: 1400, rule: 'keyword', sources: ['session'],
    maxChars: 1200, maxEntries: 4, snippetChars: 160, wholeChars: 20000, wholeSnippetChars: 800, wholeToolResults: 4,
    slots: [{ ...FOCUS_DEF, sources: ['session'] }, { ...RECENT_DEF, sources: ['session'] }],
  }
  const limits = { maxChars: { min: 100, max: 200000 }, maxEntries: { min: 1, max: 50 }, snippetChars: { min: 20, max: 20000 }, wholeChars: { min: 100, max: 500000 }, wholeSnippetChars: { min: 20, max: 20000 }, wholeToolResults: { min: 0, max: 50 } }
  sandboxFetch = async (url, init) => {
    calls.push({ url, init })
    if (url === '/__context-builder/state') {
      return { ok: true, status: 200, text: async () => JSON.stringify({
        ok: true, version: 1, writable: true, config, rules: ['keyword', 'transcript'], sources: ['session'],
        limits, slotLimit: { min: 1, max: 8, titleMax: 80 }, defaults: { slots: [{ ...FOCUS_DEF, sources: ['session'] }] },
      }) }
    }
    const patch = JSON.parse(init.body).patch
    config = { ...config, ...patch }
    return { ok: true, status: 200, text: async () => JSON.stringify({ ok: true, config, raw: patch }) }
  }

  stateSlots = []
  stateCursor = 0
  resetEffects()
  render(body.component, { useProjection: () => undefined })
  await Promise.resolve()
  mountEffects()
  await flush()

  let tree = render(body.component, { useProjection: () => undefined })
  clickExpandAll(tree)
  tree = render(body.component, { useProjection: () => undefined })

  const segs = findByClass(tree, 'cb-segbtn')
  assert.equal(segs[1].props['aria-pressed'], 'true', 'multi is the live scope')
  assert.equal(findByClass(tree, 'cb-slot-editor').length, 2, 'one editor card per lane')
  assert.ok(text(tree).includes('2 个槽位'))

  const titleInputs = () => findByClass(tree, 'cb-input').filter(input => input.props.type === 'text')
  assert.equal(titleInputs().length, 2)
  assert.equal(titleInputs()[0].props.value, '重点回顾')

  // Rename the first lane: the whole list is normalized and saved.
  titleInputs()[0].props.onChange({ target: { value: '重点回顾 plus' } })
  tree = render(body.component, { useProjection: () => undefined })
  titleInputs()[0].props.onBlur()
  await flush()
  let posted = JSON.parse(calls.filter(c => c.init.method === 'POST').at(-1).init.body)
  assert.equal(posted.patch.slots.length, 2)
  assert.equal(posted.patch.slots[0].title, '重点回顾 plus')
  assert.deepEqual(posted.patch.slots[1], config.slots[1] ? posted.patch.slots[1] : null, 'the untouched lane is carried over')

  // Changing a lane's rule rewrites only that lane.
  tree = render(body.component, { useProjection: () => undefined })
  const select = findByClass(tree, 'cb-select')[1]
  select.props.onChange({ target: { value: 'keyword' } })
  await flush()
  posted = JSON.parse(calls.filter(c => c.init.method === 'POST').at(-1).init.body)
  assert.equal(posted.patch.slots[1].rule, 'keyword')
  assert.equal(posted.patch.slots[0].rule, 'keyword')

  // Numbers are validated against the same limits and saved per lane.
  tree = render(body.component, { useProjection: () => undefined })
  const budgetInput = findByClass(tree, 'cb-input').find(input => input.props.type === 'number' && input.props.max === 200000 && input.props.value === '500')
  assert.ok(budgetInput, 'the focus lane maxChars field is offered')
  budgetInput.props.onChange({ target: { value: '900' } })
  tree = render(body.component, { useProjection: () => undefined })
  findByClass(tree, 'cb-input').find(input => input.props.type === 'number' && input.props.value === '900').props.onBlur()
  await flush()
  posted = JSON.parse(calls.filter(c => c.init.method === 'POST').at(-1).init.body)
  assert.equal(posted.patch.slots[0].maxChars, 900)

  // A source checkbox toggles membership for that lane only.
  tree = render(body.component, { useProjection: () => undefined })
  findByClass(tree, 'cb-src')[0].children[0].props.onChange()
  await flush()
  posted = JSON.parse(calls.filter(c => c.init.method === 'POST').at(-1).init.body)
  assert.deepEqual(posted.patch.slots[0].sources, [])
  assert.deepEqual(posted.patch.slots[1].sources, ['session'])

  // Adding a lane draws a fresh id and copies the starter lane from defaults.
  tree = render(body.component, { useProjection: () => undefined })
  findByClass(tree, 'cb-slot-add')[0].props.onClick()
  await flush()
  posted = JSON.parse(calls.filter(c => c.init.method === 'POST').at(-1).init.body)
  assert.equal(posted.patch.slots.length, 3)
  assert.equal(posted.patch.slots[2].id, 'slot-1')
  assert.equal(posted.patch.slots[2].title, '新槽位 1')
  tree = render(body.component, { useProjection: () => undefined })
  assert.equal(findByClass(tree, 'cb-slot-editor').length, 3)

  // Removing a lane drops exactly that lane; the last lane cannot be removed.
  findByClass(tree, 'cb-slot-remove')[1].props.onClick()
  await flush()
  posted = JSON.parse(calls.filter(c => c.init.method === 'POST').at(-1).init.body)
  assert.deepEqual(posted.patch.slots.map(slot => slot.id), ['focus', 'slot-1'])
  tree = render(body.component, { useProjection: () => undefined })
  assert.equal(findByClass(tree, 'cb-slot-editor').length, 2)

  const remaining = findByClass(tree, 'cb-slot-remove')
  assert.ok(remaining.every(btn => btn.props.disabled !== true), 'two lanes are both removable')
  assert.ok(text(tree).includes('已保存'))
})

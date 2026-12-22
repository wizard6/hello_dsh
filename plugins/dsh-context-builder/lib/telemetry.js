/**
 * Session projection for the context-builder telemetry panel.
 *
 * The fold is pure and synchronous over committed Session events: it records
 * the builder's current (latest) slot, each named multi-slot lane, counters
 * and a short build log. Retiring a lane's live node removes that lane from
 * the snapshot, so a removed (or later re-added) lane never looks active when
 * only its tombstone is on the surface. The client never folds events itself — it reads the
 * finished value through `useProjection`.
 *
 * State is plain JSON so the projection cache can checkpoint it.
 */

import { publicConfig, slotBudget } from './config.js'
import { displayText, WHOLE_MESSAGE_PREVIEW_CHARS } from './surface.js'

export const TELEMETRY_KEY = 'contextBuilder'
/**
 * 2: config gained `scope` / `budget`; slot gained `scope` / `superseded`.
 * 3: `scope: blank` added — `budget` is 0 there (nothing is measured) and
 *    `slot.scope` may be 'blank'.
 * 4: `scope: multi` added — config carries normalized `slots`, the state keeps
 *    a `slots` map keyed by lane id, and build records carry slotId/slotTitle.
 * 5: whole rebuilds log one `plugin:context-builder/check` record per pass even
 *    when they write no message. The state tracks those passes separately from
 *    the per-node replacements (`wholeChecks` / `wholeRewrites` / `lastWhole`).
 * 6: messages produced while a turn is running are appended live to
 *    `lastWhole.messages` (assistant / tool / runtime notes) without waiting
 *    for the next human-input check record.
 */
export const TELEMETRY_VERSION = 6
/** Ignorable log record emitted once for every whole rebuild pass. */
export const WHOLE_CHECK_EVENT = 'plugin:context-builder/check'
export const HISTORY_LIMIT = 24

/**
 * Tiny schema-shaped guard: the projection seams only call `parse`, and both a
 * stored checkpoint and a wire value pass through this check unchanged.
 */
const passthrough = { parse: value => value }

const stateGuard = {
  parse(value) {
    if (value === null || typeof value !== 'object' || value.v !== TELEMETRY_VERSION) {
      throw new Error('context-builder telemetry: incompatible checkpoint')
    }
    return value
  },
}

function contentText(content) {
  if (!Array.isArray(content)) return ''
  let text = ''
  for (const block of content) {
    if (block !== null && typeof block === 'object' && block.type === 'text' && typeof block.text === 'string') {
      text += block.text
    }
  }
  return text
}

/**
 * @param {object} config - resolved plugin config.
 * @returns {object} the empty-log state.
 */
export function initialTelemetry(config) {
  return {
    v: TELEMETRY_VERSION,
    config: publicConfig(config),
    turns: 0,
    inputs: 0,
    builds: 0,
    appends: 0,
    replaces: 0,
    wholeChecks: 0,
    wholeRewrites: 0,
    lastWhole: null,
    lastInput: null,
    slot: null,
    slots: {},
    history: [],
  }
}

/**
 * Before v5 a whole pass that wrote nothing left no trace in the log. Rebuild
 * the old count until the first v5 record arrives: every human message in a
 * whole-only history implies one pass. Mixed histories cannot tell which
 * passes were whole, so they start from zero instead of guessing.
 */
function legacyWholeChecks(state) {
  const history = Array.isArray(state.history) ? state.history : []
  if (state.config?.scope !== 'whole') return 0
  if (history.some(row => row?.scope !== 'whole')) return 0
  return Number.isSafeInteger(state.inputs) && state.inputs > 0 ? state.inputs : 0
}

/** Keep the last pass's message list plain, bounded JSON for the Client view. */
function wholeMessages(value) {
  if (!Array.isArray(value)) return []
  const out = []
  for (const item of value) {
    if (item === null || typeof item !== 'object') continue
    out.push({
      ...(Number.isSafeInteger(item.seq) ? { seq: item.seq } : {}),
      role: typeof item.role === 'string' ? item.role : '',
      kind: typeof item.kind === 'string' ? item.kind : '',
      status: typeof item.status === 'string' ? item.status : '',
      ...(Number.isSafeInteger(item.turn) && item.turn > 0 ? { turn: item.turn } : {}),
      chars: Number.isSafeInteger(item.chars) && item.chars >= 0 ? item.chars : 0,
      preview: typeof item.preview === 'string' ? item.preview.slice(0, 500) : '',
    })
  }
  return out
}

function liveWholeRow(event, role, kind, content, turn) {
  const text = displayText(content)
  return {
    seq: event.seq,
    role,
    kind,
    status: 'live',
    ...(Number.isSafeInteger(turn) && turn > 0 ? { turn } : {}),
    chars: text.length,
    preview: text.slice(0, WHOLE_MESSAGE_PREVIEW_CHARS),
  }
}

function appendWholeRow(state, whole, row) {
  const messages = wholeMessages([row])
  if (messages.length === 0) return state
  return { ...state, lastWhole: { ...whole, messages: [...whole.messages, ...messages] } }
}

function appendWholeRowBeforeIncoming(state, whole, row) {
  const messages = wholeMessages([row])
  if (messages.length === 0) return state
  const next = whole.messages.slice()
  const pending = next.findIndex(item => item?.kind === 'incoming' && !Number.isSafeInteger(item.seq))
  if (pending >= 0) next.splice(pending, 0, ...messages)
  else next.push(...messages)
  return { ...state, lastWhole: { ...whole, messages: next } }
}

/**
 * The check record is written at the start of a human turn. Assistant
 * messages, tool results and runtime injections produced after that are still
 * model-visible context, so reflect them in `lastWhole.messages` as their
 * events arrive. This only observes the log: the real whole rebuild still
 * runs once per human input.
 */
function withLiveWholeMessage(state, event) {
  const whole = state.lastWhole
  if (state.config?.scope !== 'whole' || state.config?.enabled === false
    || whole === null || typeof whole !== 'object' || !Array.isArray(whole.messages)
    || whole.messages.length === 0) return state
  const op = event.surfaceOp
  const appended = op === undefined || op === 'append' || op?.op === 'append'
  if (!appended || !Number.isSafeInteger(event.seq) || event.seq <= whole.seq) return state
  const turn = Number.isSafeInteger(event.data?.turn) && event.data.turn > 0
    ? event.data.turn
    : (Number.isSafeInteger(state.turns) && state.turns > 0 ? state.turns : undefined)

  if (event.type === 'user/message') {
    const source = event.data?.source
    if (source === null || typeof source !== 'object') return state
    // Context-builder envelopes carry our own rewritten copies. The next
    // check record will describe the rebuilt surface as a whole.
    if (source.kind === 'context-builder' || source.contextBuilder?.scope === 'whole') return state
    if (source.kind === 'user') {
      // The check record already contains this turn's human input as the
      // synthetic `incoming` tail row. Its real event only supplies the seq.
      const pending = whole.messages.findIndex(row => row?.kind === 'incoming' && !Number.isSafeInteger(row.seq))
      if (pending >= 0) {
        const messages = whole.messages.slice()
        messages[pending] = { ...messages[pending], seq: event.seq }
        return { ...state, lastWhole: { ...whole, messages } }
      }
    }
    const role = event.data?.role === 'assistant' ? 'assistant' : event.data?.role === 'tool' ? 'tool' : 'user'
    const kind = role === 'user' ? (source.kind === 'user' ? 'user' : 'note') : role
    return appendWholeRow(state, whole, liveWholeRow(event, role, kind, event.data?.content, turn))
  }
  if (event.type === 'assistant/message') {
    const message = event.data?.message
    if (message === null || typeof message !== 'object' || message.role !== 'assistant') return state
    return appendWholeRow(state, whole, liveWholeRow(event, 'assistant', 'assistant', message.content, turn))
  }
  if (event.type === 'tool/result') {
    const message = event.data?.message
    if (message === null || typeof message !== 'object') return state
    return appendWholeRow(state, whole, liveWholeRow(event, 'tool', 'tool', message.content, turn))
  }
  if (event.type === 'system/message' || event.type === 'developer/message') {
    const role = event.type === 'system/message' ? 'system' : 'developer'
    // The system prompt is appended right after the pre-step check on a fresh
    // session, before the human message event. Keep it ahead of the pending
    // incoming row so the list stays in model-visible order.
    return appendWholeRowBeforeIncoming(state, whole, liveWholeRow(event, role, role, event.data?.message?.content, turn))
  }
  return state
}

/**
 * Pure transition. Returns the same reference for events the telemetry ignores.
 * @param {object} state - previous state.
 * @param {{type: string, seq: number, time: number, data: any, surfaceOp?: any, sourceEventSeqs?: number[]}} event - committed Session event.
 * @returns {object} next state.
 */
export function reduceTelemetry(state, event) {
  if (event.type === 'turn/start') return { ...state, turns: state.turns + 1 }
  if (event.type === WHOLE_CHECK_EVENT) {
    const data = event.data !== null && typeof event.data === 'object' ? event.data : {}
    const count = name => (Number.isSafeInteger(data[name]) && data[name] >= 0 ? data[name] : 0)
    const previous = Number.isSafeInteger(state.wholeChecks) && state.wholeChecks > 0
      ? state.wholeChecks
      : legacyWholeChecks(state)
    const rewritten = count('rewritten')
    const omitted = count('omitted')
    return {
      ...state,
      wholeChecks: previous + 1,
      // Omitting a message's text also replaces that message with a
      // same-role placeholder, so both counts are changed messages.
      wholeRewrites: (Number.isSafeInteger(state.wholeRewrites) ? state.wholeRewrites : 0) + rewritten + omitted,
      lastWhole: {
        seq: event.seq,
        time: event.time,
        rule: typeof data.rule === 'string' ? data.rule : '',
        digest: typeof data.digest === 'string' ? data.digest : '',
        rewritten,
        kept: count('kept'),
        omitted,
        retired: count('retired'),
        messages: wholeMessages(data.messages),
      },
    }
  }
  state = withLiveWholeMessage(state, event)
  if (event.type !== 'user/message') return state
  let source = event.data?.source
  if (source === null || typeof source !== 'object') return state
  // Per-node whole rebuilds keep the message's original source kind (a human
  // stays 'user', an assistant stays 'model') and add this provenance marker.
  // Normalize it into the historical context-builder record shape below.
  if (source.kind !== 'context-builder' && source.contextBuilder?.scope === 'whole') {
    source = { ...source, ...source.contextBuilder, kind: 'context-builder' }
  }

  if (source.kind === 'user') return { ...state, inputs: state.inputs + 1, lastInput: event.time }
  if (source.kind !== 'context-builder') return state
  if (source.retired === true) return retireTelemetry(state, event)

  const text = contentText(event.data.content)
  // A per-node whole-surface replacement carries `originalSeq`/`originalRole`.
  // It is one node of a whole rebuild, not a standalone slot; the build row
  // is still recorded, while `slot` (the current visible context) stays empty.
  if (Number.isSafeInteger(source.originalSeq)) {
    const scope = source.scope === 'whole' ? 'whole' : 'slot'
    const replaced = event.surfaceOp !== 'append' && event.surfaceOp?.op === 'replace'
    const record = {
      seq: event.seq,
      time: event.time,
      digest: typeof source.digest === 'string' ? source.digest : '',
      chars: text.length,
      sections: Array.isArray(source.sections) ? source.sections.length : 0,
      mode: replaced ? 'replace' : 'append',
      scope,
      superseded: replaced ? 1 : 0,
      rule: typeof source.rule === 'string' ? source.rule : '',
      replacedSeq: replaced ? event.surfaceOp.startSeq : null,
      slotId: null,
      slotTitle: null,
      budget: 0,
    }
    const history = state.history.length >= HISTORY_LIMIT
      ? [...state.history.slice(1), record]
      : [...state.history, record]
    // A whole-rebuild replacement of a previously active lane / slot node ends
    // that lane: the map record is marked retired (kept for display), the
    // shared `slot` alias is cleared when it pointed at the replaced node.
    const target = source.originalSeq
    let slots = state.slots ?? {}
    let slot = state.slot
    let touched = false
    for (const [id, value] of Object.entries(slots)) {
      if (value?.seq === target) touched = true
    }
    if (touched || (slot !== null && slot?.seq === target)) {
      const next = {}
      for (const [id, value] of Object.entries(slots)) next[id] = value?.seq === target ? { ...value, retired: true } : value
      slots = next
      if (slot !== null && slot?.seq === target) slot = null
    }
    return {
      ...state,
      builds: state.builds + 1,
      appends: state.appends + (replaced ? 0 : 1),
      replaces: state.replaces + (replaced ? 1 : 0),
      slot,
      slots,
      history,
    }
  }
  const rawSections = Array.isArray(source.sections) ? source.sections : []
  const sections = rawSections.map(section => ({
    name: typeof section?.name === 'string' ? section.name : '',
    chars: typeof section?.text === 'string' ? section.text.length : 0,
    text: typeof section?.text === 'string' ? section.text : '',
  }))
  const replaced = event.surfaceOp !== 'append' && event.surfaceOp?.op === 'replace'
  const mode = replaced ? 'replace' : 'append'
  const replacedSeq = replaced ? event.surfaceOp.startSeq : null
  const scope = source.scope === 'whole' || source.scope === 'blank' || source.scope === 'multi' ? source.scope : 'slot'
  const slotId = scope === 'multi' && typeof source.slotId === 'string' ? source.slotId : null
  const slotTitle = scope === 'multi' && typeof source.slotTitle === 'string' ? source.slotTitle : null
  const superseded = replaced
    ? (Array.isArray(event.sourceEventSeqs) ? event.sourceEventSeqs.length : 1)
    : 0
  const digest = typeof source.digest === 'string' ? source.digest : ''
  const slotConfig = slotId === null
    ? null
    : (Array.isArray(state.config?.slots) ? state.config.slots.find(slot => slot.id === slotId) : null)
  const budget = slotConfig !== null && slotConfig !== undefined
    ? slotBudget(slotConfig)
    : scope === 'blank'
      ? 0
      : scope === 'whole'
        ? (state.config?.wholeChars ?? 0)
        : scope === 'slot'
          ? (state.config?.maxChars ?? 0)
          : 0

  const record = {
    seq: event.seq,
    time: event.time,
    digest,
    chars: text.length,
    sections: sections.length,
    mode,
    scope,
    superseded,
    rule: typeof source.rule === 'string' ? source.rule : '',
    replacedSeq,
    slotId,
    slotTitle,
    budget,
  }
  const history = state.history.length >= HISTORY_LIMIT
    ? [...state.history.slice(1), record]
    : [...state.history, record]

  const detailed = {
    seq: event.seq,
    time: event.time,
    digest,
    chars: text.length,
    mode,
    scope,
    superseded,
    replacedSeq,
    sections,
    sources: Array.isArray(source.sources) ? [...source.sources] : [],
    slotId,
    slotTitle,
    budget,
    rule: typeof source.rule === 'string' ? source.rule : '',
  }
  // A non-multi snapshot means no named lane is in effect anymore: `whole` and
  // `blank` shadow every lane, and single-slot retires other lanes before it
  // writes. Keeping a lane map there would show a removed snapshot as active
  // if the same id is added again later.
  const slots = slotId === null
    ? {}
    : { ...(state.slots ?? {}), [slotId]: detailed }
  // `slot` / `multi` lanes stop being active once `whole` / `blank` runs, even
  // when the whole pass only appends (a compaction copy, or a rebuild that
  // kept every node verbatim). `whole` keeps its detailed record in `slot`
  // only when it wrote something here; `blank` keeps its single notice record.
  const slot = scope === 'whole' && !replaced ? null : detailed

  return {
    ...state,
    builds: state.builds + 1,
    appends: state.appends + (replaced ? 0 : 1),
    replaces: state.replaces + (replaced ? 1 : 0),
    slot,
    slots,
    history,
  }
}

/**
 * A tombstone is not a build, but retiring a *live* node changes what is
 * active. Tombstoning an older duplicate leaves every current lane in place
 * and returns the same reference; retiring the node a lane points at removes
 * that lane. When the shared `slot` alias pointed at the retired node it
 * falls back to the newest remaining lane, or null.
 */
function retireTelemetry(state, event) {
  const op = event.surfaceOp
  const retiredSeq = op?.op === 'replace' && Number.isSafeInteger(op.startSeq) && op.startSeq === op.endSeq
    ? op.startSeq
    : null
  if (retiredSeq === null) return state

  // A built message carrying `originalSeq` is a whole-rebuild per-node notice,
  // not a slot tombstone: if its target was an active lane / slot, that lane is
  // no longer what the model sees. Drop every record pointing at the target.
  const target = event.data?.source?.originalSeq
  if (Number.isSafeInteger(target)) {
    let removed = false
    const after = {}
    for (const [id, record] of Object.entries(state.slots ?? {})) {
      if (record?.seq === target) removed = true
      else after[id] = record
    }
    const aliasWas = state.slot !== null && state.slot?.seq === target
    const history = (state.history ?? []).map(row => (row?.seq === target ? { ...row, retired: true } : row))
    if (!removed && !aliasWas) return state
    // The per-node whole notice supersedes what the target showed: a retired
    // lane is never active again. Mark the record as retired instead of
    // deleting it so the panel can still show that the lane was built and then
    // superseded; `slots` remains the per-lane map the client reads.
    const nextSlots = {}
    for (const [id, record] of Object.entries(state.slots ?? {})) {
      nextSlots[id] = record?.seq === target ? { ...record, retired: true } : record
    }
    return { ...state, slot: aliasWas ? null : state.slot, slots: removed ? nextSlots : (state.slots ?? {}), history }
  }

  let removedLane = false
  const nextSlots = {}
  for (const [id, record] of Object.entries(state.slots ?? {})) {
    if (record?.seq === retiredSeq) removedLane = true
    else nextSlots[id] = record
  }
  const sharedWasRetired = state.slot !== null && state.slot?.seq === retiredSeq
  if (!removedLane && !sharedWasRetired) return state

  let slot = state.slot
  if (sharedWasRetired) {
    // The shared alias is only meaningful while a live node exists. Prefer
    // the newest remaining multi lane; an old single/whole node has no lane
    // to fall back to.
    const newest = Object.values(nextSlots)
      .filter(record => record?.scope === 'multi')
      .reduce((latest, record) => latest === null || record.seq > latest.seq ? record : latest, null)
    slot = newest
  }
  return { ...state, slot, slots: removedLane ? nextSlots : (state.slots ?? {}) }
}

/**
 * The projection definition handed to `ctx.sessionProjections.register`.
 * @param {object} config - resolved plugin config.
 */
export function telemetryDefinition(config) {
  return {
    key: TELEMETRY_KEY,
    stateVersion: TELEMETRY_VERSION,
    stateSchema: stateGuard,
    init: () => initialTelemetry(config),
    apply: reduceTelemetry,
    wire: {
      view: state => state,
      viewSchema: passthrough,
      // Session list rows do not need the telemetry; keep summaries small.
      summary: false,
    },
  }
}

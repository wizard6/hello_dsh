/**
 * Runtime control surface for the telemetry panel.
 *
 * The Client panel can switch the write scope and tune the builder without
 * anybody editing `cordis.patch.yml` by hand. This module is the Host half:
 * one authenticated HTTP route on `webServer` (the default `auth` rule is
 * required, so the browser's own signed-in Cookie admits it and nothing
 * anonymous reaches it).
 *
 *   GET  <base>/state                          current settings + limits
 *   POST <base>/config   {"patch": {...}}      validate, persist, reconcile
 *   GET  <base>/message?sessionId=<id>&seq=<n> full text of one live message
 *
 * Persisting goes through `ctx.configEditor` (the profile patch layer) — never
 * by rewriting a profile file here. Every editable field is ordinary (not
 * volatile) configuration, so a write makes the Loader restart the plugin; the
 * new settings therefore apply from the NEXT human input, which is what the
 * panel tells the user.
 *
 * Nothing in here builds a context; it only reads and writes settings.
 */

import { DEFAULTS, SLOT_LIMIT, SLOT_TITLE_MAX, publicConfig, resolveConfig } from './config.js'
import { displayText } from './surface.js'

export { publicConfig }

/** Route prefix registered on the Host web server. */
export const CONTROL_PATH = '/__context-builder'
/** Wire/envelope version of the control payloads. */
export const CONTROL_VERSION = 1

/** Fields the panel may change. Anything else in a patch is refused. */
export const EDITABLE_FIELDS = Object.freeze([
  'enabled', 'scope', 'rule', 'slots', 'maxChars', 'maxEntries', 'snippetChars',
  'wholeChars', 'wholeSnippetChars', 'wholeToolResults',
])

/** Inclusive integer limits for every numeric field the panel edits. */
export const FIELD_LIMITS = Object.freeze({
  maxChars: Object.freeze({ min: 100, max: 200000 }),
  maxEntries: Object.freeze({ min: 1, max: 50 }),
  snippetChars: Object.freeze({ min: 20, max: 20000 }),
  wholeChars: Object.freeze({ min: 100, max: 500000 }),
  wholeSnippetChars: Object.freeze({ min: 20, max: 20000 }),
  wholeToolResults: Object.freeze({ min: 0, max: 50 }),
})

/** Largest request body the control route reads (a patch is tiny). */
export const MAX_BODY_BYTES = 64 * 1024

const SCOPES = new Set(['slot', 'multi', 'whole', 'blank'])

/**
 * The rule a scope uses when no rule is named explicitly.
 * @param {string} scope
 * @returns {string}
 */
export function defaultRule(scope) {
  return scope === 'blank' ? 'blank' : scope === 'whole' ? 'all' : 'keyword'
}

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function messageOf(error) {
  return error instanceof Error ? error.message : String(error)
}

function fail(code, message, field) {
  return field === undefined ? { ok: false, code, message } : { ok: false, code, message, field }
}

/**
 * Validate one patch over a row's raw (unresolved) config.
 *
 * Returns the complete next raw config — the same shape the Loader row holds,
 * so a write replaces the whole override, not a fragment.
 * @param {{ raw: object, patch: object, rules?: readonly string[], sources?: readonly string[] }} input
 * @returns {{ ok: true, next: object } | { ok: false, code: string, message: string, field?: string }}
 */
export function applyConfigPatch({ raw, patch, rules = [], sources = [] }) {
  if (!isPlainObject(patch)) return fail('bad-value', 'patch must be an object')
  for (const key of Object.keys(patch)) {
    if (!EDITABLE_FIELDS.includes(key)) return fail('unknown-field', `"${key}" cannot be changed from the panel`, key)
  }

  const next = { ...(isPlainObject(raw) ? raw : {}) }

  if ('enabled' in patch) {
    if (typeof patch.enabled !== 'boolean') return fail('bad-value', 'enabled must be a boolean', 'enabled')
    next.enabled = patch.enabled
  }

  if ('scope' in patch) {
    if (!SCOPES.has(patch.scope)) return fail('bad-value', 'scope must be "slot", "multi", "whole" or "blank"', 'scope')
    next.scope = patch.scope
  }

  if ('rule' in patch) {
    if (typeof patch.rule !== 'string' || patch.rule.length === 0) return fail('bad-value', 'rule must be a non-empty string', 'rule')
    // `blank` is the inert rule name a blank rebuild reports; it is always
    // acceptable as an explicit value and never pinned into the row.
    if (patch.rule !== 'blank' && !rules.includes(patch.rule)) {
      return fail('unknown-rule', `no rule named "${patch.rule}" is registered`, 'rule')
    }
    next.rule = patch.rule
  }

  // Keep scope and rule coherent. Switching scope without naming a rule drops
  // any pinned rule, so the scope's own default applies (blank consults none,
  // whole reads the transcript, slot scores keywords).
  const scope = next.scope ?? DEFAULTS.scope
  if ('scope' in patch && !('rule' in patch)) delete next.rule
  if (scope === 'blank' || next.rule === 'blank') delete next.rule

  for (const field of Object.keys(FIELD_LIMITS)) {
    if (!(field in patch)) continue
    const value = patch[field]
    const { min, max } = FIELD_LIMITS[field]
    if (!Number.isSafeInteger(value) || value < min || value > max) {
      return fail('bad-value', `${field} must be an integer from ${min} to ${max}`, field)
    }
    next[field] = value
  }

  if ('slots' in patch) {
    if (!Array.isArray(patch.slots)) return fail('bad-value', 'slots must be an array of lane configs', 'slots')
    if (patch.slots.length > SLOT_LIMIT) {
      return fail('bad-value', `slots must contain at most ${SLOT_LIMIT} lanes`, 'slots')
    }
    for (const [index, slot] of patch.slots.entries()) {
      if (!isPlainObject(slot)) return fail('bad-value', `slots[${index}] must be an object`, 'slots')
      const field = `slots[${index}]`
      if (typeof slot.id !== 'string') return fail('bad-value', `${field}.id must be a string`, 'slots')
      if (slot.rule !== undefined) {
        if (typeof slot.rule !== 'string' || slot.rule.length === 0 || slot.rule === 'blank') {
          return fail('bad-value', `${field}.rule must name a selector rule other than "blank"`, 'slots')
        }
        if (!rules.includes(slot.rule)) return fail('unknown-rule', `no rule named "${slot.rule}" is registered`, 'slots')
      }
      if (slot.sources !== undefined) {
        if (!Array.isArray(slot.sources) || slot.sources.some(id => typeof id !== 'string')) {
          return fail('bad-value', `${field}.sources must be an array of ids`, 'slots')
        }
        const unknown = slot.sources.find(id => !sources.includes(id))
        if (unknown !== undefined) return fail('unknown-source', `no source named "${unknown}" is registered`, 'slots')
      }
      if (slot.title !== undefined && (typeof slot.title !== 'string' || slot.title.trim().length > SLOT_TITLE_MAX)) {
        return fail('bad-value', `${field}.title must be at most ${SLOT_TITLE_MAX} characters`, 'slots')
      }
    }
    next.slots = structuredClone(patch.slots)
  }

  if ('sources' in patch) {
    if (!Array.isArray(patch.sources) || patch.sources.some(id => typeof id !== 'string')) {
      return fail('bad-value', 'sources must be an array of ids', 'sources')
    }
    const unknown = patch.sources.find(id => !sources.includes(id))
    if (unknown !== undefined) return fail('unknown-source', `no source named "${unknown}" is registered`, 'sources')
    next.sources = [...patch.sources]
  }

  // The whole-config validator is the final authority (it owns every lower
  // bound and the kind of every field).
  try {
    resolveConfig(next)
  } catch (error) {
    return fail('bad-value', messageOf(error))
  }
  return { ok: true, next }
}

function sendJson(res, status, value) {
  const text = JSON.stringify(value)
  res.statusCode = status
  res.setHeader('content-type', 'application/json; charset=utf-8')
  res.setHeader('cache-control', 'no-store')
  res.end(text)
}

/** Read a bounded UTF-8 body. */
function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0
    let done = false
    const chunks = []
    req.on('data', (chunk) => {
      if (done) return
      size += chunk.length
      if (size > MAX_BODY_BYTES) {
        done = true
        reject(Object.assign(new Error('request body too large'), { code: 'bad-value' }))
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => { if (!done) { done = true; resolve(Buffer.concat(chunks).toString('utf8')) } })
    req.on('error', (error) => { if (!done) { done = true; reject(error) } })
  })
}

/**
 * Build the HTTP handler for the control route.
 * @param {{ ctx: object, warn?: (message: string) => void, registry?: { ruleNames: Function, sourceIds: Function } }} input
 * @returns {(req: object, res: object) => Promise<void>}
 */
export function createControlHandler({ ctx, warn = () => {}, registry }) {
  const ruleNames = () => {
    try { return typeof registry?.ruleNames === 'function' ? registry.ruleNames() : [] } catch { return [] }
  }
  const sourceIds = () => {
    try { return typeof registry?.sourceIds === 'function' ? registry.sourceIds() : [] } catch { return [] }
  }
  const agentsOf = () => {
    try {
      const agents = typeof ctx?.get === 'function' ? ctx.get('agents') : undefined
      return agents !== undefined && agents !== null ? agents : ctx?.agents
    } catch { return undefined }
  }
  const fullMessage = async (sessionId, seq) => {
    if (typeof sessionId !== 'string' || sessionId.length === 0 || sessionId.length > 256) {
      return { status: 400, value: fail('bad-request', 'sessionId is required') }
    }
    if (!Number.isSafeInteger(seq) || seq < 0) {
      return { status: 400, value: fail('bad-request', 'seq must be a non-negative integer') }
    }
    let session
    try {
      const agents = agentsOf()
      const agent = agents !== undefined && typeof agents.get === 'function' ? agents.get(sessionId) : undefined
      session = agent?.session
    } catch { session = undefined }
    if (session === undefined || session === null) {
      return { status: 404, value: fail('not-found', 'session is not live') }
    }
    let event
    try {
      if (typeof session.eventAt === 'function') event = session.eventAt(seq)
      if (event === undefined && typeof session.readEvents === 'function') {
        const page = await session.readEvents(seq, seq + 1)
        if (Array.isArray(page)) event = page.find(item => item?.seq === seq)
      }
    } catch { event = undefined }
    if (event === undefined || event === null) {
      return { status: 404, value: fail('not-found', 'message event was not found') }
    }
    let content
    if (event.type === 'user/message') content = event.data?.content
    else if (event.type === 'assistant/message' || event.type === 'tool/result'
      || event.type === 'system/message' || event.type === 'developer/message') content = event.data?.message?.content
    else return { status: 404, value: fail('not-found', 'event is not a message') }
    const text = displayText(content)
    return { status: 200, value: { ok: true, version: CONTROL_VERSION, seq, chars: text.length, text } }
  }
  const entryOf = () => {
    try { return ctx?.fiber?.entry } catch { return undefined }
  }
  const editorOf = () => {
    try {
      const editor = typeof ctx?.get === 'function' ? ctx.get('configEditor') : undefined
      return editor !== undefined && editor !== null && typeof editor.edit === 'function' ? editor : undefined
    } catch { return undefined }
  }
  /** Look the row up again after a write: the edit may have replaced the Entry object. */
  const currentEntryOf = (editor, id) => {
    try {
      if (editor !== undefined && typeof editor.entries === 'function' && typeof id === 'string') {
        const rows = editor.entries()
        if (Array.isArray(rows)) {
          const found = rows.find(row => row?.options?.id === id)
          if (found !== undefined) return found
        }
      }
    } catch { /* fall back to the fiber's entry */ }
    return entryOf()
  }
  const rawOf = (entry) => {
    const config = entry?.options?.config
    return isPlainObject(config) ? structuredClone(config) : {}
  }
  const resolvedOf = (raw) => {
    try { return publicConfig(resolveConfig(raw)) } catch { return publicConfig(resolveConfig({})) }
  }

  function statePayload() {
    const entry = entryOf()
    const raw = rawOf(entry)
    const editor = editorOf()
    return {
      ok: true,
      version: CONTROL_VERSION,
      entryId: typeof entry?.options?.id === 'string' ? entry.options.id : null,
      config: resolvedOf(raw),
      raw,
      defaults: publicConfig(resolveConfig({})),
      limits: FIELD_LIMITS,
      fields: EDITABLE_FIELDS,
      rules: ruleNames(),
      sources: sourceIds(),
      slotLimit: { min: 1, max: SLOT_LIMIT, titleMax: SLOT_TITLE_MAX },
      writable: editor !== undefined && entry !== undefined,
    }
  }

  async function savePatch(body) {
    const patch = body?.patch
    if (!isPlainObject(patch)) return fail('bad-value', 'patch must be an object')
    const entry = entryOf()
    const editor = editorOf()
    if (entry === undefined || editor === undefined) {
      return fail('not-writable', 'this profile has no config editor for the context-builder row')
    }
    // Validate against the row's current raw config up front, so a rejected
    // patch never touches the profile file or restarts the plugin.
    const checked = applyConfigPatch({ raw: rawOf(entry), patch, rules: ruleNames(), sources: sourceIds() })
    if (!checked.ok) return checked
    try {
      // `change` receives the live row config; re-validate there so the write
      // is computed from what the editor actually holds at commit time.
      await editor.edit(entry, (current) => {
        const live = applyConfigPatch({ raw: current, patch, rules: ruleNames(), sources: sourceIds() })
        if (!live.ok) throw Object.assign(new Error(live.message), { code: live.code, field: live.field })
        return live.next
      })
    } catch (error) {
      return fail(typeof error?.code === 'string' ? error.code : 'write-failed', messageOf(error))
    }
    // The edit reconciled the Loader (and restarted this plugin); report what
    // the row carries now rather than trusting the candidate.
    const rowId = typeof entry?.options?.id === 'string' ? entry.options.id : undefined
    const effective = rawOf(currentEntryOf(editor, rowId))
    const raw = Object.keys(effective).length > 0 ? effective : checked.next
    return { ok: true, config: resolvedOf(raw), raw }
  }

  return async function handleControl(req, res) {
    try {
      const url = new URL(typeof req.url === 'string' ? req.url : '/', 'http://context-builder.local')
      const sub = url.pathname.startsWith(CONTROL_PATH) ? url.pathname.slice(CONTROL_PATH.length).replace(/\/+$/u, '') : ''
      if (sub === '/state' && (req.method === 'GET' || req.method === 'HEAD')) {
        sendJson(res, 200, statePayload())
        return
      }
      if (sub === '/config' && req.method === 'POST') {
        let body
        try {
          body = JSON.parse((await readBody(req)) || '{}')
        } catch (error) {
          sendJson(res, 400, fail('bad-value', `body must be JSON: ${messageOf(error)}`))
          return
        }
        sendJson(res, 200, await savePatch(body))
        return
      }
      if (sub === '/message' && req.method === 'GET') {
        const sessionId = url.searchParams.get('sessionId') ?? ''
        const seqText = url.searchParams.get('seq') ?? ''
        if (!/^\d+$/u.test(seqText)) {
          sendJson(res, 400, fail('bad-request', 'seq must be a non-negative integer'))
          return
        }
        const result = await fullMessage(sessionId, Number(seqText))
        sendJson(res, result.status, result.value)
        return
      }
      sendJson(res, 404, { ok: false, code: 'not-found', message: 'unknown context-builder control endpoint' })
    } catch (error) {
      try { warn(`context-builder: control request failed: ${messageOf(error)}`) } catch { /* logging must not throw */ }
      try { sendJson(res, 500, fail('write-failed', messageOf(error))) } catch { /* socket already gone */ }
    }
  }
}

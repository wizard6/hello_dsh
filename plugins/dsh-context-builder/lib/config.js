/**
 * Configuration defaults and validation for dsh-context-builder.
 *
 * Every field is optional; an unknown key is rejected so a typo never silently
 * disables a setting. Validation runs at plugin activation.
 */

/** Hard ceiling on configured lanes in `scope: "multi"`. */
export const SLOT_LIMIT = 8
/** Longest human-readable slot title accepted by config validation. */
export const SLOT_TITLE_MAX = 80

/**
 * Starter lanes for `scope: "multi"`. They are ordinary partial slot configs:
 * omitted fields inherit the top-level build settings.
 */
export const DEFAULT_SLOTS = Object.freeze([
  Object.freeze({ id: 'focus', title: '重点回顾', rule: 'keyword' }),
  Object.freeze({ id: 'recent', title: '最近对话', rule: 'transcript', wholeChars: 6000 }),
])

export const DEFAULTS = Object.freeze({
  /** Master switch. Setting false disables all building and writing. */
  enabled: true,
  /**
   * What a build rewrites.
   *  - `slot`:  one replaceable context-builder node next to the live transcript.
   *  - `multi`: several independent replaceable nodes (named lanes), each with
   *             its own sources, rule and budgets. Updating one lane leaves
   *             every other lane and the live transcript untouched.
   *  - `whole`: every editable conversation message on the current surface
   *             participates in the rebuild. Each message is rewritten in
   *             place with the SAME role and stays a separate message; a
   *             strategy that keeps its text unchanged (the default `all` rule)
   *             writes nothing at all.
   *  - `blank`: same write as `whole`, but NOTHING from the earlier conversation
   *             is passed: the snapshot is a fixed notice and no source is read.
   */
  scope: 'slot',
  /** Ordered source ids that participate in a build. Unknown ids warn and are skipped. */
  sources: ['session'],
  /** Rule name used to select and order contributions. */
  rule: 'keyword',
  /** Total character budget of the selected snippets. */
  maxChars: 1200,
  /** Maximum number of snippets in one built context. */
  maxEntries: 4,
  /** Maximum characters kept from one snippet before the rule trims it further. */
  snippetChars: 160,
  /** Minimum keyword-hit score a snippet needs to be selected. */
  minScore: 1,
  /** When no snippet matches any keyword, include up to this many of the most recent messages. 0 disables the fallback. */
  fallbackRecent: 0,
  /** Wall-clock budget for a whole build, sources included. */
  timeoutMs: 3000,
  /** Skip subagent sessions and delegated children. */
  skipSubagents: true,
  /** Restrict building to these agent presets; empty means every preset. */
  presets: [],
  /** scope `whole` with a budgeted rule: total character budget of rebuilt message text. */
  wholeChars: 20000,
  /** scope `whole`: maximum characters kept from one message. */
  wholeSnippetChars: 800,
  /** scope `whole`: how many of the newest tool results are kept (0 = none). */
  wholeToolResults: 4,
  /**
   * scope `multi`: named, independently replaceable lanes. Each entry needs a
   * unique `id`; `title`, `sources`, `rule` and the numeric build fields may be
   * overridden per lane, otherwise they inherit the top-level values above.
   */
  slots: DEFAULT_SLOTS,
})

function fail(message) {
  throw new Error(`context-builder: ${message}`)
}

function integer(value, key, min) {
  if (!Number.isSafeInteger(value) || value < min) fail(`${key} must be a safe integer >= ${min} (got ${JSON.stringify(value)})`)
  return value
}

const SLOT_KEYS = new Set([
  'id', 'title', 'sources', 'rule', 'maxChars', 'maxEntries', 'snippetChars',
  'minScore', 'fallbackRecent', 'wholeChars', 'wholeSnippetChars', 'wholeToolResults',
])

function normalizedSources(value, field) {
  if (!Array.isArray(value) || value.some(id => typeof id !== 'string' || id.length === 0)) {
    fail(`${field} must be an array of non-empty strings`)
  }
  if (new Set(value).size !== value.length) fail(`${field} must not contain duplicates`)
  return Object.freeze([...value])
}

/** Normalize one lane against the top-level resolved settings. */
function resolveSlot(raw, index, config, seen) {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) fail(`slots[${index}] must be a mapping`)
  const unknown = Object.keys(raw).filter(key => !SLOT_KEYS.has(key))
  if (unknown.length > 0) fail(`slots[${index}] has unknown key(s): ${unknown.join(', ')}`)

  const id = raw.id
  if (typeof id !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_-]{0,31}$/.test(id)) {
    fail(`slots[${index}].id must match [A-Za-z0-9][A-Za-z0-9_-]{0,31}`)
  }
  if (seen.has(id)) fail(`slots[${index}].id "${id}" is duplicated`)
  seen.add(id)

  const title = raw.title === undefined ? id : raw.title
  if (typeof title !== 'string' || title.trim().length === 0 || title.trim().length > SLOT_TITLE_MAX || /[\r\n]/.test(title)) {
    fail(`slots[${index}].title must be a single non-empty line of at most ${SLOT_TITLE_MAX} characters`)
  }
  // `blank` is a whole-surface policy, not a lane selector. A partial lane
  // declared underneath a blank top-level config still gets a usable selector.
  const inheritedRule = config.rule === 'blank' ? 'keyword' : config.rule
  const rule = raw.rule === undefined ? inheritedRule : raw.rule
  if (typeof rule !== 'string' || rule.length === 0 || rule === 'blank') {
    fail(`slots[${index}].rule must be a non-empty selector rule other than "blank"`)
  }

  const field = name => `slots[${index}].${name}`
  const sources = normalizedSources(raw.sources === undefined ? config.sources : raw.sources, field('sources'))
  const maxChars = integer(raw.maxChars === undefined ? config.maxChars : raw.maxChars, field('maxChars'), 100)
  const maxEntries = integer(raw.maxEntries === undefined ? config.maxEntries : raw.maxEntries, field('maxEntries'), 1)
  const snippetChars = integer(raw.snippetChars === undefined ? config.snippetChars : raw.snippetChars, field('snippetChars'), 20)
  const fallbackRecent = integer(raw.fallbackRecent === undefined ? config.fallbackRecent : raw.fallbackRecent, field('fallbackRecent'), 0)
  const wholeChars = integer(raw.wholeChars === undefined ? config.wholeChars : raw.wholeChars, field('wholeChars'), 100)
  const wholeSnippetChars = integer(raw.wholeSnippetChars === undefined ? config.wholeSnippetChars : raw.wholeSnippetChars, field('wholeSnippetChars'), 20)
  const wholeToolResults = integer(raw.wholeToolResults === undefined ? config.wholeToolResults : raw.wholeToolResults, field('wholeToolResults'), 0)
  const minScore = raw.minScore === undefined ? config.minScore : raw.minScore
  if (typeof minScore !== 'number' || !Number.isFinite(minScore) || minScore < 0) {
    fail(`${field('minScore')} must be a non-negative number`)
  }

  return Object.freeze({
    id,
    title: title.trim(),
    sources,
    rule,
    maxChars,
    maxEntries,
    snippetChars,
    minScore,
    fallbackRecent,
    wholeChars,
    wholeSnippetChars,
    wholeToolResults,
  })
}

/**
 * Character budget a lane is measured against. `transcript` is a whole-log
 * selector and uses the whole-transcript limits; other rules use the keyword /
 * snippet limits. This mirrors the fields `buildContext` passes to each rule.
 * @param {{ rule: string, maxChars: number, wholeChars: number }} slot
 * @returns {number}
 */
export function slotBudget(slot) {
  return slot.rule === 'transcript' ? slot.wholeChars : slot.maxChars
}

/**
 * Merge user config over defaults and validate every field.
 * @param {Record<string, unknown> | undefined} input - raw row config from the loader.
 * @returns {typeof DEFAULTS} resolved config.
 */
export function resolveConfig(input) {
  if (input === undefined || input === null) input = {}
  if (typeof input !== 'object' || Array.isArray(input)) fail('config must be a mapping')
  const unknown = Object.keys(input).filter(key => !Object.hasOwn(DEFAULTS, key))
  if (unknown.length > 0) fail(`unknown config key(s): ${unknown.join(', ')}`)
  const config = { ...DEFAULTS, ...input }
  // The rule default follows the scope. A whole rebuild with no explicit
  // strategy is a true no-op on unchanged messages: "all" keeps every message.
  // Pick "transcript" (or another registered rule) explicitly to budget it.
  if (input.rule === undefined && config.scope === 'whole') config.rule = 'all'
  // `blank` reads nothing, so it has no rule at all.
  if (input.rule === undefined && config.scope === 'blank') config.rule = 'blank'

  if (typeof config.enabled !== 'boolean') fail('enabled must be a boolean')
  if (config.scope !== 'slot' && config.scope !== 'multi' && config.scope !== 'whole' && config.scope !== 'blank') {
    fail('scope must be "slot", "multi", "whole" or "blank"')
  }
  if (typeof config.skipSubagents !== 'boolean') fail('skipSubagents must be a boolean')
  if (!Array.isArray(config.sources) || config.sources.some(id => typeof id !== 'string' || id.length === 0)) {
    fail('sources must be an array of non-empty strings')
  }
  if (!Array.isArray(config.presets) || config.presets.some(id => typeof id !== 'string' || id.length === 0)) {
    fail('presets must be an array of non-empty strings')
  }
  if (typeof config.rule !== 'string' || config.rule.length === 0) fail('rule must be a non-empty string')
  integer(config.maxChars, 'maxChars', 100)
  integer(config.maxEntries, 'maxEntries', 1)
  integer(config.snippetChars, 'snippetChars', 20)
  integer(config.timeoutMs, 'timeoutMs', 100)
  integer(config.fallbackRecent, 'fallbackRecent', 0)
  integer(config.wholeChars, 'wholeChars', 100)
  integer(config.wholeSnippetChars, 'wholeSnippetChars', 20)
  integer(config.wholeToolResults, 'wholeToolResults', 0)
  if (typeof config.minScore !== 'number' || !Number.isFinite(config.minScore) || config.minScore < 0) {
    fail('minScore must be a non-negative number')
  }

  const rawSlots = input.slots === undefined ? DEFAULTS.slots : input.slots
  if (!Array.isArray(rawSlots)) fail('slots must be an array')
  if (rawSlots.length > SLOT_LIMIT) fail(`slots must contain at most ${SLOT_LIMIT} lanes`)
  if (config.scope === 'multi' && rawSlots.length === 0) fail('scope "multi" requires at least one slot')
  const seen = new Set()
  const slots = Object.freeze(rawSlots.map((raw, index) => resolveSlot(raw, index, config, seen)))

  // Freeze the arrays so a build cannot mutate the resolved configuration.
  return Object.freeze({
    ...config,
    sources: Object.freeze([...config.sources]),
    presets: Object.freeze([...config.presets]),
    slots,
  })
}

/**
 * Client-facing projection of a resolved config. Shared by the telemetry
 * projection and the control route so both always carry the same lane view.
 * @param {object} config - resolved config.
 * @returns {object}
 */
export function publicConfig(config) {
  const multi = config.scope === 'multi'
  const slots = Array.isArray(config.slots)
    ? config.slots.map(slot => ({ ...slot, sources: [...slot.sources] }))
    : []
  return {
    enabled: config.enabled,
    scope: config.scope,
    rule: config.rule,
    sources: [...config.sources],
    maxChars: config.maxChars,
    budget: config.scope === 'slot'
      ? config.maxChars
      : config.scope === 'whole'
        ? config.wholeChars
        : multi
          ? slots.reduce((total, slot) => total + slotBudget(slot), 0)
          : 0,
    maxEntries: config.maxEntries,
    snippetChars: config.snippetChars,
    wholeChars: config.wholeChars,
    wholeSnippetChars: config.wholeSnippetChars,
    wholeToolResults: config.wholeToolResults,
    slots,
  }
}

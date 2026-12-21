/**
 * Orchestration: gather from sources, select with a rule, render the snapshot.
 *
 * One build is pure with respect to the Session: sources only read, the rule
 * only selects, render only formats. Writing belongs to lib/writer.js.
 */

import { extractTokens } from './keywords.js'
import { renderBlank, renderSelected } from './render.js'
import { digest } from './fingerprint.js'

function isContribution(value) {
  return value !== null && typeof value === 'object'
    && typeof value.label === 'string' && value.label.length > 0
    && typeof value.text === 'string' && value.text.length > 0
}

/**
 * @param {object} request
 * @param {{ getSource: Function, getRule: Function }} request.registry
 * @param {object} request.config - resolved config.
 * @param {{ text: string }} request.input - the human input text for this step.
 * @param {object} request.session - live Session.
 * @param {readonly object[]} request.messages - messages claimed for this step.
 * @param {number} request.turn
 * @param {number} request.step
 * @param {AbortSignal} request.signal
 * @param {(message: string) => void} [request.warn]
 * @param {{ id: string, title: string }} [request.slot] - named lane for `scope: multi`.
 * @returns {Promise<null | { sections: {name: string, text: string}[], text: string, digest: string }>}
 */
export async function buildContext({ registry, config, input, session, messages, turn, step, signal, warn = () => {}, slot }) {
  // `scope: 'blank'` passes NO earlier conversation material: sources and the
  // rule are not consulted at all, the snapshot is a fixed notice.
  if (config.scope === 'blank') return renderBlank({ rule: config.rule, sources: config.sources })

  const tokens = extractTokens(input.text)
  const timeout = AbortSignal.timeout(config.timeoutMs)
  const bounded = AbortSignal.any([signal, timeout])

  const contributions = []
  for (const sourceId of config.sources) {
    const source = registry.getSource(sourceId)
    if (source === undefined) {
      warn(`context-builder: unknown source "${sourceId}" skipped`)
      continue
    }
    try {
      const produced = await source.gather({ input, tokens, session, messages, turn, step, config, signal: bounded })
      if (Array.isArray(produced)) {
        for (const item of produced) if (isContribution(item)) contributions.push(item)
      }
    } catch (error) {
      if (signal.aborted) return null
      warn(`context-builder: source "${sourceId}" failed: ${error instanceof Error ? error.message : String(error)}`)
    }
  }
  if (bounded.aborted) return null

  let selected
  try {
    const rule = registry.getRule(config.rule)
    if (rule === undefined) {
      warn(`context-builder: unknown rule "${config.rule}" — nothing selected`)
      return null
    }
    selected = await rule.select({ contributions, tokens, config, input })
  } catch (error) {
    warn(`context-builder: rule "${config.rule}" failed: ${error instanceof Error ? error.message : String(error)}`)
    return null
  }
  if (!Array.isArray(selected) || selected.length === 0) return null

  if (config.scope === 'whole') {
    // `whole` is not one rendered snapshot. Return the rule's per-message
    // decisions to the caller, which rewrites the selected surface nodes in
    // place (or leaves them untouched when the strategy keeps their exact text).
    // Only seq-addressed pieces can be applied to an original message; notes
    // without a seq are useful to a snapshot view but not to an in-place plan.
    const pieces = selected
      .filter(item => item !== null && typeof item === 'object'
        && typeof item.label === 'string' && typeof item.text === 'string')
      .map(item => ({
        label: item.label,
        text: item.text,
        ...(Number.isSafeInteger(item.seq) ? { seq: item.seq } : {}),
        ...(typeof item.kind === 'string' ? { kind: item.kind } : {}),
      }))
    if (pieces.length === 0) return null
    return {
      pieces,
      digest: digest({ rule: config.rule, sources: [...config.sources], scope: 'whole', pieces }),
    }
  }

  return renderSelected(selected, {
    rule: config.rule,
    sources: config.sources,
    scope: config.scope,
    ...(slot === undefined ? {} : { slotId: slot.id, slotTitle: slot.title }),
  })
}

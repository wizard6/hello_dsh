/**
 * Multi-slot orchestration (`scope: 'multi'`).
 *
 * Every configured lane owns at most one live context-builder node. Lanes are
 * independent: rebuilding lane A never replaces lane B, and a failed / empty
 * build for one lane neither blocks nor erases the others. Nodes that no
 * longer belong to a configured lane (a removed lane or a snapshot left by an
 * earlier write mode) are retired to tombstones before new builds are written.
 *
 * Building itself is still delegated to `buildContext`; this module only owns
 * lane grouping and write sequencing.
 */

import { buildContext } from './builder.js'
import {
  findOwnNodes, RETIRED_MULTI_TEXT, RETIRED_ORPHAN_TEXT, retireStale, SOURCE_KIND, writeBuilt,
} from './writer.js'

function laneOf(node, activeIds) {
  const source = node.event.data?.source
  if (source?.scope !== 'multi' || typeof source.slotId !== 'string') return null
  return activeIds.has(source.slotId) ? source.slotId : null
}

function retire(session, node, factory, text, meta, warn) {
  try {
    retireStale({ session, stale: node, factory, text, meta })
  } catch (error) {
    warn(`context-builder: cannot retire stale slot ${node.seq}: ${error instanceof Error ? error.message : String(error)}`)
  }
}

/**
 * Rebuild every configured lane once for this human input.
 * @param {object} request
 * @param {object} request.registry
 * @param {object} request.config - resolved config with scope `multi`.
 * @param {object} request.session
 * @param {object} request.decision
 * @param {{ text: string }} request.input
 * @param {number} request.turn
 * @param {number} request.step
 * @param {AbortSignal} request.signal
 * @param {(message: string) => void} request.warn
 * @param {(input: { text: string, source: object }) => object} request.createMessage
 * @returns {Promise<object>} the next decision (appended lanes added in config order).
 */
export async function buildMultiSlots({
  registry, config, session, decision, input, turn, step, signal, warn, createMessage,
}) {
  let own
  try {
    own = await findOwnNodes(session)
  } catch (error) {
    warn(`context-builder: cannot read the session surface: ${error instanceof Error ? error.message : String(error)}`)
    return decision
  }

  const activeIds = new Set(config.slots.map(slot => slot.id))
  const grouped = new Map()
  const factory = { createMessage: (text, source) => createMessage({ text, source }) }

  // Own nodes arrive newest first. Group live lanes; retire duplicates and
  // every node that is not owned by a currently configured lane.
  for (const node of own) {
    const id = laneOf(node, activeIds)
    if (id === null) {
      const source = node.event.data?.source
      const meta = source?.scope === 'multi'
        ? { scope: 'multi', slotId: source.slotId, slotTitle: source.slotTitle }
        : {}
      retire(session, node, factory, RETIRED_ORPHAN_TEXT, meta, warn)
      continue
    }
    if (!grouped.has(id)) grouped.set(id, [])
    grouped.get(id).push(node)
  }

  let nextDecision = decision
  for (const slot of config.slots) {
    if (signal.aborted) break
    const nodes = grouped.get(slot.id) ?? []
    const previous = nodes.length > 0 ? nodes[0] : null
    const meta = { scope: 'multi', slotId: slot.id, slotTitle: slot.title }
    for (const stale of nodes.slice(1)) retire(session, stale, factory, RETIRED_MULTI_TEXT, meta, warn)

    // Reuse the normal builder, but make the lane's effective settings local:
    // top-level values remain the defaults for omitted slot fields.
    const laneConfig = Object.freeze({
      ...config,
      ...slot,
      sources: slot.sources,
      scope: 'multi',
    })
    let built
    try {
      built = await buildContext({
        registry,
        config: laneConfig,
        input,
        session,
        // Sources see the messages claimed for this step, not snapshots made
        // for earlier lanes in this loop. Lanes must not feed on each other:
        // otherwise a third-party source could make lane B depend on whether
        // lane A happened to be written first.
        messages: decision.messages,
        turn,
        step,
        signal,
        warn: (message) => warn(`[slot ${slot.id}] ${message}`),
        slot: { id: slot.id, title: slot.title },
      })
    } catch (error) {
      warn(`context-builder: slot "${slot.id}" build failed: ${error instanceof Error ? error.message : String(error)}`)
      continue
    }
    if (built === null) continue
    if (previous !== null && previous.event.data?.source?.digest === built.digest) continue

    const source = {
      kind: SOURCE_KIND,
      form: 'snapshot',
      scope: 'multi',
      slotId: slot.id,
      slotTitle: slot.title,
      digest: built.digest,
      rule: laneConfig.rule,
      sources: [...laneConfig.sources],
      sections: built.sections,
    }
    let message
    try {
      message = createMessage({ text: built.text, source })
    } catch (error) {
      warn(`context-builder: slot "${slot.id}" message creation failed: ${error instanceof Error ? error.message : String(error)}`)
      continue
    }
    try {
      nextDecision = writeBuilt({ session, decision: nextDecision, message, previous }).decision
    } catch (error) {
      warn(`context-builder: slot "${slot.id}" replace failed, appending instead: ${error instanceof Error ? error.message : String(error)}`)
      try {
        nextDecision = writeBuilt({ session, decision: nextDecision, message, previous: null }).decision
      } catch (fallbackError) {
        warn(`context-builder: slot "${slot.id}" append failed: ${fallbackError instanceof Error ? fallbackError.message : String(fallbackError)}`)
      }
    }
  }
  return nextDecision
}

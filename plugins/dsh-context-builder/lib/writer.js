/**
 * Slot writers. Single-slot finds the one context node this plugin owns on the
 * current surface; multi-slot uses the same primitive per named lane. When no
 * previous node exists they ask the loop to append through the step's decision.
 *
 * `writeWhole` writes a whole-surface rebuild node by node: one single-node
 * replacement per rebuilt original message (never merged into one snapshot).
 * A replacement descriptor carries its own event `type` and `data`, so a user
 * message stays a user message and a tool result stays a tool/result.
 *
 * The slot is never "the last few messages": it can sit anywhere on the
 * surface (in a long session it drifts far behind the tail — a compaction or
 * a prune moves the surface around it). The lookup therefore scans the WHOLE
 * surface, newest first, and never a bounded recent window.
 */

export const SOURCE_KIND = 'context-builder'

/**
 * Text of a retired tombstone: an older duplicate left behind by an
 * out-of-window slot is collapsed into this one-line pointer instead of a
 * stale snapshot the model could mistake for current.
 */
export const RETIRED_TEXT = '(context-builder: an older context snapshot stood here; it has been superseded by the single current snapshot.)'

/** Tombstone for an older duplicate in one named multi-slot lane. */
export const RETIRED_MULTI_TEXT = '(context-builder: an older snapshot in this slot was superseded by the current snapshot for the same slot.)'

/** Tombstone for a lane that was removed or belongs to an earlier write mode. */
export const RETIRED_ORPHAN_TEXT = '(context-builder: this context snapshot is no longer part of a configured slot and has been retired.)'

function isOwnEvent(event) {
  return event !== null && event !== undefined && event.type === 'user/message'
    && event.data?.source?.kind === SOURCE_KIND
    // A retired tombstone is no longer a slot and must never be picked again.
    && event.data?.source?.retired !== true
}

/**
 * Read one surface event. Prefers the synchronous accessor the Session keeps
 * for already-materialized events and falls back to a one-event durable read.
 * @param {object} session - live Session.
 * @param {number} seq
 * @returns {Promise<object | undefined>}
 */
async function eventOf(session, seq) {
  if (typeof session.eventAt === 'function') {
    const event = session.eventAt(seq)
    if (event !== undefined) return event
  }
  if (typeof session.readEvents === 'function') {
    const page = await session.readEvents(seq, seq + 1)
    return Array.isArray(page) ? page.find(event => event?.seq === seq) : undefined
  }
  return undefined
}

/**
 * Locate every surface node owned by this builder, newest first.
 * @param {object} session - live Session.
 * @returns {Promise<{ seq: number, event: object }[]>}
 */
export async function findOwnNodes(session) {
  const nodes = session.surface?.nodes ?? []
  const found = []
  for (let index = nodes.length - 1; index >= 0; index--) {
    const seq = nodes[index]
    const event = await eventOf(session, seq)
    if (isOwnEvent(event)) found.push({ seq, event })
  }
  return found
}

/**
 * Locate the newest surface node owned by this builder (the current slot).
 * @param {object} session - live Session.
 * @returns {Promise<{ seq: number, event: object } | null>}
 */
export async function findOwnNode(session) {
  const nodes = session.surface?.nodes ?? []
  for (let index = nodes.length - 1; index >= 0; index--) {
    const seq = nodes[index]
    const event = await eventOf(session, seq)
    if (isOwnEvent(event)) return { seq, event }
  }
  return null
}

/**
 * Collapse a stale duplicate: replace it in place with a one-line pointer.
 * Used only when more than one slot exists (a pre-fix leftover), so the model
 * never reads two conflicting snapshots.
 * @param {object} session - live Session.
 * @param {{ seq: number }} stale - an older own node.
 * @param {{ createMessage: (text: string, source: object) => object }} factory
 * @param {{ text?: string, meta?: object }} [options]
 * @returns {number} the seq of the replacement node.
 */
export function retireStale({ session, stale, factory, text = RETIRED_TEXT, meta = {} }) {
  const message = factory.createMessage(text, {
    kind: SOURCE_KIND, form: 'snapshot', retired: true,
    ...meta,
    sections: [{ name: 'retired', text }],
  })
  const event = session.append('user/message', message, {
    surfaceOp: { op: 'replace', startSeq: stale.seq, endSeq: stale.seq },
    sourceEventSeqs: [stale.seq],
  })
  return event.seq
}

/**
 * Write the built message.
 *
 * `replace` keeps exactly one context node through the whole session. The first
 * build has no previous node to replace, so it rides the normal append path
 * through `decision.messages` and the loop records it as an ordinary user message.
 * @param {{ session: object, decision: object, message: object, previous: { seq: number } | null }} input
 * @returns {{ mode: 'replaced' | 'appended' | 'unchanged', decision: object }}
 */
export function writeBuilt({ session, decision, message, previous }) {
  if (previous === null || previous === undefined) {
    return { mode: 'appended', decision: { ...decision, messages: [...decision.messages, message] } }
  }
  session.append('user/message', message, {
    surfaceOp: { op: 'replace', startSeq: previous.seq, endSeq: previous.seq },
    sourceEventSeqs: [previous.seq],
  })
  return { mode: 'replaced', decision }
}

/**
 * Write the result of a whole-surface rebuild (`scope: 'whole'`).
 *
 * A rebuild never merges the old nodes into one message. Each entry of
 * `replacements` replaces exactly one surface node (`replaces === seq`) with
 * its own event. Entries are applied one by one so every other node keeps its
 * own role, message and position. The system prompt is never touched.
 *
 * A descriptor is either `{ type, data, replaces, sourceEventSeqs? }` (raw
 * replacement event) or the historical `{ message, replaces }` shape. The
 * whole-range branch with `startSeq`/`endSeq` is kept for `scope: blank`.
 *
 * @param {{ session: object, decision: object, replacements: object[] }} input
 * @returns {{ mode: 'replaced', decision: object, replaced: number }}
 */
export function writeWhole({ session, decision, replacements }) {
  const surface = new Set(session.surface?.nodes ?? [])
  let nextDecision = decision
  let replaced = 0

  for (const item of replacements) {
    // Whole-range replacement (`message` + `startSeq`/`endSeq`): used by
    // `scope: blank`, which collapses everything after the system prompt into
    // one fixed notice.
    if (item.startSeq !== undefined && item.endSeq !== undefined) {
      if (!surface.has(item.startSeq) || !surface.has(item.endSeq)) {
        throw new Error(`context-builder: range ${item.startSeq}..${item.endSeq} is no longer on the surface`)
      }
      const nodes = session.surface.nodes
      const startIdx = nodes.indexOf(item.startSeq)
      const endIdx = nodes.indexOf(item.endSeq)
      if (startIdx < 0 || endIdx < startIdx) throw new Error(`context-builder: invalid replacement range ${item.startSeq}..${item.endSeq}`)
      session.append(item.message.type ?? 'user/message', item.message.eventData ?? item.message, {
        surfaceOp: { op: 'replace', startSeq: item.startSeq, endSeq: item.endSeq },
        sourceEventSeqs: nodes.slice(startIdx, endIdx + 1),
      })
      replaced += nodes.slice(startIdx, endIdx + 1).length
      continue
    }
    const { message, replaces } = item
    if (replaces === null || replaces === undefined) {
      // A piece with no original node on the surface (e.g. the compaction
      // summary copy) is a normal new message appended after the claimed ones.
      nextDecision = { ...nextDecision, messages: [...nextDecision.messages, message] }
      continue
    }
    if (!surface.has(replaces)) {
      // The node left the surface since it was read (e.g. a compaction ran in
      // between). Do not resurrect it: stop here and keep what is already there.
      throw new Error(`context-builder: target ${replaces} is no longer on the surface`)
    }
    const type = item.type ?? message?.type ?? 'user/message'
    // The host forbids sourceEventSeqs on assistant/message replacements; the
    // in-place whole writer carries rewritten assistants in a user/message
    // envelope with role:'assistant', for which references are required.
    const references = item.sourceEventSeqs
      ?? (type === 'assistant/message' ? undefined : [replaces])
    session.append(type, item.data ?? message?.eventData ?? message, {
      surfaceOp: { op: 'replace', startSeq: replaces, endSeq: replaces },
      ...(references === undefined ? {} : { sourceEventSeqs: references }),
    })
    replaced += 1
  }
  return { mode: 'replaced', decision: nextDecision, replaced }
}

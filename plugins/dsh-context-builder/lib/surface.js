/**
 * In-place whole-surface rebuild (`scope: 'whole'`).
 *
 * "Whole" names the reach of the rebuild, not its effect. Every editable
 * conversation message on the current surface participates; the rule decides
 * for each message whether its text is kept verbatim, clipped, or omitted.
 *
 * A changed message is replaced alone, at its own position. The replacement
 * keeps the message's ROLE and all of its non-text blocks (tool calls,
 * reasoning, images ...). Messages whose returned text is identical to their
 * standing text are not written at all, so "keep all" is the identity and the
 * original system prompt / tool definitions are never touched.
 *
 * DSH allows `user/message` and `tool/result` to replace a surface node, but
 * forbids `assistant/message` replacements (they embed a source stream). A
 * rewritten assistant message is therefore carried by a `user/message`
 * envelope whose message has `role: 'assistant'`. `deriveMessages()` sees an
 * ordinary assistant message, with the same identity and content blocks.
 */

import { createHash } from 'node:crypto'
import { exactText, readSurfaceWindow } from './surface-read.js'
import { SOURCE_KIND } from './writer.js'

/** Same-role text used when a strategy keeps a message's position but not its text. */
export const OMITTED_TEXT = '[context-builder: this message’s content was omitted by the rebuild strategy; its role and position are kept.]'

/** Longest per-message preview stored for the whole-mode "all messages" view. */
export const WHOLE_MESSAGE_PREVIEW_CHARS = 160

const ROLE_BY_KIND = { user: 'user/message', assistant: 'assistant/message', tool: 'tool/result' }

function stableId(seed) {
  const hex = createHash('sha256').update(seed).digest('hex')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`
}

function marker(meta, originalSeq, originalRole) {
  return {
    version: 1,
    scope: 'whole',
    rebuilt: true,
    digest: meta.digest,
    rule: meta.rule,
    sources: [...meta.sources],
    originalSeq,
    originalRole,
  }
}

/** Return the message content with all text blocks replaced by one block. */
function replaceTextBlocks(content, text) {
  const out = []
  let placed = false
  for (const block of Array.isArray(content) ? content : []) {
    if (block !== null && typeof block === 'object' && block.type === 'text') {
      if (!placed) {
        out.push({ ...block, text })
        placed = true
      }
      // Later text blocks are merged into the first one; every non-text block
      // keeps its original order and payload.
    } else {
      out.push(block)
    }
  }
  if (!placed && text.length > 0) out.push({ type: 'text', text })
  return out
}

/**
 * Build the one-node replacement for a changed message.
 * @returns {{ type: string, data: object, replaces: number, sourceEventSeqs: number[] }}
 */
function replacementFor(target, text, meta) {
  if (target.role === 'assistant') {
    const message = structuredClone(target.message)
    message.content = replaceTextBlocks(target.message.content, text)
    // Structural blocks stay with the assistant even when its text was omitted.
    if (message.content.length === 0) message.content = [{ type: 'text', text }]
    message.source = {
      ...(message.source !== null && typeof message.source === 'object' ? message.source : { kind: 'model' }),
      contextBuilder: marker(meta, target.seq, 'assistant'),
    }
    // DSH rejects assistant/message as a replacement event. A user/message
    // whose payload is a role:'assistant' Message derives as that assistant.
    return { type: 'user/message', data: message, replaces: target.seq, sourceEventSeqs: [target.seq] }
  }

  if (target.role === 'tool') {
    if (target.standingType !== 'tool/result') {
      // Compatibility with the earlier per-node prototype: it wrapped a tool
      // result in a user/message carrying role:'user'. The host only lets a
      // tool/result replace another tool/result, so restore the original tool
      // Message through the generic user/message envelope instead. This still
      // derives as a standalone role:'tool' message with its original id,
      // toolCallId and source.
      const message = structuredClone(target.message)
      message.content = replaceTextBlocks(target.message.content, text)
      if (message.content.length === 0) message.content = [{ type: 'text', text }]
      message.source = {
        ...(message.source !== null && typeof message.source === 'object' ? message.source : { kind: 'tool' }),
        contextBuilder: marker(meta, target.seq, 'tool'),
      }
      return { type: 'user/message', data: message, replaces: target.seq, sourceEventSeqs: [target.seq] }
    }
    const data = structuredClone(target.event.data)
    data.message.content = replaceTextBlocks(target.message.content, text)
    if (data.message.content.length === 0) data.message.content = [{ type: 'text', text }]
    // tool/result replacements may change ONLY message.content; the host
    // compares every other field (id, toolCallId, source, turn, step ...).
    return { type: 'tool/result', data, replaces: target.seq, sourceEventSeqs: [target.seq] }
  }

  const data = structuredClone(target.message)
  data.content = replaceTextBlocks(target.message.content, text)
  if (data.content.length === 0) data.content = [{ type: 'text', text }]
  data.source = {
    ...(data.source !== null && typeof data.source === 'object' ? data.source : { kind: 'user' }),
    contextBuilder: marker(meta, target.seq, 'user'),
  }
  return { type: 'user/message', data, replaces: target.seq, sourceEventSeqs: [target.seq] }
}

/** A live slot/lane snapshot is not conversation: omit it with a retired marker. */
function retiredSnapshot(seq, meta) {
  const id = stableId(JSON.stringify(['retired', seq, meta.digest]))
  return {
    type: 'user/message',
    data: {
      id,
      role: 'user',
      // No model-visible text: the lane snapshot must disappear from context.
      // `retired: true` is what telemetry uses to end that lane.
      content: [],
      source: { kind: SOURCE_KIND, form: 'snapshot', scope: 'whole', retired: true, sections: [] },
    },
    replaces: seq,
    sourceEventSeqs: [seq],
  }
}

/**
 * Interpret one current surface event as a rebuild target.
 * @returns {null | { kind: 'stale' | 'leave' | 'skip' } | { seq: number, event: object, role: 'user' | 'assistant' | 'tool', message: object, text: string }}
 */
export async function wholeTarget(session, seq, event, events) {
  if (event.type === 'system/message' || event.type === 'developer/message') return { kind: 'skip' }

  if (event.type === 'user/message') {
    const source = event.data?.source
    if (source?.kind === SOURCE_KIND) {
      if (source.retired === true) return { kind: 'leave' }
      // Compatibility with the earlier per-node prototype, which wrote
      // assistant/tool content as context-builder user messages. Its original
      // event is still in the durable log: rebuild from that original, so the
      // first run of this version restores role and full text in place.
      if (source.wholeNode === true && Number.isSafeInteger(source.originalSeq)
        && Object.hasOwn(ROLE_BY_KIND, source.originalRole)) {
        const original = await readEvent(session, seq, events, source.originalSeq)
        const originalMessage = original?.type === 'assistant/message' ? original.data?.message
          : original?.type === 'tool/result' ? original?.data?.message : original?.data
        if (original !== undefined && original.type === ROLE_BY_KIND[source.originalRole]
          && originalMessage?.role === source.originalRole
          && !(original.type === 'user/message' && original.data?.source?.kind === SOURCE_KIND)
          && !(original.type === 'tool/result' && Number.isSafeInteger(original.surfaceOp?.startSeq))) {
          const text = exactText(originalMessage.content)
          if (text.length > 0) {
            const role = source.originalRole
            const message = role === 'user' ? originalMessage : original.data.message
            return { seq, event: original, role, message, text, restore: true, standingType: event.type }
          }
        }
      }
      // A whole-mode snapshot from an older version (merged transcript): do
      // not destroy the text the model currently depends on.
      if (source.scope === 'whole') return { kind: 'leave' }
      return { kind: 'stale' }
    }
    if ((event.data?.role === 'assistant' || event.data?.role === 'tool')
      && source?.contextBuilder?.scope === 'whole') {
      const text = exactText(event.data.content)
      if (text.length === 0) return { kind: 'skip' }
      return { seq, event, role: event.data.role, message: event.data, text, standingType: event.type }
    }
    const text = exactText(event.data?.content)
    if (text.length === 0 || event.data?.role === 'assistant') return { kind: 'skip' }
    return { seq, event, role: 'user', message: event.data, text, standingType: event.type }
  }

  if (event.type === 'assistant/message') {
    const message = event.data?.message
    const text = exactText(message?.content)
    if (text.length === 0 || message?.role !== 'assistant') return { kind: 'skip' }
    return { seq, event, role: 'assistant', message, text, standingType: event.type }
  }

  if (event.type === 'tool/result') {
    const message = event.data?.message
    const text = exactText(message?.content)
    if (text.length === 0 || message?.role !== 'tool') return { kind: 'skip' }
    return { seq, event, role: 'tool', message, text, standingType: event.type }
  }

  return { kind: 'skip' }
}

async function readEvent(session, surfaceSeq, events, seq) {
  const known = events.get(seq)
  if (known !== undefined) return known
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

function messageSummary(seq, role, kind, status, text, turn) {
  return {
    seq,
    role,
    kind,
    status,
    ...(Number.isSafeInteger(turn) && turn > 0 ? { turn } : {}),
    chars: text.length,
    preview: text.slice(0, WHOLE_MESSAGE_PREVIEW_CHARS),
  }
}

/** Text for display only; system-prompt notices may wrap their text object. */
export function displayText(content) {
  if (!Array.isArray(content)) return ''
  const parts = []
  for (const block of content) {
    if (block === null || typeof block !== 'object' || block.type !== 'text') continue
    if (typeof block.text === 'string' && block.text.length > 0) {
      parts.push(block.text)
    } else if (block.text !== null && typeof block.text === 'object' && Array.isArray(block.text.content)) {
      const nested = displayText(block.text.content)
      if (nested.length > 0) parts.push(nested)
    }
  }
  return parts.join('\n')
}

/**
 * Messages `wholeTarget` has no text to rewrite (system/developer messages,
 * tool-call-only assistants, ...) are still model-visible context. Describe
 * them for the "all messages" view without making them editable targets.
 */
function passiveMessageSummary(event, turn) {
  if (event.type === 'system/message') {
    return messageSummary(event.seq, 'system', 'system', 'fixed', displayText(event.data?.message?.content), turn)
  }
  if (event.type === 'developer/message') {
    return messageSummary(event.seq, 'developer', 'developer', 'fixed', displayText(event.data?.message?.content), turn)
  }
  if (event.type === 'assistant/message') {
    return messageSummary(event.seq, 'assistant', 'assistant', 'kept', displayText(event.data?.message?.content), turn)
  }
  if (event.type === 'tool/result') {
    return messageSummary(event.seq, 'tool', 'tool', 'kept', displayText(event.data?.message?.content), turn)
  }
  if (event.type === 'user/message') {
    const source = event.data?.source
    if (source?.kind === SOURCE_KIND) return null
    const role = event.data?.role === 'assistant' ? 'assistant' : event.data?.role === 'tool' ? 'tool' : 'user'
    const kind = role === 'user' ? (source?.kind === 'user' ? 'user' : 'note') : role
    return messageSummary(event.seq, role, kind, 'kept', displayText(event.data?.content), turn)
  }
  return null
}

/**
 * Plan the writes for one whole rebuild.
 * @param {{ session: object, built: { digest: string, pieces: { seq?: number, text: string }[] }, config: object, turn?: number, inspectOnly?: boolean }} input
 */
export async function planWhole({ session, built, config, turn: currentTurn, inspectOnly = false }) {
  const { nodes: readSeqs, events } = await readSurfaceWindow(session, { maxNodes: Infinity })
  const bySeq = new Map()
  for (const piece of Array.isArray(built.pieces) ? built.pieces : []) {
    if (!Number.isSafeInteger(piece?.seq) || typeof piece.text !== 'string') continue
    const list = bySeq.get(piece.seq) ?? []
    list.push(piece.text)
    bySeq.set(piece.seq, list)
  }

  // A replacement keeps its original message in the log under `originalSeq`.
  // If the earliest standing node was replaced without a system prompt in
  // front of it, that original can sit below the suffix we just read. Pull
  // the full log only in that (rare) case so the original turn is available.
  const minSeq = readSeqs.length > 0 ? Math.min(...readSeqs) : 0
  // Also cover a surface with no turn/start inside its read suffix (for
  // example a minimal session without a system prompt, or synthetic tests).
  let needsEarlierEvents = readSeqs.length > 0
    && ![...events.values()].some(event => event.type === 'turn/start' && event.seq <= minSeq)
  for (const seq of readSeqs) {
    const event = events.get(seq)
    if (event === undefined) continue
    const markers = [
      event.data?.source?.contextBuilder,
      event.data?.source,
      event.data?.message?.source?.contextBuilder,
    ]
    if (markers.some(marker => Number.isSafeInteger(marker?.originalSeq) && marker.originalSeq < minSeq)) {
      needsEarlierEvents = true
      break
    }
  }
  if (needsEarlierEvents) {
    const raw = await session.readEvents(0)
    for (const event of raw ?? []) {
      if (event !== null && typeof event === 'object' && Number.isSafeInteger(event.seq)) events.set(event.seq, event)
    }
  }

  // Group labels in the Client are real DSH turns. `turn/start` records live
  // in the same durable suffix as the surface, so derive a seq→turn lookup
  // from them. A message written before turn metadata existed falls back to
  // the containing turn (or the current pre-step turn in the minimal tests).
  const turnStarts = []
  for (const event of events.values()) {
    if (event.type === 'turn/start' && Number.isSafeInteger(event.data?.turn)) turnStarts.push(event)
  }
  turnStarts.sort((a, b) => a.seq - b.seq)
  const fallbackTurn = Number.isSafeInteger(currentTurn) && currentTurn > 0 ? currentTurn : null
  const turnAtSeq = (seq) => {
    let low = 0
    let high = turnStarts.length
    while (low < high) {
      const mid = (low + high) >> 1
      if (turnStarts[mid].seq <= seq) low = mid + 1
      else high = mid
    }
    return low > 0 ? turnStarts[low - 1].data.turn : fallbackTurn
  }
  const turnOfEvent = (event, depth = 0) => {
    if (event === null || typeof event !== 'object' || depth > 16) return null
    const ownTurn = event.data?.turn
    if (Number.isSafeInteger(ownTurn) && ownTurn > 0) return ownTurn
    // Rewritten messages (a rewrite can happen many turns later) point back to
    // the original event. Their own seq belongs to the rewriting turn, not to
    // the turn the message was first said in.
    const markers = [
      event.data?.source?.contextBuilder,
      event.data?.source,
      event.data?.message?.source?.contextBuilder,
    ]
    for (const marker of markers) {
      const originalSeq = marker?.originalSeq
      if (!Number.isSafeInteger(originalSeq) || originalSeq === event.seq) continue
      const original = events.get(originalSeq)
      if (original !== undefined) {
        const inherited = turnOfEvent(original, depth + 1)
        if (inherited !== null) return inherited
      }
      const fromOriginalSeq = turnAtSeq(originalSeq)
      if (fromOriginalSeq !== null) return fromOriginalSeq
    }
    return turnAtSeq(event.seq)
  }

  const meta = { scope: 'whole', digest: built.digest, rule: config.rule, sources: [...config.sources] }
  const replacements = []
  const counts = { kept: 0, rewritten: 0, omitted: 0, retired: 0 }
  const messages = []

  for (const seq of readSeqs) {
    const event = events.get(seq)
    if (event === undefined) continue
    const target = await wholeTarget(session, seq, event, events)
    if (target === null) continue
    if (target.kind === 'skip') {
      const passive = passiveMessageSummary(event, turnOfEvent(event))
      if (passive !== null) messages.push(passive)
      continue
    }
    if (target.kind === 'leave') {
      // A retired tombstone has no model-visible text; a preserved legacy
      // merged snapshot does, so list the latter as fixed context.
      if (event.data?.source?.retired === true) continue
      const role = event.data?.role === 'assistant' ? 'assistant' : event.data?.role === 'tool' ? 'tool' : 'user'
      messages.push(messageSummary(seq, role, 'builder', 'fixed', exactText(event.data?.content), turnOfEvent(event)))
      continue
    }
    if (target.kind === 'stale') {
      if (inspectOnly) continue
      replacements.push(retiredSnapshot(seq, meta))
      counts.retired += 1
      continue
    }

    const pieces = bySeq.get(seq)
    let text
    let status
    if (pieces === undefined || pieces.length === 0) {
      if (inspectOnly) {
        // No selection was produced for this input. The standing surface is
        // still the context the model sees, so report it as kept without
        // rewriting (the first turn of a brand-new session has no editable
        // history yet but still needs a check record for system + input).
        counts.kept += 1
        const kind = target.role === 'user'
          ? (target.message?.source?.kind === 'user' ? 'user' : 'note')
          : target.role
        const preserved = target.restore === true ? displayText(event.data?.content) : target.text
        messages.push(messageSummary(seq, target.role, kind, 'kept', preserved, turnOfEvent(event)))
        continue
      }
      text = OMITTED_TEXT
      status = 'omitted'
      counts.omitted += 1
    } else {
      text = pieces.join('\n')
      if (text === target.text && target.restore !== true) {
        // Exact identity: the standing message (event, id, blocks) is untouched.
        counts.kept += 1
        const kind = target.role === 'user'
          ? (target.message?.source?.kind === 'user' ? 'user' : 'note')
          : target.role
        messages.push(messageSummary(seq, target.role, kind, 'kept', target.text, turnOfEvent(event)))
        continue
      }
      status = 'rewritten'
      counts.rewritten += 1
    }
    const kind = target.role === 'user'
      ? (target.message?.source?.kind === 'user' ? 'user' : 'note')
      : target.role
    messages.push(messageSummary(seq, target.role, kind, status, text, turnOfEvent(event)))
    replacements.push(replacementFor(target, text, meta))
  }

  return { replacements, ...counts, messages }
}

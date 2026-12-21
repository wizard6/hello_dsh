/**
 * Built-in "session" source.
 *
 * Reads conversation material and turns it into addressable contributions.
 * Pure read: it never appends, mutates, or calls a model.
 *
 * Contribution shape:
 *  - `seq`: the event this contribution was read from
 *  - `parts`: ordered text pieces of that event; `parts.join('') === text`
 *    for every kind that keeps the whole original (user, assistant, tool).
 *    A rule clips `text`; the whole-surface writer uses `parts` to know which
 *    original messages kept all of their text and which need an in-place trim.
 *
 * Two reading shapes, picked by the build:
 *  - surface: the current surface window (what the model can see right now).
 *  - durable log: in seq order, used by `scope: whole` and by the `transcript`
 *    rule (including a transcript lane inside `scope: multi`). The newest
 *    compaction checkpoint is emitted as a `checkpoint` contribution; a whole
 *    rebuild copies it into a regular assistant message at the checkpoint's
 *    position.
 */

import { blockText as textOf, readSurfaceWindow } from '../surface-read.js'
import { wholeTarget } from '../surface.js'

const MAX_CALL_ARGS = 400
const MAX_TEXT = 4000
const MAX_CHECKPOINT = 12000
const MAX_NOTE = 2000

/**
 * @param {object} context - builder context from lib/builder.js.
 * @returns {Promise<object[]>} contributions in chronological order.
 */
export async function gather({ session, config }) {
  if (config !== null && typeof config === 'object' && config.scope === 'whole') {
    // The whole rebuild participates every editable message on the CURRENT
    // surface, in model-visible order. The durable log is still the backing
    // store, but shadowed events are not part of the context any more.
    const { nodes, events } = await readSurfaceWindow(session, { maxNodes: Infinity })
    return collectWholeSurface(session, nodes.map(seq => events.get(seq)), events)
  }
  if (config !== null && typeof config === 'object' && config.rule === 'transcript') {
    return collect(await readLog(session), { toolCalls: false, checkpoints: true })
  }
  const { nodes, events } = await readSurfaceWindow(session)
  if (nodes.length === 0) return []
  return collect(nodes.map(seq => events.get(seq)), { toolCalls: true, checkpoints: false })
}

/**
 * Addressable contributions for `scope: whole`: one per editable surface
 * message that carries text. Tool calls, reasoning, images and other non-text
 * blocks are deliberately NOT separate contributions; the writer keeps those
 * structural blocks attached to the message whose text it rewrites.
 * @param {readonly (object | undefined)[]} events - current surface events in order.
 * @returns {object[]}
 */
async function collectWholeSurface(session, events, eventMap) {
  const out = []
  const callNames = new Map()
  let userOrdinal = 0
  let assistantOrdinal = 0
  let age = 0
  for (const event of events) {
    if (event === undefined || event === null) continue
    const target = await wholeTarget(session, event.seq, event, eventMap)
    if (target === null || target.role === undefined) continue
    if (target.role === 'assistant') {
      for (const block of target.message.content) {
        if (block?.type === 'tool-call' && typeof block.id === 'string') {
          callNames.set(block.id, typeof block.name === 'string' ? block.name : 'tool')
        }
      }
      assistantOrdinal += 1
      out.push({ source: 'session', kind: 'assistant', label: `助手 #${assistantOrdinal}`, text: target.text, seq: target.seq, age: age++ })
      continue
    }

    if (target.role === 'tool') {
      const name = callNames.get(target.message?.toolCallId) ?? 'tool'
      out.push({ source: 'session', kind: 'tool-result', label: `工具结果 ${name}`, text: target.text, seq: target.seq, age: age++ })
      continue
    }

    const source = target.message?.source
    if (source?.kind === 'user') {
      userOrdinal += 1
      out.push({ source: 'session', kind: 'user', label: `用户 #${userOrdinal}`, text: target.text, seq: target.seq, age: age++ })
    } else {
      out.push({ source: 'session', kind: 'note', label: `系统注入 ${typeof source?.kind === 'string' ? source.kind : ''}`.trim(), text: target.text, seq: target.seq, age: age++ })
    }
  }
  return out
}

/** Read the whole durable log in seq order. */
async function readLog(session) {
  let raw
  if (typeof session.readEvents === 'function') raw = await session.readEvents(0)
  else if (typeof session.snapshotEvents === 'function') raw = session.snapshotEvents(0)
  if (!Array.isArray(raw)) return []
  return raw
    .filter(event => event !== null && typeof event === 'object' && Number.isSafeInteger(event.seq))
    .slice()
    .sort((a, b) => a.seq - b.seq)
}

/**
 * Text blocks of a message content array, each kept as its own piece, with
 * `parts.join('') === text`. Empty pieces are dropped.
 * @param {unknown} content
 * @returns {{ text: string, parts: string[] }}
 */
export function textOfContent(content) {
  if (!Array.isArray(content)) return { text: '', parts: [] }
  const parts = []
  for (const block of content) {
    if (block !== null && typeof block === 'object' && block.type === 'text' && typeof block.text === 'string' && block.text.length > 0) {
      parts.push(block.text)
    }
  }
  return { text: parts.join(''), parts }
}

/** Cap of one text piece; the uncapped original is only needed for equality. */
function capParts(parts, cap) {
  let text = ''
  const out = []
  for (const piece of parts) {
    const room = cap - text.length
    if (room <= 0) break
    const part = piece.length > room ? piece.slice(0, room) : piece
    out.push(part)
    text += part
  }
  return { text, parts: out }
}

/**
 * @param {readonly (object | undefined)[]} events - events in chronological order.
 * @param {{ toolCalls: boolean, checkpoints: boolean }} options
 * @returns {object[]} contributions in the same order.
 */
function collect(events, { toolCalls, checkpoints }) {
  const contributionList = []
  const callNames = new Map()
  let userOrdinal = 0
  let assistantOrdinal = 0
  let age = 0

  for (const event of events) {
    if (event === undefined || event === null) continue

    if (event.type === 'user/message') {
      const source = event.data?.source
      if (source?.kind === 'context-builder') continue // our own slot is never a source
      if (source?.kind === 'compact-checkpoint') {
        if (!checkpoints) continue
        const checkpoint = textOf(event.data.content, ['text']).slice(0, MAX_CHECKPOINT)
        if (checkpoint.length > 0) {
          // The checkpoint condenses every surface node in the range it shadowed.
          const covered = event.surfaceOp !== null && typeof event.surfaceOp === 'object' && event.surfaceOp.op === 'replace'
            ? event.surfaceOp.endSeq
            : undefined
          contributionList.push({
            source: 'session', kind: 'checkpoint', label: '更早对话的摘要', text: checkpoint, seq: event.seq, age: age++,
            ...(Number.isSafeInteger(covered) ? { coveredTo: covered } : {}),
          })
        }
        continue
      }
      if (source?.kind !== 'user') {
        // System-side injections (time, runtime, skill catalog ...) are not
        // conversation. In whole mode the rebuild shadows them, so keep the
        // newest of each kind in the transcript as notes; the slot mode skips
        // them because they are still on the surface.
        if (!checkpoints) continue
        const note = textOf(event.data.content, ['text']).slice(0, MAX_NOTE)
        if (note.length > 0) {
          contributionList.push({
            source: 'session', kind: 'note', label: `系统注入 ${typeof source?.kind === 'string' ? source.kind : ''}`.trim(),
            text: note, seq: event.seq, age: age++,
          })
        }
        continue
      }
      const raw = textOfContent(event.data.content)
      const capped = capParts(raw.parts, MAX_TEXT)
      if (capped.text.length === 0) continue
      userOrdinal += 1
      contributionList.push({
        source: 'session', kind: 'user', label: `用户 #${userOrdinal}`, text: capped.text, parts: capped.parts,
        fullParts: raw.parts, seq: event.seq, age: age++,
      })
      continue
    }

    if (event.type === 'assistant/message') {
      const message = event.data?.message
      const blocks = Array.isArray(message?.content) ? message.content : []
      const raw = textOfContent(blocks)
      const capped = capParts(raw.parts, MAX_TEXT)
      if (capped.text.length > 0) {
        assistantOrdinal += 1
        contributionList.push({
          source: 'session', kind: 'assistant', label: `助手 #${assistantOrdinal}`, text: capped.text, parts: capped.parts,
          fullParts: raw.parts, seq: event.seq, age: age++,
        })
      }
      if (!toolCalls) continue
      for (const block of blocks) {
        if (block === null || typeof block !== 'object' || block.type !== 'tool-call') continue
        const name = typeof block.name === 'string' ? block.name : 'tool'
        if (typeof block.id === 'string') callNames.set(block.id, name)
        const args = typeof block.arguments === 'string' ? block.arguments : ''
        if (args.length === 0) continue
        contributionList.push({
          source: 'session', kind: 'tool-call', label: `工具调用 ${name}`, text: args.slice(0, MAX_CALL_ARGS), seq: event.seq, age: age++,
        })
      }
      continue
    }

    if (event.type === 'tool/result') {
      const message = event.data?.message
      const name = callNames.get(message?.toolCallId) ?? 'tool'
      const raw = textOfContent(message?.content)
      const capped = capParts(raw.parts, MAX_TEXT)
      if (capped.text.length === 0) continue
      contributionList.push({
        source: 'session', kind: 'tool-result', label: `工具结果 ${name}`, text: capped.text, parts: capped.parts,
        fullParts: raw.parts, seq: event.seq, age: age++,
      })
    }

    if (event.type === 'developer/message' && checkpoints) {
      const text = textOf(event.data?.message?.content, ['text']).slice(0, MAX_NOTE)
      if (text.length > 0) {
        contributionList.push({
          source: 'session', kind: 'note', label: '开发者消息', text, seq: event.seq, age: age++,
        })
      }
    }
  }
  return contributionList
}

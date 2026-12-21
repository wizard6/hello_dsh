/**
 * Bounded read of the current surface.
 *
 * `session.readEvents()` materializes the durable log from a sequence number;
 * on a long session that is wasteful for a per-step read. Only the newest
 * surface nodes matter to the session source and to the single-slot writer, so
 * this helper reads just the event suffix that covers that window.
 */

/** Default window: the newest N surface nodes are considered by the session source. */
export const DEFAULT_WINDOW_NODES = 600

/**
 * @param {object} session - live Session.
 * @param {{ maxNodes?: number }} [options]
 * @returns {Promise<{ nodes: readonly number[], events: Map<number, object> }>}
 *   `nodes` is the window of surface seqs in model-visible order; `events` maps
 *   the seq of every event in the covering durable suffix to its event.
 */
export async function readSurfaceWindow(session, options = {}) {
  const maxNodes = options.maxNodes ?? DEFAULT_WINDOW_NODES
  const allNodes = session.surface?.nodes ?? []
  if (allNodes.length === 0) return { nodes: [], events: new Map() }
  const nodes = allNodes.length > maxNodes ? allNodes.slice(allNodes.length - maxNodes) : allNodes

  // Surface order is not seq order: a replaced node keeps a newer seq at an
  // older position. Reading from the smallest seq in the window therefore
  // covers every node in it, whatever its position.
  let minSeq = Infinity
  for (const seq of nodes) if (seq < minSeq) minSeq = seq

  const raw = await session.readEvents(minSeq === Infinity ? undefined : minSeq)
  const events = new Map()
  for (const event of raw ?? []) {
    if (event !== null && typeof event === 'object' && Number.isSafeInteger(event.seq)) events.set(event.seq, event)
  }
  return { nodes, events }
}

/**
 * Text of the selected block types in content order, trimmed.
 * @param {unknown} content - message content blocks.
 * @param {readonly string[]} types - block types to include.
 * @returns {string}
 */
export function blockText(content, types) {
  if (!Array.isArray(content)) return ''
  const parts = []
  for (const block of content) {
    if (block !== null && typeof block === 'object' && types.includes(block.type) && typeof block.text === 'string') {
      parts.push(block.text)
    }
  }
  return parts.join('\n').trim()
}

/**
 * Concatenate the non-empty text blocks of one message without trimming or
 * normalising them. `scope: whole` compares its input and output with this
 * exact text, so an untouched message can be recognised byte-for-byte.
 * @param {unknown} content - message content blocks.
 * @returns {string}
 */
export function exactText(content) {
  if (!Array.isArray(content)) return ''
  const parts = []
  for (const block of content) {
    if (block !== null && typeof block === 'object' && block.type === 'text'
      && typeof block.text === 'string' && block.text.length > 0) {
      parts.push(block.text)
    }
  }
  return parts.join('\n')
}

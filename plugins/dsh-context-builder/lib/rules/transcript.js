/**
 * Budgeted transcript rule. Used by `scope: 'whole'` when explicitly selected,
 * and by `transcript` lanes in `scope: 'multi'`.
 *
 * Unlike the keyword rule (which picks a few excerpts), this one keeps the
 * conversation itself: everything a compaction checkpoint did NOT condense is
 * eligible, then as many whole messages as the character budget allows are
 * kept, newest first. Contributions come back oldest first, ready to be
 * applied to the surface node by node.
 *
 * Every returned item keeps the original contribution's `seq` and `kind`, so
 * the whole writer can tell which original message each piece stands for.
 * A message that fits its caps is returned with its EXACT original text.
 *
 * Deterministic and model-free.
 */

/** Clip without collapsing whitespace: a transcript keeps its line structure. */
function clipLines(text, max) {
  const original = String(text ?? '')
  if (original.length <= max) return original
  const raw = original.replace(/\r\n?/g, '\n').trimEnd()
  if (raw.length <= max) return raw
  if (max <= 1) return raw.slice(0, Math.max(0, max))
  return `${raw.slice(0, max - 1).trimEnd()}…`
}

/**
 * Index of the oldest contribution that still has to be considered.
 * A checkpoint carries `coveredTo` (its shadowed range end): messages at or
 * before it are already condensed there and are not repeated.
 * @param {readonly object[]} contributions - chronological.
 * @returns {{ anchor: number, checkpoint: object | null }}
 */
function anchorOf(contributions) {
  for (let index = contributions.length - 1; index >= 0; index--) {
    const item = contributions[index]
    if (item.kind !== 'checkpoint') continue
    const coveredTo = Number.isFinite(item.coveredTo) ? item.coveredTo : null
    if (coveredTo === null) return { anchor: index + 1, checkpoint: item }
    let anchor = 0
    while (anchor < contributions.length && Number.isFinite(contributions[anchor].seq) && contributions[anchor].seq <= coveredTo) anchor += 1
    return { anchor, checkpoint: item }
  }
  return { anchor: 0, checkpoint: null }
}

export const transcriptRule = {
  name: 'transcript',

  /**
   * @param {{ contributions: readonly object[], config: object }} request
   * @returns {{ label: string, text: string, score: number, seq?: number, kind?: string }[]}
   *   the kept pieces, oldest first.
   */
  select({ contributions, config }) {
    if (!Array.isArray(contributions) || contributions.length === 0) return []
    const budget = config.wholeChars
    const { anchor, checkpoint } = anchorOf(contributions)

    const checkpointText = checkpoint === null ? '' : clipLines(checkpoint.text, budget)
    const messageBudget = Math.max(0, budget - checkpointText.length)

    const picked = [] // { label, text, score, seq, kind }
    const pickedIndexes = new Set()
    const noteLabels = new Set()
    let spent = 0
    let toolResults = 0

    for (let index = contributions.length - 1; index >= anchor; index--) {
      const item = contributions[index]
      if (item.kind === 'checkpoint' || item.kind === 'tool-call') continue
      if (item.kind === 'tool-result') {
        toolResults += 1
        if (toolResults > config.wholeToolResults) continue
      }
      // System notes (time, runtime, skill catalog ...) are shadowed by the
      // rebuild too, but only the newest of each kind is worth keeping.
      if (item.kind === 'note') {
        if (noteLabels.has(item.label)) continue
        noteLabels.add(item.label)
      }

      const text = clipLines(item.text, config.wholeSnippetChars)
      if (text.length === 0) continue

      const room = messageBudget - spent
      if (text.length > room) {
        if (room >= 40) {
          picked.push(itemOf(item, clipLines(text, room)))
          pickedIndexes.add(index)
        }
        break
      }
      picked.push(itemOf(item, text))
      pickedIndexes.add(index)
      spent += text.length
    }

    if (picked.length === 0 && checkpointText.length === 0) return []

    // Conversational contributions that are in the eligible window but not in
    // the result (tool calls are never listed on their own).
    let omitted = 0
    for (let index = anchor; index < contributions.length; index++) {
      const item = contributions[index]
      if (item.kind === 'checkpoint' || item.kind === 'tool-call') continue
      if (!pickedIndexes.has(index)) omitted += 1
    }

    picked.reverse()
    const out = []
    if (checkpointText.length > 0) {
      out.push({ label: '更早对话的摘要', text: checkpointText, score: 0, ...(Number.isSafeInteger(checkpoint.seq) ? { seq: checkpoint.seq } : {}), kind: 'checkpoint' })
    }
    for (const item of picked) out.push(item)

    // The "omitted" count changes on almost every input. Keep it OUT of the
    // stable prefix (fixed wrapper → oldest kept messages): otherwise the very
    // first line changes and the provider cannot reuse any of the rebuilt
    // snapshot from the preceding turn. The note goes last, so its wording
    // points back to the summary ABOVE it.
    if (omitted > 0) {
      out.push({
        label: '（更早的消息）',
        text: checkpointText.length > 0
          ? `… 还有 ${omitted} 条消息没有逐条列出（超过字数上限 ${budget}）；更早的部分已浓缩在上面的摘要里。`
          : `… 更早的 ${omitted} 条消息没有放入这份上下文（字数上限 ${budget}）。`,
        score: 0,
        kind: 'note',
      })
    }
    return out
  },
}

/** One selected piece carrying its origin so a node-level writer can match it. */
function itemOf(item, text) {
  return {
    label: item.label,
    text,
    score: 0,
    ...(Number.isSafeInteger(item.seq) ? { seq: item.seq } : {}),
    ...(typeof item.kind === 'string' ? { kind: item.kind } : {}),
  }
}

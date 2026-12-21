/**
 * "Keep everything" rule for `scope: whole`.
 *
 * Every contributing message is returned with its complete, unmodified text,
 * in its original order. The writer compares each returned text with the
 * standing message and therefore emits no replacement at all: a whole rebuild
 * with this strategy is the identity on the model-visible conversation.
 */
export const allRule = {
  name: 'all',

  select({ contributions }) {
    if (!Array.isArray(contributions)) return []
    return contributions.map(item => ({
      label: item.label,
      text: item.text,
      score: 0,
      ...(Number.isSafeInteger(item.seq) ? { seq: item.seq } : {}),
      ...(typeof item.kind === 'string' ? { kind: item.kind } : {}),
    }))
  },
}

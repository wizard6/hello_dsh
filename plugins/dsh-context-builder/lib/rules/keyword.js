/**
 * Default selection rule: rank contributions by distinct keyword hits.
 *
 * Deterministic and model-free. Ties prefer the more recent contribution.
 * Budgets (maxEntries, snippetChars, maxChars) are enforced here.
 */

import { clip } from '../keywords.js'

export const keywordRule = {
  name: 'keyword',

  /**
   * @param {{ contributions: readonly object[], tokens: readonly string[], config: object }} request
   * @returns {{ label: string, text: string, score: number }[]} selected items in display order.
   */
  select({ contributions, tokens, config }) {
    const scored = contributions.map(item => ({ item, score: scoreItem(item.text, tokens) }))
    let chosen = scored.filter(entry => entry.score >= config.minScore)

    if (chosen.length === 0 && config.fallbackRecent > 0) {
      // No keyword matched: fall back to the most recent contributions so a
      // short follow-up ("continue", "it") still gets nearby material.
      chosen = [...contributions]
        .sort((a, b) => b.age - a.age)
        .slice(0, config.fallbackRecent)
        .map(item => ({ item, score: 0 }))
    }
    if (chosen.length === 0) return []

    chosen.sort((a, b) => b.score - a.score
      || (b.item.age ?? 0) - (a.item.age ?? 0)
      || String(a.item.label).localeCompare(String(b.item.label)))

    // The rule's chosen order is the display order. Within equal scores keep recency.
    const selected = []
    let spent = 0
    for (const { item, score } of chosen) {
      if (selected.length >= config.maxEntries) break
      const text = clip(item.text, config.snippetChars)
      if (text.length === 0) continue
      const origin = Number.isSafeInteger(item.seq) ? { seq: item.seq, kind: item.kind } : {}
      if (spent + text.length > config.maxChars) {
        const room = config.maxChars - spent
        if (room < 20) continue
        selected.push({ label: item.label, text: clip(text, room), score, ...origin })
        spent = config.maxChars
        continue
      }
      selected.push({ label: item.label, text, score, ...origin })
      spent += text.length
    }
    return selected
  },
}

function scoreItem(text, tokens) {
  if (tokens.length === 0) return 0
  const haystack = String(text).toLowerCase()
  let hits = 0
  for (const token of tokens) {
    if (token.length > 0 && haystack.includes(token)) hits += 1
  }
  return hits
}

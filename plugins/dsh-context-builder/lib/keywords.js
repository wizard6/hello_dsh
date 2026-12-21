/**
 * Deterministic keyword extraction for the default rule.
 *
 * ASCII words, CJK bigrams, backticked spans and @-references are candidates;
 * common English and Chinese stopwords are dropped. Pure: no I/O, no state.
 */

const STOPWORDS = new Set([
  // English function words
  'the', 'and', 'for', 'are', 'but', 'not', 'you', 'your', 'with', 'this', 'that', 'from', 'have', 'has', 'had',
  'was', 'were', 'will', 'would', 'can', 'could', 'should', 'what', 'when', 'where', 'which', 'who', 'how', 'why',
  'about', 'into', 'than', 'then', 'there', 'their', 'they', 'them', 'its', 'it', 'is', 'are', 'am', 'be', 'been',
  'being', 'do', 'does', 'did', 'done', 'of', 'to', 'in', 'on', 'at', 'by', 'as', 'or', 'if', 'so', 'we', 'our',
  'me', 'my', 'i', 'a', 'an', 'all', 'any', 'some', 'more', 'most', 'also', 'just', 'only', 'very', 'too', 'up',
  'out', 'off', 'over', 'under', 'now', 'here', 'please', 'let', 'lets', 'get', 'got', 'use', 'using', 'used',
  // Chinese function words and common fillers
  '我们', '你们', '他们', '她们', '它们', '自己', '这个', '那个', '这些', '那些', '什么', '怎么', '怎样', '如何',
  '为什', '么样', '可以', '能否', '是否', '就是', '不是', '没有', '一个', '一下', '一些', '这样', '那样', '如果',
  '因为', '所以', '但是', '不过', '然后', '还是', '或者', '以及', '并且', '而且', '已经', '正在', '需要', '应该',
  '可能', '大概', '时候', '现在', '今天', '这里', '那里', '知道', '觉得', '觉得', '的话', '了吗', '吗', '呢', '吧',
  '啊', '呀', '哦', '嗯', '的', '了', '是', '我', '你', '他', '她', '它', '们', '在', '有', '和', '就', '都', '也',
  '很', '要', '会', '着', '把', '被', '让', '给', '对', '到', '从', '与', '及', '而', '但', '却', '这', '那',
])

const MAX_TOKENS = 48

/**
 * Extract unique search tokens from one text.
 * @param {string} text - user input or any text to tokenize.
 * @returns {string[]} lowercased tokens, first-seen order, capped at MAX_TOKENS.
 */
export function extractTokens(text) {
  if (typeof text !== 'string' || text.length === 0) return []
  const tokens = []
  const seen = new Set()
  const add = (token) => {
    if (tokens.length >= MAX_TOKENS) return
    if (token.length === 0 || STOPWORDS.has(token) || seen.has(token)) return
    seen.add(token)
    tokens.push(token)
  }

  // Backticked spans keep their exact text as a token and also contribute their inner words.
  for (const match of text.matchAll(/`([^`\n]+)`/g)) {
    const inner = match[1].trim().toLowerCase()
    if (inner.length >= 2) add(inner)
  }
  // @-references: the whole path plus each segment.
  for (const match of text.matchAll(/@([\w./\\-]+)/g)) {
    const ref = match[1].toLowerCase()
    if (ref.length >= 2) add(ref)
    for (const part of ref.split(/[./\\]+/)) if (part.length >= 2) add(part)
  }
  // ASCII words and identifiers.
  for (const match of text.toLowerCase().matchAll(/[a-z0-9_]{2,}/g)) add(match[0])
  // CJK runs: bigrams preserve matching without a dictionary.
  for (const match of text.matchAll(/[\u4e00-\u9fff]+/g)) {
    const run = match[0]
    if (run.length === 1) continue
    for (let i = 0; i + 2 <= run.length; i++) add(run.slice(i, i + 2))
  }
  return tokens
}

/**
 * Collapse whitespace and clip to a character budget, appending an ellipsis when clipped.
 * @param {string} text - raw text.
 * @param {number} max - maximum characters of the returned string (ellipsis included).
 * @returns {string} clipped single-line text.
 */
export function clip(text, max) {
  const flat = String(text).replace(/\s+/g, ' ').trim()
  if (flat.length <= max) return flat
  if (max <= 1) return flat.slice(0, Math.max(0, max))
  return `${flat.slice(0, max - 1).trimEnd()}…`
}

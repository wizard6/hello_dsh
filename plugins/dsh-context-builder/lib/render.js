/**
 * Turn selected contributions into the durable snapshot shape Chat already
 * knows how to show, plus the single text block the model reads.
 */

import { digest } from './fingerprint.js'

export const BUILDER_SOURCE_KIND = 'context-builder'

/**
 * @typedef {{ name: string, text: string }} ContextSection
 */

function escapeReminderText(text) {
  // The wrapper is a formatting convention, not a security boundary; still keep
  // a snippet from closing the reminder early.
  return text.replace(/<\/system-reminder\s*>/gi, tag => `<\\${tag.slice(1)}`)
}

/**
 * @param {readonly { label: string, text: string }[]} selected - chosen contributions, already clipped.
 * @param {{ rule: string, sources: readonly string[], scope?: string, slotId?: string, slotTitle?: string }} meta - builder provenance for the digest.
 * @returns {{ sections: ContextSection[], text: string, digest: string }}
 */
export function renderSelected(selected, meta) {
  const sections = selected.map(item => ({ name: item.label, text: escapeReminderText(item.text) }))
  const slotTitle = meta.scope === 'multi'
    ? escapeReminderText(String(meta.slotTitle ?? meta.slotId))
    : undefined
  const lines = meta.scope === 'whole'
    ? [
        'Context rebuilt for this input. The rebuilt messages below replace the earlier conversation node by node; the lines are the kept conversation, oldest first; the newest user message follows this one.',
        '',
      ]
    : meta.scope === 'multi'
      ? [
          `Context rebuilt for this input for the "${slotTitle}" context slot (${meta.slotId}). This snapshot replaces only the earlier snapshot in this same slot. Other context slots and the live conversation remain in view.`,
          '',
        ]
      : [
        'Context rebuilt for this input. This snapshot replaces any earlier context-builder context in this session.',
        '',
      ]
  for (const section of sections) {
    lines.push(`[${section.name}] ${section.text}`)
  }
  const text = `<system-reminder>\n${lines.join('\n')}\n</system-reminder>`
  return {
    sections,
    text,
    digest: digest({
      rule: meta.rule,
      sources: [...meta.sources],
      scope: meta.scope ?? 'slot',
      ...(meta.scope === 'multi' ? { slotId: meta.slotId, slotTitle } : {}),
      sections,
    }),
  }
}

/**
 * `scope: 'whole'`: one rebuild result whose kept pieces are applied back onto
 * the surface node by node. Each piece keeps the `seq`/`kind` of the original
 * contribution so the writer can find the node it belongs to; `pieces` lists
 * every kept original in transcript order (checkpoint included), `dropped`
 * counts eligible contributions the rule did not keep, and `digest` changes
 * whenever the kept set or its text changes.
 * @param {readonly { label: string, text: string, seq?: number, kind?: string }[]} selected
 * @param {{ rule: string, sources: readonly string[] }} meta
 * @returns {{ pieces: { label: string, text: string, seq: number | null, kind: string | null, note?: boolean }[], dropped: number, sections: ContextSection[], text: string, digest: string }}
 */
export function renderWhole(selected, meta) {
  const pieces = []
  const omittedNotes = []
  const sections = []
  for (const item of selected) {
    const text = escapeReminderText(String(item.text ?? ''))
    if (typeof item.kind === 'string' && item.seq === undefined) {
      // A trailing note ("N older messages omitted") is state, not an original
      // message; it is reported in the summary text only, never written as a
      // message of its own.
      omittedNotes.push({ label: item.label, text })
      continue
    }
    const seq = Number.isSafeInteger(item.seq) ? item.seq : null
    pieces.push({ label: item.label, text, seq, kind: item.kind ?? null })
    sections.push({ name: item.label, text })
  }
  const lead = '<system-reminder>\nContext rebuilt for this input. Each kept message below is applied back to its own message in the conversation, in order; the newest user message follows the rebuilt history.\n'
  const tail = omittedNotes.map(note => note.text).join('\n')
  const text = `${lead}${tail}${tail.length > 0 ? '\n' : ''}</system-reminder>`
  return {
    pieces,
    sections,
    text,
    digest: digest({ rule: meta.rule, sources: [...meta.sources], scope: 'whole', pieces }),
  }
}

/** The one section a `scope: 'blank'` snapshot carries. */
export const BLANK_SECTION = Object.freeze({
  name: '空白重建',
  text: '这次没有带上之前对话的任何内容：没有更早的消息，没有工具结果，也没有摘要。请只根据下面这条新消息回答。',
})

/**
 * `scope: 'blank'`: the model gets a fixed notice and none of the earlier
 * conversation. Nothing is read from any source — this is deliberate.
 * @param {{ rule: string, sources: readonly string[] }} meta
 * @returns {{ sections: ContextSection[], text: string, digest: string }}
 */
export function renderBlank(meta) {
  const sections = [{ name: BLANK_SECTION.name, text: BLANK_SECTION.text }]
  const lines = [
    'Context rebuilt for this input. Earlier conversation is intentionally NOT included: no previous message, tool result or summary is passed to you. Work from this input alone.',
    '',
    `[${BLANK_SECTION.name}] ${BLANK_SECTION.text}`,
  ]
  const text = `<system-reminder>\n${lines.join('\n')}\n</system-reminder>`
  return {
    sections,
    text,
    digest: digest({ rule: meta.rule, sources: [...meta.sources], scope: 'blank', sections }),
  }
}

/**
 * dsh-context-builder — a pluggable context builder.
 *
 * For every human input it rebuilds the model-visible context on the session
 * surface according to the configured write scope and rule.
 *
 * Four write scopes (config.scope):
 *  - `slot`  (default): the built snapshot lives in ONE replaceable user node
 *            beside the live transcript; each build replaces the previous one
 *            in place, so the model reads the transcript PLUS a single snapshot.
 *  - `multi`: several independent, named replaceable lanes beside the live
 *            transcript. Each lane has its own sources, rule and budgets and
 *            replaces only its own previous snapshot.
 *  - `whole`: the rule is applied across the WHOLE visible surface, node by
 *            node. Each message stays its own message at its own position; a
 *            message the rule keeps verbatim is left untouched, a clipped one
 *            is replaced only itself, and messages the rule does not keep are
 *            dropped. Nothing is merged into one message. The system prompt is
 *            never touched.
 *  - `blank`: replaces the visible conversation with one fixed notice and
 *            passes on NOTHING from earlier in the session: no message, no
 *            tool result, no summary. Sources and rules are not consulted.
 *
 * The builder owns only the skeleton: when to build (agent/pre-step), how to
 * write, and budgets/failure isolation. What to read is a source
 * (lib/sources/*) and how to choose is a rule (lib/rules/*); both are
 * registered in a small registry and can be added by other plugins through the
 * `contextBuilder` service.
 *
 * @module dsh-context-builder
 */

import { randomUUID } from 'node:crypto'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { buildContext } from './lib/builder.js'
import { resolveConfig } from './lib/config.js'
import { CONTROL_PATH, createControlHandler } from './lib/control.js'
import { buildMultiSlots } from './lib/multi.js'
import { createRegistry } from './lib/registry.js'
import { keywordRule } from './lib/rules/keyword.js'
import { allRule } from './lib/rules/all.js'
import { transcriptRule } from './lib/rules/transcript.js'
import { gather as gatherSession } from './lib/sources/session.js'
import { planWhole, WHOLE_MESSAGE_PREVIEW_CHARS } from './lib/surface.js'
import { findOwnNodes, retireStale, SOURCE_KIND, writeBuilt, writeWhole } from './lib/writer.js'
import { telemetryDefinition, WHOLE_CHECK_EVENT } from './lib/telemetry.js'

export const name = 'context-builder'

/** The builder reads live sessions; the registry is offered as a service. */
export const inject = []

let createUserMessage
try {
  ({ createUserMessage } = await import('@deepseek-ai/dsh-llm'))
} catch {
  createUserMessage = undefined
}

// A whole pass that keeps every message verbatim produces no surface event.
// Record the pass itself as an ignorable, model-invisible plugin event so the
// telemetry projection can tell "checked, nothing rewritten" apart from "never
// ran". Host packages are not resolvable by bare name from a profile plugin;
// in the installed Desktop runtime DSH_INSTALL_DIR points at the host's own
// @deepseek-ai/dsh package, with dsh-session-store as a sibling.
async function loadHostPluginRecordApi() {
  const candidates = []
  const installed = process.env.DSH_INSTALL_DIR
  if (typeof installed === 'string' && installed.length > 0) {
    candidates.push(path.join(path.dirname(installed), 'dsh-session-store', 'lib', 'index.js'))
  }
  // The Desktop Host does not necessarily export DSH_INSTALL_DIR to itself;
  // its main process still knows both the resources root and the executable.
  if (typeof process.resourcesPath === 'string') {
    candidates.push(path.join(process.resourcesPath, 'app.asar', 'dsh', 'node_modules', '@deepseek-ai', 'dsh-session-store', 'lib', 'index.js'))
    candidates.push(path.join(process.resourcesPath, 'app', 'dsh', 'node_modules', '@deepseek-ai', 'dsh-session-store', 'lib', 'index.js'))
  }
  if (typeof process.execPath === 'string') {
    candidates.push(path.join(path.dirname(process.execPath), 'resources', 'app.asar', 'dsh', 'node_modules', '@deepseek-ai', 'dsh-session-store', 'lib', 'index.js'))
  }
  for (const candidate of candidates) {
    try {
      const api = await import(pathToFileURL(candidate).href)
      if (typeof api.appendPluginRecord === 'function') return api.appendPluginRecord
    } catch { /* try the next location */ }
  }
  try {
    const api = await import('@deepseek-ai/dsh-session-store')
    if (typeof api.appendPluginRecord === 'function') return api.appendPluginRecord
  } catch { /* no host package resolution from a profile plugin */ }
  return undefined
}
const appendPluginRecord = await loadHostPluginRecordApi()

/**
 * Build a durable user-role message. Uses the host's constructor when the host
 * package resolves, so identity and freezing follow the host's rules.
 * @param {{ text: string, source: object }} input
 * @returns {object}
 */
export function createContextMessage({ text, source }) {
  const content = [{ type: 'text', text }]
  if (typeof createUserMessage === 'function') {
    return createUserMessage({ content, source })
  }
  return Object.freeze({
    id: randomUUID(),
    role: 'user',
    content: Object.freeze(content.map(block => Object.freeze(block))),
    source,
  })
}

/**
 * @param {import('@deepseek-ai/cordis').Context} ctx
 * @param {object} [rawConfig]
 */
export function apply(ctx, rawConfig) {
  const config = resolveConfig(rawConfig)

  const registry = createRegistry()
  registry.registerSource('session', { gather: (context) => gatherSession(context) })
  registry.registerRule(keywordRule.name, keywordRule)
  registry.registerRule(allRule.name, allRule)
  registry.registerRule(transcriptRule.name, transcriptRule)

  // Expose the registry so other plugins can add sources or rules.
  ctx.provide('contextBuilder', {
    registerSource: registry.registerSource,
    registerRule: registry.registerRule,
    sourceIds: registry.sourceIds,
    ruleNames: registry.ruleNames,
  })

  const warn = (message) => { ctx.logger.warn(message) }

  // Telemetry for the Client panel. Optional: a profile without the projection
  // seam keeps the builder working, only the panel stays empty. It is
  // registered even while the builder is switched off, so the panel can still
  // show the settings and switch it back on.
  ctx.inject(['sessionProjections'], (scope) => {
    const ready = scope.sessionProjections.register(telemetryDefinition(config))
    Promise.resolve(ready).catch((error) => {
      warn(`context-builder: telemetry projection failed: ${error instanceof Error ? error.message : String(error)}`)
    })
  })

  // Control route for the panel (switch + settings). Optional: a profile
  // without a web server just loses the in-panel controls, not the builder.
  // The route keeps the default `required` auth rule, so only a signed-in
  // browser Cookie reaches it.
  ctx.inject(['webServer'], (scope) => {
    const webServer = scope.get('webServer')
    if (webServer === undefined || typeof webServer.register !== 'function') return
    scope.effect(() => webServer.register({
      kind: 'prefix',
      path: CONTROL_PATH,
      handler: createControlHandler({ ctx, warn, registry }),
    }), 'context-builder: control route')
  })

  // Master switch. Everything above stays mounted while off; only building
  // stops.
  if (!config.enabled) return

  ctx.on('agent/pre-step', async ({ agent, turn, step, signal }, next) => {
    const decision = await next()
    if (decision.kind === 'reject' || signal.aborted) return decision

    const session = agent.session
    const header = session.header ?? {}
    if (config.skipSubagents && (header.origin === 'subagent' || (header.delegationDepth ?? 0) > 0)) return decision
    if (config.presets.length > 0 && !config.presets.includes(header.agentPreset)) return decision

    const human = decision.messages.filter(message => message?.source?.kind === 'user')
    if (human.length === 0) return decision
    const inputText = human
      .flatMap(message => Array.isArray(message.content) ? message.content : [])
      .filter(block => block !== null && typeof block === 'object' && block.type === 'text' && typeof block.text === 'string')
      .map(block => block.text)
      .join('\n')
      .trim()
    if (inputText.length === 0) return decision

    if (config.scope === 'multi') {
      try {
        return await buildMultiSlots({
          registry, config, session, decision, input: { text: inputText },
          turn, step, signal, warn,
          createMessage: (input) => createContextMessage(input),
        })
      } catch (error) {
        warn(`context-builder: multi-slot build failed: ${error instanceof Error ? error.message : String(error)}`)
        return decision
      }
    }

    if (config.scope === 'blank') {
      // Blank rebuild: one fixed notice replaces the rest of the surface.
      let builtBlank
      try {
        builtBlank = await buildContext({
          registry, config, input: { text: inputText }, session,
          messages: decision.messages, turn, step, signal, warn,
        })
      } catch (error) {
        warn(`context-builder: build failed: ${error instanceof Error ? error.message : String(error)}`)
        return decision
      }
      if (builtBlank === null) return decision

      const blankMessage = createContextMessage({
        text: builtBlank.text,
        source: {
          kind: SOURCE_KIND,
          form: 'snapshot',
          scope: config.scope,
          digest: builtBlank.digest,
          rule: config.rule,
          sources: [...config.sources],
          sections: builtBlank.sections,
        },
      })
      // Keep the protected system prompt (if present as node 0) and collapse
      // everything after it into this one fixed notice.
      const nodes = session.surface?.nodes ?? []
      const head = nodes.length > 0 ? session.eventAt(nodes[0]) : undefined
      const startIdx = head?.type === 'system/message' ? 1 : 0
      const range = nodes.slice(startIdx)
      try {
        if (range.length === 0) {
          return writeWhole({ session, decision, replacements: [{ message: blankMessage, replaces: null }] }).decision
        }
        return writeWhole({
          session, decision,
          replacements: [{ message: { type: 'user/message', eventData: blankMessage, message: blankMessage }, startSeq: range[0], endSeq: range[range.length - 1] }],
        }).decision
      } catch (error) {
        warn(`context-builder: whole-surface replace failed: ${error instanceof Error ? error.message : String(error)}`)
        return decision
      }
    }

    if (config.scope === 'whole') {
      let builtWhole
      try {
        builtWhole = await buildContext({
          registry, config, input: { text: inputText }, session,
          messages: decision.messages, turn, step, signal, warn,
        })
      } catch (error) {
        warn(`context-builder: whole rebuild failed: ${error instanceof Error ? error.message : String(error)}`)
        return decision
      }
      // `planWhole` compares every current message with the rule's per-message
      // text. Identity messages stay untouched; changed ones are replaced alone,
      // keeping their role. Older slots / lanes are not conversation material
      // and are retired in the same pass. When the rule selects nothing (for
      // example the first turn of a fresh session has only the system prompt),
      // still take an inspection-only pass so the panel receives the check
      // record for system + incoming input without rewriting any message.
      const emptySelection = builtWhole === null
      let plan
      try {
        plan = emptySelection
          ? await planWhole({ session, built: { digest: '', pieces: [] }, config, turn, inspectOnly: true })
          : await planWhole({ session, built: builtWhole, config, turn })
      } catch (error) {
        warn(`context-builder: cannot plan the whole rebuild: ${error instanceof Error ? error.message : String(error)}`)
        return decision
      }

      // One tiny ignorable log record per pass. It never enters the model
      // surface; it lets the panel show that the pass ran (and what it
      // rewrote) even when `rule: all` leaves every message byte-identical.
      const recordWholeCheck = () => {
        if (typeof appendPluginRecord !== 'function') return
        try {
          appendPluginRecord(session, WHOLE_CHECK_EVENT, {
            version: 2,
            scope: 'whole',
            rule: config.rule,
            digest: emptySelection ? '' : builtWhole.digest,
            rewritten: plan.rewritten,
            kept: plan.kept,
            omitted: plan.omitted,
            retired: plan.retired,
            // Every model-visible message after this pass, including the
            // untouched ones and the incoming human message. Previews are
            // bounded so this tiny observability record never duplicates a
            // whole transcript; the original full text stays in the message
            // events and in the model context.
            messages: [
              ...plan.messages,
              {
                role: 'user',
                kind: 'incoming',
                status: 'incoming',
                chars: inputText.length,
                preview: inputText.slice(0, WHOLE_MESSAGE_PREVIEW_CHARS),
                ...(Number.isSafeInteger(turn) && turn > 0 ? { turn } : {}),
              },
            ],
          })
        } catch (error) {
          warn(`context-builder: cannot record whole rebuild telemetry: ${error instanceof Error ? error.message : String(error)}`)
        }
      }

      if (plan.replacements.length === 0) {
        recordWholeCheck()
        return decision
      }
      try {
        const written = writeWhole({ session, decision, replacements: plan.replacements }).decision
        recordWholeCheck()
        return written
      } catch (error) {
        warn(`context-builder: whole-surface rebuild failed: ${error instanceof Error ? error.message : String(error)}`)
        return decision
      }
    }

    let own
    try {
      own = await findOwnNodes(session)
    } catch (error) {
      warn(`context-builder: cannot read the session surface: ${error instanceof Error ? error.message : String(error)}`)
      return decision
    }
    const previous = own.length > 0 ? own[0] : null
    const stale = own.slice(1)

    // A pre-fix duplicate can still sit earlier on the surface. Collapse those
    // into one-line tombstones so the model never reads two conflicting snapshots.
    for (const node of stale) {
      try {
        retireStale({
          session, stale: node,
          factory: { createMessage: (text, source) => createContextMessage({ text, source }) },
        })
      } catch (error) {
        warn(`context-builder: cannot retire stale slot ${node.seq}: ${error instanceof Error ? error.message : String(error)}`)
      }
    }

    let built
    try {
      built = await buildContext({
        registry, config, input: { text: inputText }, session,
        messages: decision.messages, turn, step, signal, warn,
      })
    } catch (error) {
      warn(`context-builder: build failed: ${error instanceof Error ? error.message : String(error)}`)
      return decision
    }
    if (built === null) return decision
    if (previous !== null && previous.event.data?.source?.digest === built.digest) return decision

    const source = {
      kind: SOURCE_KIND,
      form: 'snapshot',
      digest: built.digest,
      rule: config.rule,
      sources: [...config.sources],
      sections: built.sections,
    }
    const message = createContextMessage({ text: built.text, source })

    try {
      return writeBuilt({ session, decision, message, previous }).decision
    } catch (error) {
      // A previous node can disappear between the scan and the append (for
      // example an intervening compaction). Fall back to a plain append.
      warn(`context-builder: replace failed, appending instead: ${error instanceof Error ? error.message : String(error)}`)
      try {
        return writeBuilt({ session, decision, message, previous: null }).decision
      } catch (fallbackError) {
        warn(`context-builder: append failed: ${fallbackError instanceof Error ? fallbackError.message : String(fallbackError)}`)
        return decision
      }
    }
  }, { prepend: true })
}

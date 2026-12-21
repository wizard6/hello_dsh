/**
 * Small registry for context sources and selection rules.
 *
 * The builder itself knows only this contract; sources and rules are additive.
 * Registered later by other plugins through `ctx.contextBuilder`.
 */

export function createRegistry() {
  const sources = new Map()
  const rules = new Map()

  const registry = {
    /**
     * Register one source.
     * @param {string} id - stable source id used in config.sources.
     * @param {{ gather: Function }} source - see lib/sources/session.js for the contract.
     * @returns {() => void} disposer.
     */
    registerSource(id, source) {
      if (typeof id !== 'string' || id.length === 0) throw new TypeError('context-builder: source id must be a non-empty string')
      if (source === null || typeof source !== 'object' || typeof source.gather !== 'function') {
        throw new TypeError(`context-builder: source "${id}" must provide gather(context)`)
      }
      if (sources.has(id)) throw new Error(`context-builder: source "${id}" is already registered`)
      sources.set(id, source)
      return () => { if (sources.get(id) === source) sources.delete(id) }
    },

    /**
     * Register one selection rule.
     * @param {string} name - stable rule name used in config.rule.
     * @param {{ select: Function }} rule - see lib/rules/keyword.js for the contract.
     * @returns {() => void} disposer.
     */
    registerRule(name, rule) {
      if (typeof name !== 'string' || name.length === 0) throw new TypeError('context-builder: rule name must be a non-empty string')
      if (rule === null || typeof rule !== 'object' || typeof rule.select !== 'function') {
        throw new TypeError(`context-builder: rule "${name}" must provide select(request)`)
      }
      if (rules.has(name)) throw new Error(`context-builder: rule "${name}" is already registered`)
      rules.set(name, rule)
      return () => { if (rules.get(name) === rule) rules.delete(name) }
    },

    getSource(id) { return sources.get(id) },
    getRule(name) { return rules.get(name) },
    sourceIds() { return [...sources.keys()] },
    ruleNames() { return [...rules.keys()] },
  }
  return registry
}

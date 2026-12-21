/**
 * Stable digest used to skip a rebuild when the result would be byte-identical
 * to the context node already on the surface. Pure.
 */

import { createHash } from 'node:crypto'

function canonical(value) {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`
  if (value !== null && typeof value === 'object') {
    const keys = Object.keys(value).sort()
    return `{${keys.map(key => `${JSON.stringify(key)}:${canonical(value[key])}`).join(',')}}`
  }
  return JSON.stringify(value)
}

/**
 * Digest a plain JSON value with sorted object keys.
 * @param {unknown} value - JSON-serializable value.
 * @returns {string} 24 hex characters of SHA-256 over the canonical form.
 */
export function digest(value) {
  return createHash('sha256').update(canonical(value)).digest('hex').slice(0, 24)
}

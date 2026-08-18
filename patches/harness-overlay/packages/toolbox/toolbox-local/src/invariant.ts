/** Package-owned invariant companion for the file-backed toolbox provider. @module @deepseek-ai/dsh-toolbox-local/invariant */

import type { Context } from '@deepseek-ai/cordis'
import type { InvariantInstaller } from '@deepseek-ai/dsh-invariants'

const PACKAGE_NAME = '@deepseek-ai/dsh-toolbox-local'

/** Cordis companion plugin name. */
export const name = 'toolbox-local-invariant'
/** Service required before the companion can reserve package ownership. */
export const inject = ['invariants']

/** No runtime invariant: correctness is the JSON round-trip plus per-write validation at the storage boundary, covered by store tests. */
const install: InvariantInstaller = () => {}

/**
 * Register the toolbox provider invariant companion.
 * @param ctx - Cordis context carrying the invariant service.
 * @returns the installed registration's disposer after setup succeeds.
 */
export const apply = (ctx: Context): Promise<() => void> =>
  Promise.resolve(ctx.invariants.register(PACKAGE_NAME, install))

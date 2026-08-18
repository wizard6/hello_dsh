/** Package-owned invariant companion for the toolbox seam. @module @deepseek-ai/dsh-toolbox/invariant */

import type { Context } from '@deepseek-ai/cordis'
import type { InvariantInstaller } from '@deepseek-ai/dsh-invariants'

const PACKAGE_NAME = '@deepseek-ai/dsh-toolbox'

/** Cordis companion plugin name. */
export const name = 'toolbox-invariant'
/** Service required before the companion can reserve package ownership. */
export const inject = ['invariants']

/** No runtime invariant: this stateless Service Definition owns tool/result types, while providers own storage and execution. */
const install: InvariantInstaller = () => {}

/**
 * Register the toolbox invariant companion.
 * @param ctx - Cordis context carrying the invariant service.
 * @returns the installed registration's disposer after setup succeeds.
 */
export const apply = (ctx: Context): Promise<() => void> =>
  Promise.resolve(ctx.invariants.register(PACKAGE_NAME, install))

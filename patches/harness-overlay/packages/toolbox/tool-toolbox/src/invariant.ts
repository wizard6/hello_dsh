/** Package-owned invariant companion for the toolbox model tools. @module @deepseek-ai/dsh-tool-toolbox/invariant */

import type { Context } from '@deepseek-ai/cordis'
import type { InvariantInstaller } from '@deepseek-ai/dsh-invariants'

const PACKAGE_NAME = '@deepseek-ai/dsh-tool-toolbox'

/** Cordis companion plugin name. */
export const name = 'tool-toolbox-invariant'
/** Service required before the companion can reserve package ownership. */
export const inject = ['invariants']

/** No runtime invariant: this model-facing adapter owns no independent state or event protocol; execution delegates to the toolbox service. */
const install: InvariantInstaller = () => {}

/**
 * Register the toolbox-tool invariant companion.
 * @param ctx - Cordis context carrying the invariant service.
 * @returns the installed registration's disposer after setup succeeds.
 */
export const apply = (ctx: Context): Promise<() => void> =>
  Promise.resolve(ctx.invariants.register(PACKAGE_NAME, install))

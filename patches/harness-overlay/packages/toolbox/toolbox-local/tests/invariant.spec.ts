import { describe, expect, it } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import InvariantRegistry from '@deepseek-ai/dsh-invariants'
import * as ToolboxLocalInvariant from '../src/invariant.ts'

describe('toolbox-local invariant companion', () => {
  it('registers without rejecting', async () => {
    const ctx = new Context()
    await ctx.plugin(InvariantRegistry, { enabled: true })
    await expect(ctx.plugin(ToolboxLocalInvariant).then(() => undefined)).resolves.toBeUndefined()
  })
})

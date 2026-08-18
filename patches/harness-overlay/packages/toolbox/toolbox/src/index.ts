/**
 * Service Definition for the `ctx.toolbox` capability seam: a library of
 * reusable, parameterized commands and scripts that agents and UIs run instead
 * of re-generating code each turn. A provider implements the abstract methods
 * (storage plus shell execution); consumers read `ctx.toolbox` without knowing
 * which backend is mounted.
 *
 * Tools live in two scopes — global (`~/.dsh/toolbox`) and project
 * (`<workspace>/.dsh/toolbox`) — merged with project winning per name. Reads
 * and runs accept a {@link ToolboxListOptions} carrying the workspace root;
 * writes name their target scope explicitly.
 *
 * @module @deepseek-ai/dsh-toolbox
 */

import { Context, Service } from '@deepseek-ai/cordis'
import type {
  ResolvedToolboxTool,
  ToolboxListOptions,
  ToolboxRunRequest,
  ToolboxRunResult,
  ToolboxScope,
  ToolboxTool,
} from './types.ts'

export type {
  ResolvedToolboxTool,
  ToolboxExecutionConfig,
  ToolboxInterpreter,
  ToolboxListOptions,
  ToolboxParameter,
  ToolboxRequires,
  ToolboxRunRequest,
  ToolboxRunResult,
  ToolboxScope,
  ToolboxTool,
} from './types.ts'

declare module '@deepseek-ai/cordis' {
  interface Context {
    toolbox: ToolboxService
  }
}

/**
 * The toolbox capability. One implementation per context; loading a second
 * throws, cordis' standard duplicate-service behavior.
 *
 * Implementations must honor these semantics:
 * - {@link list} and {@link get} merge project over global and never throw on
 *   a missing directory (an empty scope simply contributes nothing).
 * - {@link run} rejects only for infrastructure failures; an unknown tool or a
 *   missing prerequisite resolves with a descriptive {@link ToolboxRunResult}
 *   carrying `error`, and a nonzero exit resolves with `ok: false`.
 */
export abstract class ToolboxService extends Service {
  constructor(ctx: Context) {
    super(ctx, 'toolbox')
  }

  /** List every tool in the resolved scopes, project winning per name. */
  abstract list(options?: ToolboxListOptions): Promise<ResolvedToolboxTool[]>

  /** Resolve one tool by name across the scopes. */
  abstract get(name: string, options?: ToolboxListOptions): Promise<ResolvedToolboxTool | undefined>

  /** Write a tool definition into the named scope, replacing an existing one. */
  abstract upsert(tool: ToolboxTool, scope: ToolboxScope, options?: ToolboxListOptions): Promise<void>

  /** Remove a tool from the named scope; a project shadow then reveals the global one. */
  abstract remove(name: string, scope: ToolboxScope, options?: ToolboxListOptions): Promise<void>

  /** Resolve and run a tool, returning its outcome without throwing for domain failures. */
  abstract run(request: ToolboxRunRequest, options?: ToolboxListOptions): Promise<ToolboxRunResult>
}

export default ToolboxService

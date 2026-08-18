# @deepseek-ai/dsh-toolbox

English | [中文](README.zh.md)

Service Definition for the `ctx.toolbox` capability seam: a library of reusable, parameterized commands and scripts that agents and UIs run instead of re-generating code each turn.

## What it is

An abstract `ToolboxService extends Service` registered as `ctx.toolbox` plus the domain types: `ToolboxTool` (the definition), `ToolboxRunRequest`/`ToolboxRunResult`, `ToolboxScope`, and `ToolboxListOptions`. It declares module merging on `Context.toolbox`. The provider [`@deepseek-ai/dsh-toolbox-local`](../toolbox-local/README.md) implements it; the model-facing consumer [`@deepseek-ai/dsh-tool-toolbox`](../tool-toolbox/README.md) reads it.

Semantics providers must honor: `list`/`get` merge project over global and never throw on a missing directory; `run` rejects only for infrastructure failures while domain failures (unknown tool, missing prerequisite) resolve with a descriptive `error`.

## Model Experience

Indirectly, through `dsh-tool-toolbox`, which registers the `toolbox_*` tools the model sees.

#### KV Cache effect

The package contributes no request-prefix content itself; any KV-cache reuse follows the consumer tools.

## Known Limitations and Deferred Work

- **Storage is provider-owned** — this package carries no persistence; the file-backed provider defines where definitions live.

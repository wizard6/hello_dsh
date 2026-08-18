# @deepseek-ai/dsh-tool-toolbox

English | [中文](README.zh.md)

The model-facing toolbox tools: the agent lists, runs, and self-maintains a library of reusable commands and scripts, so a recurring task becomes a stored tool instead of re-generated code.

## What it does

Registers five tools on `ctx.tools`, all backed by the `ctx.toolbox` capability (Service Definition: [`@deepseek-ai/dsh-toolbox`](../toolbox/README.md)):

- `toolbox_list()` — the merged global + project tool list, each entry with its resolved scope and parameter names.
- `toolbox_run(name, args?)` — runs a stored tool with parameter values; prefer it over re-generating a command for a task the toolbox already has.
- `toolbox_add(tool, scope)` / `toolbox_update(tool, scope)` — write a tool definition into `global` or `project`.
- `toolbox_remove(name, scope)` — delete a tool from one scope.

The project scope resolves from the calling session's workspace (`agent.session.header.cwd`); a call without a session workspace resolves global only.

## Scope and self-maintenance

Tool definitions are plain JSON documents the provider stores one-per-file under the global (`~/.dsh/toolbox`) and project (`.dsh/toolbox`) directories. Because `toolbox_add`/`update`/`remove` accept the full definition, the agent can maintain its own library — capture a worked-out command once, store it, and reuse it on later turns.

## Model Experience

### Tool schema

#### What the model sees

The model sees the generated schemas for the five `toolbox_*` tools (tool-catalog entry: [`@deepseek-ai/dsh-tool-toolbox`](../../../docs/tool-catalog.md#deepseek-aidsh-tool-toolbox)). The shared write-tool schema documents `name`, `description`, exactly one of `command`/`script` plus optional `interpreter`, the `parameters` list with `{name, type, required, default, description}`, `requires` (`programs`/`env`/`secrets`), `dependsOn`, `config` (`cwd`/`timeoutMs`/`env`/`unrestricted`), and the required `scope`.

#### Token effect

Fixed schema cost on every request where the tools are visible — the write-tool parameter block is the largest, so compositions that never self-maintain may remove `toolbox_add`/`update`/`remove` to shrink it.

#### KV Cache effect

Prefix-stable while the definitions and visibility are unchanged. Plugin lifecycle or scoped restrictions may invalidate reuse from these schemas.

### Tool-call history and result

#### What the model sees

`toolbox_list` returns the entries `{name, description, scope, parameters[]}`. `toolbox_run` returns `{name, ok, exitCode, stdout, stderr, timedOut, error?}` — stdout on success, the `error` (or stderr) on failure. `toolbox_add`/`update`/`remove` return `{ok, name, scope, error?}`. Stable failures: `tool "<name>" not found`, `missing required parameter "<name>"`, `invalid tool: exactly one of \`command\` or \`script\` must be set`, `required program "<name>" not found on PATH`, `required environment variable "<name>" is unset`, and `project scope requires a workspace root`.

#### Token effect

`toolbox_list` grows with the library size and those call arguments remain until compaction; `toolbox_run` carries the stored command's output back into the conversation.

#### KV Cache effect

Append-only; newly visible content follows the reusable request prefix and does not invalidate existing KV-cache entries.

## Known Limitations and Deferred Work

- **Command templates are shell-text interpolation, not argument vectors** — `{name}` placeholders are substituted textually; callers must quote values that contain shell metacharacters.
- **`requires.secrets` checks environment presence only** — it does not resolve the credentials service, so a secret stored outside the environment still reports missing.
- **`dependsOn` validates presence but does not compose runs** — a dependent tool must be run separately; tool-to-tool invocation is a future extension.
- **Execution inherits the deployment's default sandbox policy** — the tools do not thread a per-call sandbox mode from the session.
- **No event/UI surface ships in the web client** — the library is managed through the model tools (and the desktop toolbox window, separately).

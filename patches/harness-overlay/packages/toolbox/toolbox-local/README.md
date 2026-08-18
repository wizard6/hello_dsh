# @deepseek-ai/dsh-toolbox-local

English | [中文](README.zh.md)

File-backed provider for the `ctx.toolbox` capability: tool definitions as JSON files in a global directory and an optional per-project directory (project wins per name), executed through the `ctx.shell` capability.

## What it does

Mounts as `ctx.toolbox` ([`@deepseek-ai/dsh-toolbox`](../toolbox/README.md)). Storage is one `<name>.json` file per tool; the global directory is a deployment choice (`globalDir`, e.g. `$DSH_HOME/toolbox`) and the project directory resolves as `<workspaceRoot>/<projectRelDir>` (default `.dsh/toolbox`). Reads merge project over global and silently skip malformed files so one bad definition never hides the rest of the library.

A `command` tool runs its substituted command through the shell executor. A `script` tool runs through its `interpreter` — `auto` uses the shell dialect, `bash`/`pwsh`/`python`/`node` feed the body on stdin. Before a run, the provider validates parameters, checks `dependsOn` names exist, and verifies `requires` (`programs` on PATH, `env`/`secrets` in the environment); failures resolve with a descriptive `error` instead of throwing.

## Configuration

| Field | Type | Default | Meaning |
|---|---|---|---|
| `globalDir` | string | required | Global toolbox directory. |
| `projectRelDir` | string | `.dsh/toolbox` | Project-relative toolbox directory name. |
| `defaultTimeoutMs` | number | 30000 | Default per-run timeout. |

## Model Experience

Indirectly, through `dsh-tool-toolbox`, which registers the `toolbox_*` tools the model sees.

#### KV Cache effect

The package contributes no request-prefix content itself; any KV-cache reuse follows the consumer tools.

## Known Limitations and Deferred Work

- **Writes are not atomic** — `writeToolFile` writes in place; a crash mid-write can corrupt one definition (the malformed file is then skipped).
- **`requires.secrets` checks environment presence only** — it does not resolve the credentials service.
- **Execution inherits the deployment's default sandbox policy** unless the tool sets `config.unrestricted` or the caller passes `unrestricted` on the run (desktop UI user gesture). No per-call mode is threaded from the calling session.

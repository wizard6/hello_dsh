# Agent Note: Toolbox — reusable command/script library with model tools

Status: implemented

English | [中文](2026-08-18-toolbox-command-script-library.zh.md)

## Problem

During execution the harness repeatedly re-generates the same commands and scripts — the model rewrites a worked-out shell command or script on every turn instead of storing and reusing it. Nothing collected these reusable functions into a library, and there was no UI or model surface to manage one.

## Decision

Add a toolbox capability seam (Service Definition / Provider / Consumer) so a recurring task becomes a stored, parameterized tool:

- [`@deepseek-ai/dsh-toolbox`](../../../packages/toolbox/toolbox/README.md) — Service Definition: the abstract `ctx.toolbox` service, the `ToolboxTool` definition, run request/result, and the `global` | `project` scope vocabulary.
- [`@deepseek-ai/dsh-toolbox-local`](../../../packages/toolbox/toolbox-local/README.md) — Provider: one JSON file per tool under a global directory (deployment `globalDir`, e.g. `$DSH_HOME/toolbox`) and a per-project directory (`.dsh/toolbox`), merged project-over-global; executes through `ctx.shell`. A `command` template runs as-is; a `script` runs through its `interpreter` (`auto` = the shell dialect, else `bash`/`pwsh`/`python`/`node` fed the body on stdin). Before a run it validates parameters, checks `dependsOn` names exist, and verifies `requires` (`programs` on PATH, `env`/`secrets` in the environment); domain failures resolve with a descriptive `error`, never a throw.
- [`@deepseek-ai/dsh-tool-toolbox`](../../../packages/toolbox/tool-toolbox/README.md) — Consumer: the model-facing `toolbox_list` / `toolbox_run` / `toolbox_add` / `toolbox_update` / `toolbox_remove` tools. Because the write tools accept the full definition, the agent self-maintains the library ("AI 自维护"). The project scope resolves from `agent.session.header.cwd`.

The base bundle mounts `toolbox-local` (with `globalDir: !!js dshHomePath('toolbox')`) and `tool-toolbox`, so every profile gets the capability. Cordis applies defaults from `ToolboxLocalService.Config` (the class static); a module-level `Config` export is not enough, and omitting `projectRelDir` would otherwise make `path.join` throw once a workspace root is present. The desktop toolbox window (a second dockable window in the Electron shell) is a separate follow-up.

## Alternatives considered

- **A single tool that only runs a fixed script** — no collection or parameterization, so it would not cover the "library" need.
- **Session events for the library** — the toolbox is durable host-side configuration shared across sessions, not per-session log state; file storage keeps it agent- and human-editable.
- **YAML definitions** — JSON was chosen for lossless, dependency-free round-trips; the write tools accept the canonical JSON shape.

## Consequences

The capability is composed by default (base bundle), visible to every agent, and covered by package tests: store round-trips, service semantics, and the full add/list/run/remove chain through the real `ToolRuntime` with a fake shell. Tool definitions live on disk and are read fresh per call, so edits take effect without a restart. Known limits are documented per package: text-level `{name}` interpolation (not argv), `requires.secrets` checks the environment only, `dependsOn` validates but does not compose runs, execution inherits the deployment's default sandbox policy unless `config.unrestricted` or the run's `unrestricted` flag is set, and there is no web-client UI yet.

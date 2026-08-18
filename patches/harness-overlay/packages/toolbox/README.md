# toolbox/ — reusable command/script library capability family

English | [中文](README.zh.md)

The toolbox capability: a library of reusable, parameterized commands and scripts that agents and UIs run instead of re-generating code. Tools live in two scopes — global (`~/.dsh/toolbox`) and per-project (`.dsh/toolbox`) — merged with project winning per name.

| Package | Role | ctx key |
|---|---|---|
| [`toolbox/`](toolbox/README.md) | Service Definition: the `ctx.toolbox` seam, tool/run types, scope vocabulary. | `ctx.toolbox` |
| [`toolbox-local/`](toolbox-local/README.md) | Provider: JSON file storage (global + project) and shell execution with dependency checks. | (mounts `ctx.toolbox`) |
| [`tool-toolbox/`](tool-toolbox/README.md) | Consumer: the model-facing `toolbox_list`/`run`/`add`/`update`/`remove` tools. | (registers on `ctx.tools`) |

The child READMEs own the definition format, the storage and execution contract, and the model-facing tool contract.

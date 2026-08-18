# @deepseek-ai/dsh-tool-toolbox

English | [中文](README.zh.md)

面向模型的工具箱工具：agent 可以列出、运行并自行维护一批可复用的命令/脚本，让重复性任务变成已存储的工具，而不是每次重新生成代码。

## 功能

在 `ctx.tools` 上注册五个工具，全部由 `ctx.toolbox` 能力提供（服务定义见 [`@deepseek-ai/dsh-toolbox`](../toolbox/README.md)）：

- `toolbox_list()` — 全局 + 项目合并后的工具列表，每项带解析后的作用域与参数名。
- `toolbox_run(name, args?)` — 用参数值运行已存储的工具；工具箱里已有同类任务时优先使用它而不是重新生成命令。
- `toolbox_add(tool, scope)` / `toolbox_update(tool, scope)` — 把工具定义写入 `global` 或 `project`。
- `toolbox_remove(name, scope)` — 从某个作用域删除工具。

项目作用域由调用会话的工作区（`agent.session.header.cwd`）解析；没有会话工作区时只解析全局。

## 作用域与自维护

工具定义是普通 JSON 文档，提供者按「每工具一个文件」存放在全局（`~/.dsh/toolbox`）与项目（`.dsh/toolbox`）目录。因为 `toolbox_add`/`update`/`remove` 接受完整定义，agent 可以自维护自己的工具库——把跑通的命令沉淀一次、存下来，后续回合直接复用。

## Model Experience

### Tool schema

#### What the model sees

模型看到五个 `toolbox_*` 工具的生成 schema（工具目录：[`@deepseek-ai/dsh-tool-toolbox`](../../../docs/tool-catalog.md#deepseek-aidsh-tool-toolbox)）。共享的写入 schema 记录 `name`、`description`、`command`/`script` 二选一及可选 `interpreter`、`parameters` 列表（`{name, type, required, default, description}`）、`requires`（`programs`/`env`/`secrets`）、`dependsOn`、`config`（`cwd`/`timeoutMs`/`env`/`unrestricted`），以及必填的 `scope`。

#### Token effect

工具可见的每个请求都有固定 schema 开销——写入参数块最大，若某个组合从不自维护，可移除 `toolbox_add`/`update`/`remove` 来缩小它。

#### KV Cache effect

定义与可见性不变时前缀稳定；插件生命周期或作用域限制可能使这些 schema 的缓存复用失效。

### Tool-call history and result

#### What the model sees

`toolbox_list` 返回 `{name, description, scope, parameters[]}`。`toolbox_run` 返回 `{name, ok, exitCode, stdout, stderr, timedOut, error?}`——成功时带 stdout，失败时带 `error`（或 stderr）。`toolbox_add`/`update`/`remove` 返回 `{ok, name, scope, error?}`。稳定失败信息：`tool "<name>" not found`、`missing required parameter "<name>"`、`invalid tool: exactly one of \`command\` or \`script\` must be set`、`required program "<name>" not found on PATH`、`required environment variable "<name>" is unset`、`project scope requires a workspace root`。

#### Token effect

`toolbox_list` 随库大小增长，这些调用参数在压缩前一直保留；`toolbox_run` 会把已存储命令的输出带回对话。

#### KV Cache effect

追加式；新可见内容跟在可复用请求前缀之后，不会使已有 KV-cache 条目失效。

## Known Limitations and Deferred Work

- **命令模板是 shell 文本插值，不是参数向量** —— `{name}` 占位符按文本替换；包含 shell 元字符的值需要调用方自行加引号。
- **`requires.secrets` 只检查环境变量是否存在** —— 不解析凭据服务，存在环境外的密钥会被报为缺失。
- **`dependsOn` 只校验存在性，不组合运行** —— 依赖工具需要单独运行；工具间调用是后续扩展。
- **执行沿用部署默认沙箱策略** —— 工具不会从会话穿透按次调用的沙箱模式。
- **web 客户端暂无事件/UI 面** —— 工具库通过模型工具（以及单独的桌面工具箱窗口）管理。

# @deepseek-ai/dsh-toolbox-local

English | [中文](README.zh.md)

`ctx.toolbox` 能力的文件型提供者：工具定义以 JSON 文件存于全局目录与可选的项目目录（项目按名覆盖全局），经 `ctx.shell` 能力执行。

## 功能

挂载为 `ctx.toolbox`（[`@deepseek-ai/dsh-toolbox`](../toolbox/README.md)）。存储为每个工具一个 `<name>.json`；全局目录是部署选择（`globalDir`，如 `$DSH_HOME/toolbox`），项目目录解析为 `<workspaceRoot>/<projectRelDir>`（默认 `.dsh/toolbox`）。读取时项目覆盖全局，并静默跳过畸形文件，避免单个坏定义遮蔽整个工具库。

`command` 工具把替换后的命令交给 shell 执行器运行。`script` 工具按 `interpreter` 运行——`auto` 用 shell 方言，`bash`/`pwsh`/`python`/`node` 把脚本体从 stdin 喂给对应解释器。运行前会校验参数、检查 `dependsOn` 名字存在、并核对 `requires`（`programs` 在 PATH 上、`env`/`secrets` 在环境中）；失败以带 `error` 的结果返回而不是抛错。

## 配置

| 字段 | 类型 | 默认 | 含义 |
|---|---|---|---|
| `globalDir` | string | 必填 | 全局工具箱目录。 |
| `projectRelDir` | string | `.dsh/toolbox` | 项目相对工具箱目录名。 |
| `defaultTimeoutMs` | number | 30000 | 默认单次运行超时。 |

## Model Experience

Indirectly, through `dsh-tool-toolbox`，由它注册模型可见的 `toolbox_*` 工具。

#### KV Cache effect

本包自身不贡献请求前缀内容；KV-cache 复用跟随消费者工具。

## Known Limitations and Deferred Work

- **写入非原子** —— `writeToolFile` 原地写入；写一半崩溃可能损坏一个定义（损坏文件随后会被跳过）。
- **`requires.secrets` 只检查环境变量是否存在** —— 不解析凭据服务。
- **执行沿用部署默认沙箱策略**，除非工具设置了 `config.unrestricted`，或调用方在本次 run 上传了 `unrestricted`（桌面窗口里用户点「运行」）。不从调用会话穿透按次沙箱模式。

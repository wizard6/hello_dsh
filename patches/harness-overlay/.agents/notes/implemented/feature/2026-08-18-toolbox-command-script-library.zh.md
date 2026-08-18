# Agent Note：工具箱——可复用命令/脚本库与模型工具

Status: implemented

English | [中文](2026-08-18-toolbox-command-script-library.zh.md)

## 问题

执行过程中 harness 反复重新生成同样的命令与脚本——模型每回合都重写一条已经跑通的 shell 命令或脚本，而不是存下来复用。没有任何东西把这些可复用函数收集成库，也没有 UI 或模型面去管理它。

## 决策

新增一个工具箱能力缝（服务定义/提供者/消费者），让重复性任务变成已存储的、带参数的工具：

- [`@deepseek-ai/dsh-toolbox`](../../../packages/toolbox/toolbox/README.md) —— 服务定义：抽象 `ctx.toolbox` 服务、`ToolboxTool` 定义、运行请求/结果，以及 `global` | `project` 作用域词汇。
- [`@deepseek-ai/dsh-toolbox-local`](../../../packages/toolbox/toolbox-local/README.md) —— 提供者：每个工具一个 JSON 文件，存放于全局目录（部署项 `globalDir`，如 `$DSH_HOME/toolbox`）与项目目录（`.dsh/toolbox`），合并时项目覆盖全局；经 `ctx.shell` 执行。`command` 模板原样运行；`script` 按 `interpreter` 运行（`auto` 用 shell 方言，否则 `bash`/`pwsh`/`python`/`node` 从 stdin 喂脚本体）。运行前校验参数、检查 `dependsOn` 名字存在、核对 `requires`（`programs` 在 PATH、`env`/`secrets` 在环境中）；领域失败以带 `error` 的结果返回，绝不抛错。
- [`@deepseek-ai/dsh-tool-toolbox`](../../../packages/toolbox/tool-toolbox/README.md) —— 消费者：面向模型的 `toolbox_list` / `toolbox_run` / `toolbox_add` / `toolbox_update` / `toolbox_remove` 工具。因为写工具接受完整定义，agent 可以自维护工具库。项目作用域由 `agent.session.header.cwd` 解析。

base bundle 挂载 `toolbox-local`（`globalDir: !!js dshHomePath('toolbox')`）与 `tool-toolbox`，每个 profile 都获得该能力。Cordis 从 `ToolboxLocalService.Config`（类上的 static）套用默认值；仅模块级 `Config` 导出不够，一旦带上工作区根路径，缺少 `projectRelDir` 会让 `path.join` 抛错。桌面工具箱窗口（Electron 壳里的第二个可停靠窗口）是独立的后续工作。

## 备选方案

- **只运行固定脚本的单一工具** —— 没有收集与参数化，满足不了"库"的需求。
- **用会话事件存工具库** —— 工具箱是跨会话的持久宿主配置，不是按会话的日志状态；文件存储让它对 agent 和人都可编辑。
- **YAML 定义** —— 选择 JSON 是为了无损、零依赖的往返；写工具接受规范的 JSON 形态。

## 影响

该能力默认组合（base bundle），每个 agent 都可见，并有包级测试覆盖：存储往返、服务语义，以及走真实 `ToolRuntime` + 假 shell 的 add/list/run/remove 全链路。工具定义落在磁盘上，每次调用现读现用，编辑无需重启即生效。已知限制逐包记录：`{name}` 是文本级插值（非参数向量）、`requires.secrets` 只查环境、`dependsOn` 只校验不组合运行、执行沿用部署默认沙箱策略（除非 `config.unrestricted` 或本次 run 带 `unrestricted`）、web 客户端暂无 UI。

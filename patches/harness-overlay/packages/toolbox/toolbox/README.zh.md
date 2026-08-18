# @deepseek-ai/dsh-toolbox

English | [中文](README.zh.md)

`ctx.toolbox` 能力缝的服务定义：一个可复用的、带参数的命令/脚本库，agent 与 UI 直接运行它，而不是每回合重新生成代码。

## 这是什么

一个注册为 `ctx.toolbox` 的抽象 `ToolboxService extends Service`，加上领域类型：`ToolboxTool`（定义）、`ToolboxRunRequest`/`ToolboxRunResult`、`ToolboxScope`、`ToolboxListOptions`。它对 `Context.toolbox` 做模块合并声明。提供者 [`@deepseek-ai/dsh-toolbox-local`](../toolbox-local/README.md) 实现它；面向模型的消费者 [`@deepseek-ai/dsh-tool-toolbox`](../tool-toolbox/README.md) 读取它。

提供者必须遵循的语义：`list`/`get` 按项目覆盖全局合并，目录缺失不抛错；`run` 只对基础设施失败 reject，领域失败（未知工具、缺依赖）以带 `error` 的结果返回。

## Model Experience

Indirectly, through `dsh-tool-toolbox`，由它注册模型可见的 `toolbox_*` 工具。

#### KV Cache effect

本包自身不贡献请求前缀内容；KV-cache 复用跟随消费者工具。

## Known Limitations and Deferred Work

- **存储归提供者所有** —— 本包不携带持久化；定义存哪里由文件提供者决定。

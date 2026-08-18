# toolbox/ —— 可复用命令/脚本库能力族

English | [中文](README.zh.md)

工具箱能力：一批可复用、带参数的命令/脚本，agent 与 UI 直接运行它，而不是每次重新生成代码。工具分两个作用域——全局（`~/.dsh/toolbox`）与项目（`.dsh/toolbox`）——合并时项目按名覆盖全局。

| 包 | 角色 | ctx key |
|---|---|---|
| [`toolbox/`](toolbox/README.md) | 服务定义：`ctx.toolbox` 能力缝、工具/运行类型、作用域词汇。 | `ctx.toolbox` |
| [`toolbox-local/`](toolbox-local/README.md) | 提供者：JSON 文件存储（全局 + 项目）与带依赖校验的 shell 执行。 | （挂载 `ctx.toolbox`） |
| [`tool-toolbox/`](tool-toolbox/README.md) | 消费者：面向模型的 `toolbox_list`/`run`/`add`/`update`/`remove` 工具。 | （注册于 `ctx.tools`） |

各子包 README 分别说明定义格式、存储与执行契约、以及模型工具契约。

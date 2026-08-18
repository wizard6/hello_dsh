# DeepSeek Harness Desktop（dsh-desktop / hello_dsh）

远程仓库：[wizard6/hello_dsh](https://github.com/wizard6/hello_dsh)。本仓库 = **桌面壳 + 自有 patches**；官方 harness 请单独检出，不要把上游 `master` 弄成长期脏树。

## 推荐目录与双远程

```text
MY_DSH/
  deepseek-harness/   # origin → github.com/deepseek-ai/deepseek-harness（只 pull）
  dsh-desktop/        # origin → github.com/wizard6/hello_dsh（本仓库：桌面 + patches/）
```

| 你要做什么 | 命令 / 位置 |
|------------|-------------|
| 更新官方代码 | 在本仓库：`npm run harness:pull`（ff-only pull + 自动 apply overlay） |
| 只重新套补丁 | `npm run harness:apply` |
| 在 harness 试改后写回自有仓 | `npm run harness:capture`，再 `git push` 本仓库 |
| 推送桌面/补丁 | 本仓库 `git push origin main` |
| 自有修改存放处 | [`patches/`](patches/README.md)（`harness-overlay/`、`web-profile/`） |

`config/launch.json` 为本机路径，已 gitignore；提交的是 `config/launch.json.example`。

DeepSeek Harness 官方 Web UI 的 **Electron 桌面客户端**：一个极薄的壳，叠加一套
**遵循"一切皆插件"原则的桌面 capability 插件族**。dsh 官方仓库零改动——壳只通过
公开 CLI 表面（`dsh --profile web --patch <overlay> --port 0`）组合官方 Web profile，
桌面专属能力（托盘、原生通知、窗口控制）全部以 dsh 插件形式实现，经 `--patch` 覆盖
装入 web profile。

```
┌─────────────────────────── Electron 壳（本仓库 src/）──────────────────────────┐
│  窗口(BrowserWindow→官方UI)   托盘   原生通知   单实例   生命周期监督/重启        │
└───────────────┬──────────────────────────────────────────────┬─────────────────┘
        loopback TCP（JSON lines）                     spawn + stdout URL 行
┌───────────────▼──────────────────────────────────────────────▼─────────────────┐
│  dsh --profile web --patch desktop-overlay.yml --port 0（官方进程，零改动）        │
│  ┌──────────────────── 插件族 @dsh-desktop/desktop ────────────────────┐        │
│  │  seam（desktop 服务定义） ← bridge（Provider：TCP 桥） ← notify（Consumer） │        │
│  └────────────────────────────────────────────────────────────────────┘        │
└────────────────────────────────────────────────────────────────────────────────┘
```

## 特性

- **官方 UI 1:1**：加载的就是 `dsh web` 官方前端与后端，无自研前端、无功能分叉。
- **一切皆插件**：`desktop` 是标准 Cordis capability（Service Definition / Provider /
  Consumer 三件套），任何 dsh 插件都能 `ctx.desktop.notify(...)`，不感知壳的存在。
- **任务完成原生通知**：notify 消费者订阅会话 `turn/end`，经桥接弹出系统通知。
- **侧边栏余额显示**：usage 消费者复用 `llm-deepseek` 已配置的 API key，调 DeepSeek
  `/user/balance`，在官方 UI 侧边栏底部显示余额（key 只在宿主进程，不进浏览器）。
- **托盘常驻**：显示/在浏览器中打开/重启/退出；关闭窗口默认最小化到托盘（
  `DSH_DESKTOP_CLOSE_TO_TRAY=0` 关闭）。托盘"重启"会优雅停止宿主进程并 relaunch 整个桌面会话。
- **端口零冲突**：`--port 0` 由 OS 分配空闲端口，壳解析官方 URL 就绪行。
- **崩溃自愈**：宿主进程意外退出自动重启（最多 3 次），退出时清理整个进程树。
- **安全基线**：`contextIsolation` + `sandbox`，只加载 loopback 源，新窗口一律交给
  系统浏览器。

## 快速开始（开发模式）

前置：Node.js ≥ 22、一个已构建的 deepseek-harness 检出（`pnpm run build` 之后）。
桌面壳插件安装走官方 `dsh plugin`（需要 pnpm），失败且 profile 已存在时自动回退 npm。

```sh
# 1. 安装本仓库依赖（首次会下载 Electron 二进制；国内可加镜像）
$env:ELECTRON_MIRROR='https://npmmirror.com/mirrors/electron/'
npm install          # 或 pnpm install

# 2. 生成图标、安装桌面插件到 web profile、编译并启动
node scripts/dev.mjs --repo C:\path\to\deepseek-harness
```

首次启动会自动执行 `dsh plugin --profile web add <plugins/desktop>`（幂等），把插件
族装进 `$DSH_HOME/profiles/web`（默认 `~/.dsh`，与官方 `dsh web` 共享同一 profile、
同一会话与设置）。

## 手动运行

```sh
npm run build
node scripts/install-plugins.mjs --repo <dsh检出路径>   # 幂等
$env:DSH_DESKTOP_REPO='<dsh检出路径>'
npm start                                                # = electron .
```

环境变量：

| 变量 | 作用 |
|---|---|
| `DSH_DESKTOP_REPO` | deepseek-harness 检出路径；优先跑已构建的 `apps/cli/lib/bin.js`，否则回退源码入口（开发模式） |
| `DSH_DESKTOP_DSH_BIN` | 显式指定 dsh 可执行文件（覆盖 REPO；生产环境用 npm 装的 `dsh`） |
| `DSH_DESKTOP_CLOSE_TO_TRAY` | `0` 时关闭窗口直接退出，而非最小化到托盘 |
| `DSH_HOME` | 透传给 dsh 的 harness 主目录（默认 `~/.dsh`） |

## 打包

```sh
npm run dist          # electron-builder：Windows NSIS 安装包（release/）
```

`electron-builder.yml` 已配置 Windows/macOS/Linux 目标；`config/`、`plugins/desktop`、
`assets/` 作为 extraResources 随包分发，运行时从 `process.resourcesPath` 读取。

## 插件族：@dsh-desktop/desktop

位于 `plugins/desktop/`，纯 ESM、零运行时依赖，遵循 dsh 的 capability 三件套：

| 角色 | 入口 | 说明 |
|---|---|---|
| Service Definition | `src/seam.js` | `desktop` 服务契约：`notify` / `openMainWindow` / `quit`，`DESKTOP_SERVICE` 键 |
| Service Provider | `src/bridge.js` | 实现契约：连接壳的 loopback 监听（JSON lines），断线 2s 重连，未连接时请求降级丢弃 |
| Consumer | `src/notify.js` | 订阅 `session/event`，`turn/end` 完成时经 `ctx.desktop.notify` 弹原生通知 |
| Consumer | `src/usage.js` | 侧边栏余额：注册 `/api/dsh-desktop/balance` 路由（读 `llm-deepseek` 配置 + 余额接口），tapIndex 注入轮询小组件 |

组合方式：`config/desktop-overlay.yml` 是一个 `--patch` 覆盖层，只 `insert` 两个行，
不改动任何官方行。手动验证（不经过壳）：

```sh
# 起一个临时 JSON-lines 监听端做假壳，观察 ready/notify 帧
$env:DSH_DESKTOP_BRIDGE_HOST='127.0.0.1'
$env:DSH_DESKTOP_BRIDGE_PORT='43210'
dsh --profile web --patch config/desktop-overlay.yml --port 0
```

桥接协议（JSON lines，Provider→壳）：`ready` / `notify` / `openMainWindow` / `quit` /
`log`；壳→Provider 仅 `ping`。

## 设计说明与已知限制

- **为什么壳层极薄**：与官方架构笔记一致——"能力提供方分层让新应用零新包"；壳只是
  像 `apps/cli` 一样的应用装配层。托盘/通知是 OS 表面，只能由壳渲染，但**触发它们的
  逻辑**（何时通知、谁请求窗口）都在插件侧，壳只做翻译。
- **安全**：保持 loopback 单机运行。`dsh` 的 `/api` 信任围栏按设计拒绝非 loopback
  权威；桌面端不引入远程访问。
- **原生目录选择器**：官方 `directory-picker-native` 已覆盖（Windows COM 对话框），
  壳无需介入；后续可做 Tier C（IPC carrier）替换为 Electron 对话框。
- **已知限制**：
  - 退出时对 Windows 是 SIGTERM→超时→`taskkill /T /F`，非优雅停机；dsh 持久化
    的 JSONL 具备崩溃恢复（合成 `turn/end` 收尾），不会损坏数据。
  - 会话导出（`/api/session.export` ZIP）走 Electron 默认下载（保存对话框）。
  - 图标为脚本生成的占位图，正式发布前请替换 `assets/icon.png`。
  - Linux 上无托盘图标库时托盘不可用；`directory-picker-native` 需要 zenity/kdialog。

## 仓库结构

```
config/desktop-overlay.yml    --patch 覆盖层（挂载插件族）
plugins/desktop/              插件族（seam/bridge/notify + node:test 单测）
src/main/                     Electron 主进程（index/supervisor/profile/bridge-server/tray/notifications/dsh-command）
scripts/                      gen-icon / install-plugins / dev
assets/                       icon.png（生成）
```

## 测试

```sh
pnpm test     # 插件族单元测试（node:test，无浏览器）
```

## License

MIT

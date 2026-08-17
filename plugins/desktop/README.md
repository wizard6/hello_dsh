# @dsh-desktop/desktop

DeepSeek Harness 的**桌面 capability 插件族**：Service Definition / Service Provider /
Consumer 三件套，纯 ESM、零运行时依赖。装入 web profile 后，任何 dsh 插件都能调用
`ctx.desktop`，而桌面壳（Electron）只负责翻译与渲染 OS 表面。

## 角色

| 角色 | 文件 | 说明 |
|---|---|---|
| Definition | `src/seam.js` | `desktop` 服务契约 + `DESKTOP_SERVICE` 键 + `createNoopDesktop()` |
| Provider | `src/bridge.js` | 通过 loopback TCP（JSON lines）连接桌面壳；断线 2s 重连；未连接时请求降级丢弃 |
| Consumer | `src/notify.js` | 订阅 `session/event`，`turn/end`（`completed`）时经 `ctx.desktop.notify` 弹原生通知 |

## 服务契约（seam）

```ts
desktop.notify({ title: string, body?: string, tag?: string }): Promise<void>
desktop.openMainWindow(): Promise<void>
desktop.quit(): Promise<void>
```

- `notify` 在请求交给壳后即 resolve；展示失败永不 reject（壳负责 OS 交付）。
- `tag` 用于通知去重（OS 支持时同 tag 后到替换先到）。
- 未连接时（壳不在），请求降级为警告日志，不抛错——插件在无桌面壳的部署中不受影响。

## 桥接协议（Provider ↔ 壳）

每行一个 JSON 对象，Provider → 壳：

```jsonc
{"type":"ready","pid":1234,"hostVersion":"0.1.0-rc.5"}
{"type":"notify","title":"任务完成","body":"会话 s 第 1 轮回答已完成","tag":"turn-s-1"}
{"type":"openMainWindow"}
{"type":"quit"}
{"type":"log","level":"info","message":"..."}
```

壳 → Provider 仅 `{"type":"ping"}`（Provider 忽略）；未知帧仅告警，不致命。

## 组合

经 `--patch` 覆盖层挂载（见仓库根 `config/desktop-overlay.yml`），由桌面壳自动安装：

```sh
dsh plugin --profile web add <本目录>          # 幂等；壳首启自动执行
dsh --profile web --patch <overlay> --port 0    # 应用覆盖层
```

覆盖层要求环境变量 `DSH_DESKTOP_BRIDGE_HOST` / `DSH_DESKTOP_BRIDGE_PORT`
（壳自动注入）；没有壳而直接组合覆盖层会**加载期 fail loud**——这是刻意的：
误配在最早可解析处报错，而不是静默降级。

## 测试

```sh
node --test tests/
```

## 已知限制与延后事项

- 未连接时请求降级为丢弃（不排队）；后续可加有界队列在重连后补发。
- Provider 用 `process.env` 派生 host/port 的 overlay 表达式完成配置注入；若未来需要
  多实例/多壳共存，应改为显式 Config schema 校验。
- notify 消费者目前只覆盖 `turn/end` 完成；审批（interaction）通知、错误通知是自然
  的下一步，Consumer 可随时扩展（契约不变）。

## License

MIT

# patches/ — 自有修改（勿直接改官方检出的长期脏状态）

本目录属于 **wizard6/hello_dsh**（本仓库）。官方 [deepseek-harness](https://github.com/deepseek-ai/deepseek-harness) 检出应尽量保持干净，便于 `git pull`。

| 子目录 | 用途 |
|--------|------|
| `harness-overlay/` | 覆盖写入 sibling `deepseek-harness` 的文件树（路径与上游相同）。含 Windows profile junction、toolbox 命令/脚本库等自有改动 |
| `web-profile/` | 可选的 web profile 补丁层材料（说明见其 README） |

新增上游尚不存在的路径时：先把文件放进 `harness-overlay/` 对应位置，再 `npm run harness:capture`（脚本只同步 overlay 里已有的相对路径）。

## 日常流程

```text
MY_DSH/
  deepseek-harness/   ← 官方 origin，只 pull / 偶尔本地试改
  dsh-desktop/        ← 本仓库（桌面 + patches），push 到 wizard6/hello_dsh
```

1. **更新官方**：`npm run harness:pull`
2. **套上自有修改**：`npm run harness:apply`（pull 脚本末尾也会 apply）
3. **在 harness 里改完要留存**：`npm run harness:capture`（把改动拷回 `patches/harness-overlay/`）
4. **推自己的仓库**：在 `dsh-desktop` 里 `git push origin main`

不要把 `harness-overlay` 的内容直接 `git commit` 进官方 `deepseek-harness` 的 `master`，除非你在做正式上游 PR。

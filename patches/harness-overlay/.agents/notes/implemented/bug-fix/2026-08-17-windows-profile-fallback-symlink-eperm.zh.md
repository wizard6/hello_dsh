# Agent Note: 将 Windows profile 回退 junction 竞态中的 EPERM 视为已成功

Status: implemented

[English](2026-08-17-windows-profile-fallback-symlink-eperm.md) | 中文

## 问题

`healProfilesModuleFallback` 在 `$DSH_HOME/profiles/node_modules` 下为每个包维护一个 junction。多个 `dsh` 宿主（桌面壳与 `dsh web`、或两次桌面启动）会同时 heal 同一回退目录。Windows 上 `ensureSymlink` 用原始字符串比较 `readlinkSync` 与目标路径，斜杠或大小写差异会把本已正确的 junction 当成过期链接，每次启动都删掉重建，从而拉长写入窗口；落败的一方经常从 `symlinkSync` 收到 `EPERM`（不只是 `EEXIST`），桌面壳则显示 `dsh exited before printing its URL` 并带上 junction 的 errno。更早的 [unlink 笔记](2026-08-12-unlink-stale-profile-fallback-links.zh.md) 修的是 junction *删除* 原语，并不覆盖路径归一化等同，也不把 EPERM 当作落败即成功的信号。

## 决策

`ensureSymlink` 在创建与比较前把目标解析为绝对路径，把 `resolve(existing) === resolve(desired)` 视为链接已正确，在 `EEXIST` / `EPERM` / `EACCES` / `EBUSY` 上重试，并在 Windows 上当 Node 的 junction API 仍失败时回退到 `cmd /c mklink /J`。`healProfilesModuleFallback` 在上述重试之后对单条 Windows 链接竞态错误软跳过，使一个争用中的重解析点不能中止宿主启动；外来真实目录仍大声失败。桌面壳必须启动可发现的 deepseek-harness 检出（`DSH_DESKTOP_REPO`、打包的 `config/launch.json`、或旁路目录树），不得回落到 PATH 上可能尚未包含这些修复的全局 `dsh`。

## 考虑过的替代方案

**要求开启 Windows 开发人员模式 / 提权符号链接。** 目录 junction 本就不需要 SeCreateSymbolicLinkPrivilege；失败模式是竞态，不是缺特权。

**在 `$DSH_HOME` 下用锁文件串行化 heal。** 正确，但给每次冷启动加跨进程锁；归一化等同、mklink 回退与软跳过后，常见路径不再需要锁。

**只要已存在任意 junction 就跳过 heal。** 会让迁移后的安装继续指向已消失的检出。

## 后果

桌面与 CLI 冷启动在另一宿主同时 heal 同一回退目录时不再间歇失败。路径书写差异不再迫使每次启动 unlink+重建。打包桌面在存在 `launch.json` 或旁路 `deepseek-harness` 树时，即使直接双击 exe 仍使用本地检出。必要验证：`packages/boot/app-boot` 的 profile 单元测试（含 Windows 分隔符归一化幂等 heal）；桌面在未设置 `DSH_DESKTOP_REPO` 时仍能解析旁路或 `launch.json` 检出。

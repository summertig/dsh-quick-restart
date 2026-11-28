# Changelog

本文件记录 summer-quick-restart 的全部版本变更（遵循 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/) 约定）。

## [1.2.0] - 2026-11-28

### Added

- 有正在运行的会话任务才弹确认，无任务直接重启：`ctx.sessions.list` 快照 `running` 位判定；判定异常时保守弹确认，绝不误杀任务。

### Fixed

- client 半片 `inject` 数组补声明 `sessions`：缺声明运行时抛 `cannot get property "sessions" without inject`。

## [1.1.0] - 2026-11-28

### Changed

- 按钮从侧边栏底部迁到会话头右上角工具区（`conversation.session.header.utilities` 槽位）：`order: -20`，宿主原生最小占用是 forge-panel 的 `-8`，稳定排第一位。
- 图标换 Lucide `refresh-cw` 线性双弧箭头（stroke 2px 圆角，对齐 DSW 线性风格），悬停旋转一圈（`prefers-reduced-motion` 降级）。

### Fixed

- 弹层/覆盖层按槽位契约（"overlays must portal"）用 `createPortal` 挂 `document.body`，避开 header 区 overflow 裁剪。

## [1.0.0] - 2026-11-28

### Added

- 首个版本：会话侧边栏底部「重启 DSH」按钮。
- 孤儿脚本（detached + unref）完成「优雅退出 → 等完全退出 → 自动重开」；有活动任务时宿主自己弹任务中断确认框（90 秒宽限）。
- 状态文件传递 runId + 随机端口（web server `--port 0` 每次启动必变），重启后浏览器自动回连新地址；桌面内嵌窗口（`dsh-app:`）由 Electron 自动恢复。

# Changelog

本文件记录 dsh-quick-restart 的全部版本变更（遵循 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/) 约定）。

## [1.0.0] - 2026-12-04

首个公开发布版（`@summertig/dsh-quick-restart`）。前身 `summer-quick-restart` 为本机私有版，历史版本记录不随包公开。

### Added

- 会话头右上角工具区（`conversation.session.header.utilities` 槽位）一键「完全重启 DSH」按钮：完全退出 → 自动重开 → 浏览器自动回连新地址（web server 端口每次启动随机，回连必带）。
- 有正在运行的会话任务才弹确认（`ctx.sessions.list` 快照 `running` 位判定；判定异常保守弹确认，绝不误杀任务），无任务直接重启。
- 重启全程由孤儿脚本托管（detached + unref，宿主退出不影响收尾）：优雅退出（有活动任务时宿主弹中断确认框，留 90 秒宽限）→ 等完全退出 → `open` 重开 → 等新 runId 报平安 → 回连浏览器。
- desktop 内嵌窗口（`dsh-app:` 协议）跳过浏览器回连，窗口由 Electron 单实例自动恢复。
- 状态文件自愈：浏览器每次 GET state 刷新 runId/端口，重启脚本据此判定新会话就绪。

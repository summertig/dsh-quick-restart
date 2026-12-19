# Changelog

本文件记录 dsh-quick-restart 的全部版本变更（遵循 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/) 约定）。

## [1.0.7] - 2026-12-19

### Added

- 浏览器在场检测，混合用户重启不再丢浏览器：浏览器环境的前端每 60 秒心跳自报（`GET /state?client=browser`，加载即报）；宿主半片记录 `lastBrowserSeen`（state 文件新增 `browserSeenAt` 诊断字段），从桌面触发重启时若 5 分钟内浏览器在场，即使 `from=desktop` 也经 env 嘱托 restart.sh 带回浏览器回连——修复「桌面 App 点重启，同开的浏览器标签页被留在死地址」的混合场景缺口。纯桌面用户（从无浏览器访问）零打扰，行为不变。

## [1.0.6] - 2026-12-19

### Added

- 界面国际化：按钮提示、确认弹层、重启覆盖层与错误文案按浏览器语言自动切换（`zh*` → 中文，其余 → English），中文用户零变化，国际用户全英文。
- npm `description` 改双语（英文前置）；README 增加英文 Quick Start 与 Highlights（自动回连 / 任务保护 / 孤儿脚本 / 取消体验 / 路由加固）。

### Changed

- 宿主 403 拒绝提示改双语拼接（服务端无语言感知）。

## [1.0.5] - 2026-12-18

### Security

- 路由访问校验（回应市场扫描「HTTP 路由无访问检查」红线）：Host 头必须是回环地址（防 DNS rebinding）；带 Origin 的请求必须是本机源或宿主内嵌窗口源 `dsh-app://app`（与宿主自身对内部通道的 `headers.origin` 校验同款思路）——浏览器里打开的第三方网页无法再探测/调用本插件路由。不带 Origin 的本机客户端（curl、restart.sh、地址栏导航）不受影响；被拒请求 403 并写宿主日志。

### Changed

- `engines.dsh` 上界 `<0.3.0` → `<0.4.0`：DSH 0.3.0-rc 系实测可跑（rc.3 实机验证），0.3.0 正式版发布后依旧可装可用，不再被 incompatible-version 拦截。

### Docs

- README 增加版本/下载量徽章、「为什么选它」能力对比表与「安全」小节。

## [1.0.4] - 2026-12-13

### Added

- 「正在重启」转圈层新增「已在弹窗点了取消，返回」按钮：宿主任务中断确认框的「取消」无事件可监听、且与「确认框挂着未点」对前端完全同构（宿主均存活、runId 均未变），无法自动即时判定取消——点完宿主取消后可手动一击立即收层回到确认弹层（附中止说明），95 秒自动兜底保留给无人操作场景。

## [1.0.3] - 2026-12-13

### Fixed

- 用户在宿主任务中断确认框上点「取消」后，前端「正在重启」覆盖层永不消失（转圈卡死）：arm 成功后前端每 3 秒轮询 `GET /dsh-quick-restart/state`，与 restart.sh 的 90 秒退出宽限对齐（95 秒判定）——GET 失败=宿主退出中（正常）；runId 变化=新宿主就绪；95 秒内一直连通且 runId 未变=重启被取消，收起覆盖层、回到确认弹层并给出中止原因。
- `POST /restart` 响应补 `runId`（arm 时的宿主 runId），供前端区分「新宿主已就绪」与「本宿主仍在」。
- 覆盖层提示文案同步：「在任务中断弹窗上点取消则本次重启自动中止并恢复界面」。

## [1.0.2] - 2026-12-05

### Fixed

- client 半片 `__ModuleLoader__.load` 的 `id` 修正为包名 `@summertig/dsh-quick-restart`（原为 `@local/dsh-quick-restart` 本机 link 时代残留）：宿主按 bundle 包名匹配注册 id，不一致即不采用——npm 装法下宿主半片正常（路由/state 全通）但按钮不出现。本机 link 开发装法改为同名 link（README 更新），@local 伪 scope 装法废止。
- `index.js` restart.sh 兜底候选路径随包名同步为 `@summertig/dsh-quick-restart`。

## [1.0.1] - 2026-12-05

### Fixed

- bundle patch 的 `name` 由本机 link 名 `@local/dsh-quick-restart` 修正为包名 `@summertig/dsh-quick-restart`（npm 用户按 name 解析包，原写法挂载失败）。

## [1.0.0] - 2026-12-04

首个公开发布版（`@summertig/dsh-quick-restart`）。前身 `summer-quick-restart` 为本机私有版，历史版本记录不随包公开。

### Added

- 会话头右上角工具区（`conversation.session.header.utilities` 槽位）一键「完全重启 DSH」按钮：完全退出 → 自动重开 → 浏览器自动回连新地址（web server 端口每次启动随机，回连必带）。
- 有正在运行的会话任务才弹确认（`ctx.sessions.list` 快照 `running` 位判定；判定异常保守弹确认，绝不误杀任务），无任务直接重启。
- 重启全程由孤儿脚本托管（detached + unref，宿主退出不影响收尾）：优雅退出（有活动任务时宿主弹中断确认框，留 90 秒宽限）→ 等完全退出 → `open` 重开 → 等新 runId 报平安 → 回连浏览器。
- desktop 内嵌窗口（`dsh-app:` 协议）跳过浏览器回连，窗口由 Electron 单实例自动恢复。
- 状态文件自愈：浏览器每次 GET state 刷新 runId/端口，重启脚本据此判定新会话就绪。

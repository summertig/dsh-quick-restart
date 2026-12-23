# dsh-quick-restart · DSH 快速重启按钮

[![npm](https://img.shields.io/npm/v/@summertig/dsh-quick-restart.svg)](https://www.npmjs.com/package/@summertig/dsh-quick-restart)
[![npm downloads](https://img.shields.io/npm/dm/@summertig/dsh-quick-restart.svg)](https://www.npmjs.com/package/@summertig/dsh-quick-restart)
[![license](https://img.shields.io/npm/l/@summertig/dsh-quick-restart.svg)](./LICENSE)

DSH（DeepSeek Harness）会话头右上角的一键**完全重启**按钮：**完全退出 → 自动重新打开 → 自动把浏览器带回新地址**。改插件、改配置后需要重启生效时，不用再手动退出再打开。

One-click full restart for DeepSeek Harness: quit gracefully, relaunch, and bring the browser back to the new random port — straight from the session header.

## Quick Start (English)

**What**: a restart button in the session header that fully quits DSH, relaunches it, and brings your browser back to the new random port.

- **Auto-reconnect**: DSH's web port changes on every launch; the plugin waits for the new host to report ready and reopens the new URL — no manual port hunting after restart.
- **Task-safe**: checks live running state via the host; asks for confirmation only when a session task is running, and fails conservative (asks) rather than silently killing work.
- **Orphan-script hosted**: the restart is carried out by a detached process, so it completes cleanly even as the host quits; graceful quit with a 90s window.
- **Cancellation-friendly**: cancel on the host's task-interruption dialog and the UI recovers instead of spinning forever (polled detection + a manual "go back" button + 95s fallback).
- **Hardened routes** (1.0.5+): loopback Host/Origin allowlist, same idea as the host's own internal checks — third-party web pages cannot probe or call the restart endpoint.

**Install** (one line): `dsh plugin --profile desktop add @summertig/dsh-quick-restart` — replace `desktop` with your profile name, then restart DSH once. Manual install (for pinning an exact version): add `"@summertig/dsh-quick-restart": "^1.0.5"` to the `dependencies` of `~/.dsh/profiles/desktop/package.json` and append the name to `dsh.profile.bundles`, then `cd ~/.dsh/profiles/desktop && pnpm install`. UI language follows your browser (English / 中文).

## 功能背景

- **高频重启的现实痛点**：DSH 插件以 `pnpm link` 装进 profile，任何插件/配置改动都要「完全关闭再打开」才生效；改得勤的时候一天重启十几次，手动退出→打开→找回标签页非常磨人。
- **宿主没有任何暴露出来的重启通道**（asar 源码实证）：
  - `Restart App and Host` 菜单项只存在于 development 模式（`app.relaunch(); quitWithoutConfirmation()`），正式版没有；
  - Web UI 的 IPC 通道清单里没有 quit / relaunch 命令，重启逻辑全部锁在主进程内部。
- **重启后浏览器地址必变**：desktop host 以 `--port 0` 启动 web server，端口每次启动随机且无持久化——重启完浏览器还停在旧地址上，只能手动去桌面窗口找新端口。因此「重启」必须自带「把浏览器带回新地址」的回连闭环。
- **为什么做成独立插件而不是改宿主**：改 `app.asar` 会在下次升级时被整体覆盖；插件机制（host 半片 + client 半片）是被官方支持的扩展点，升级免疫。

## 为什么选它

「快速重启」是 DSH 社区的共性刚需——插件市场里同类按钮不止一家。本插件的不同之处：

| 能力 | 本插件 | 一般同类实现 |
| --- | --- | --- |
| 重启后浏览器回连新地址 | 有：等待新宿主报出 runId，从状态文件取新端口自动打开；桌面触发时若浏览器 5 分钟内访问过也一并带回（混合场景不丢标签页） | 无：只做退出重开，浏览器停在旧地址，重启完还得自己去桌面窗口找新端口 |
| 运行中任务保护 | 有：宿主 `sessions.list` 实时 running 位判定；判定异常时保守弹确认，绝不误杀 | 常见缺失：直接重启，运行中的工作被无提示中断 |
| 重启过程托管 | 孤儿进程（detached + unref）托管全流程：宿主退出不影响收尾，优雅退出留 90 秒宽限 | 依赖临时任务/父进程，宿主一退就没人收尾 |
| 重启被取消时的体验 | 取消即中止并恢复界面：轮询 state 判定 + 手动返回按钮 + 95 秒无人兜底 | 无此场景处理，覆盖层转圈卡死 |
| 平台 | macOS（AppleScript 优雅退出）+ **Windows**（taskkill 不带 /F 发 WM_CLOSE，同语义优雅退出）+ Linux（尽力而为）；重启脚本为跨平台 Node 单文件，系统命令一律绝对路径不依赖用户 PATH；CI 三平台矩阵守底 | 各家面向各自平台 |

其他同类实现可对照 [awesome-dsh-plugin 市场](https://awesome-dsh-plugin.com/)（ui 分类）自行比较。

## 安全

1.0.5 起路由带访问校验：Host 必须是回环地址、带 Origin 的请求必须是本机源或宿主内嵌窗口源（`dsh-app://app`，与宿主自身对内部通道的校验同款思路）。浏览器里打开的第三方网页无法再探测/调用本插件路由；本机脚本（`curl`、`restart.js`）不带 Origin，不受影响。被拒请求会写入 `~/.dsh/dsh-quick-restart-host.log` 便于诊断。

## 使用说明

### 按钮与交互

- **位置**：会话标题栏右侧工具区（`conversation.session.header.utilities` 槽位），排在第一位，线性刷新图标，悬停提示「完全重启 DSH」、图标旋转一圈；仅在打开会话时渲染（宿主槽位契约，scope 为 session）。
- **点击行为**：
  - 有正在运行的会话任务 → 弹确认层（说明任务会被中断），确认后才重启；
  - 没有运行中的任务 → **直接重启**，不多问一句；
  - 运行状态判定用 `ctx.sessions.list` 快照的 `running` 位（宿主 live running-state）；判定异常时保守弹确认，绝不误杀任务。
- **重启全程**：
  1. 覆盖层「DSH 正在重启…」铺满页面；
  2. 孤儿脚本（脱离进程组，宿主退出不影响它）执行：优雅退出（`osascript quit`；有活动任务时宿主自己会弹任务中断确认框，留 90 秒宽限）→ 轮询确认进程完全消失 → `open -a` 重新启动；
  3. 浏览器场景：等插件在新进程里报出新的 runId（端口每次启动必变），从状态文件取新端口自动打开新地址；桌面内嵌窗口（`dsh-app:` 协议）场景窗口由 Electron 单实例自动恢复，若浏览器 5 分钟内访问过（浏览器在场检测）也一并带回新地址。

### 安装（desktop profile）

**一键安装**：

```sh
dsh plugin --profile desktop add @summertig/dsh-quick-restart
```

（把 `desktop` 换成你实际使用的 profile 名；装完重启一次 DSH 生效。）

**手动安装（npm，适合精确 pin 版本）**：

1. `~/.dsh/profiles/desktop/package.json`：
   - dependencies 增加 `"@summertig/dsh-quick-restart": "^1.0.0"`；
   - `dsh.profile.bundles` 数组追加 `"@summertig/dsh-quick-restart"`；
2. `cd ~/.dsh/profiles/desktop && pnpm install`
3. 重启一次 DSH 生效。

**开发模式（pnpm link 本机源码）**：dependencies 写 `"@summertig/dsh-quick-restart": "link:<本仓库路径>"`、bundles 写 `"@summertig/dsh-quick-restart"`——**用同名 link，不要改名挂 @local 伪 scope**（bundle 名与 client 半片注册 id 必须一致，改名即断：宿主半片正常、按钮不出现）。其余同上。

### 手动等价操作（不依赖按钮）

```sh
zsh <本仓库路径>/restart.sh browser
```

### 诊断

- `~/.dsh/dsh-quick-restart-state.json`：本次会话 runId 与 Web 端口（脚本判定「新会话已就绪」的依据）
- `~/.dsh/dsh-quick-restart.log`：重启脚本全程日志
- `~/.dsh/dsh-quick-restart-host.log`：宿主半片日志（module loaded → apply → register ok → restart armed）

### 文件结构

| 文件 | 职责 |
| --- | --- |
| `index.js` | 宿主半片：维护状态文件（runId/端口），注册 `/dsh-quick-restart/*` 路由，POST 拉起孤儿脚本 |
| `client.js` | Web 半片：`conversation.session.header.utilities` 槽位注入按钮 + 确认弹层（portal）+ 重启覆盖层 + running 判定 |
| `restart.sh` | 孤儿脚本：quit → 等完全退出 → open 重开 → 等新 runId → 回连浏览器 |
| `cordis.patch.yml` | Cordis bundle patch：把本插件插进 profile 的插件清单 |

版本变更见 [CHANGELOG.md](./CHANGELOG.md)。

---

用得顺手？去 [GitHub 仓库](https://github.com/summertig/dsh-quick-restart) 点个 star，帮更多人发现它。 / Finding it useful? A star on [the GitHub repo](https://github.com/summertig/dsh-quick-restart) helps more people find it.

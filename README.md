# dsh-quick-restart · DSH 快速重启按钮

[![npm](https://img.shields.io/npm/v/@summertig/dsh-quick-restart.svg)](https://www.npmjs.com/package/@summertig/dsh-quick-restart)
[![npm downloads](https://img.shields.io/npm/dm/@summertig/dsh-quick-restart.svg)](https://www.npmjs.com/package/@summertig/dsh-quick-restart)
[![license](https://img.shields.io/npm/l/@summertig/dsh-quick-restart.svg)](./LICENSE)

DSH（DeepSeek Harness）会话头右上角的一键**完全重启**按钮：**优雅退出 → 自动重开 → 桌面窗口自动恢复**。改插件、改配置后需要重启生效时，不用再手动退出再打开；有任务在跑会先确认，绝不静默中断。支持 macOS 与 Windows 桌面端。

One-click full restart for DeepSeek Harness: quit gracefully, relaunch, and bring the browser back to the new random port — straight from the session header.

## Quick Start (English)

**What**: a restart button in the session header that fully quits DSH, relaunches it, and restores your desktop window — with task-safe confirmation before interrupting running work.

- **Task-safe**: checks live running state via the host; asks for confirmation only when a session task is running, and fails conservative (asks) rather than silently killing work.
- **Cross-platform**: macOS and Windows desktop app, one cross-platform Node script; CI runs the suite on both, with Windows command-level smoke tests on a real runner.
- **Orphan-script hosted**: the restart is carried out by a detached process, so it completes cleanly even as the host quits; graceful quit with a 90s window.
- **Cancellation-friendly**: after cancelling in the host dialog, use “go back” to dismiss the overlay. This stops UI polling only. The helper may still be waiting for exit.
- **Hardened routes** (1.0.5+): loopback Host/Origin allowlist, same idea as the host's own internal checks — third-party web pages cannot probe or call the restart endpoint.

**Install** (one line): `dsh plugin --profile desktop add @summertig/dsh-quick-restart` — replace `desktop` with your profile name, then restart DSH once. See the manual-install section below for pinning an exact version. UI language follows your browser (English / 中文).

## 为什么需要它

插件与配置的改动要**完全重启 DSH** 才生效，而宿主没有暴露重启通道、Web 端口每次启动随机。手动流程「退出 → 重开 → 找回浏览器地址」在频繁改动时一天要做十几遍——本插件把整套动作收进会话头的一个按钮。

## 为什么选它

| 能力 | 本插件 | 同类常见实现 |
| --- | --- | --- |
| 运行中任务保护 | ✅ 先确认再重启，判定异常时保守处理 | 常缺失：直接重启 |
| 重启过程托管 | ✅ 孤儿进程收尾，90 秒优雅退出宽限 | 依赖父进程，宿主退出即失联 |
| 取消体验 | 在宿主取消后，可手动返回 | 无处理 |
| 平台 | macOS / Windows 桌面端² | 多为单平台 |
| 浏览器回连（次要场景¹） | ✅ DSH 0.2.x 自动登录带回；0.3.0+ 不弹 401 空页、降级为通知 | ❌ 停留在旧地址 |

> ¹ 桌面 App 主用法是内嵌窗口（重启后 Electron 自动恢复，无需浏览器）；浏览器回连服务的是浏览器重度用户。DSH 0.3.0+ 宿主未向插件开放 token 入口（事件隔离），该场景暂不可用并如实声明，详见 CHANGELOG Known Issues。
> ² DSH 桌面端仅发行 macOS 与 Windows。macOS 为真机闭环验证；Windows 经 CI 真机命令级冒烟（taskkill 优雅退出 / tasklist 存活检测 / appPath 重启路径实调通过），完整闭环以真机用户反馈为准。代码中的 Linux 分支为尽力而为（DSH 无 Linux 桌面端，不作为支持宣称）。

其他同类实现可对照 [awesome-dsh-plugin 市场](https://awesome-dsh-plugin.com/)（ui 分类）自行比较。

## 安全

1.0.5 起路由带访问校验：Host 必须是回环地址、带 Origin 的请求必须是本机源或宿主内嵌窗口源（`dsh-app://app`，与宿主自身对内部通道的校验同款思路）。浏览器里打开的第三方网页无法再探测/调用本插件路由；本机脚本（`curl`、`restart.js`）不带 Origin，不受影响。被拒请求会写入 `~/.dsh/dsh-quick-restart-host.log` 便于诊断。

## 使用说明

### 按钮与交互

- **位置**：会话标题栏右侧工具区，悬停提示「完全重启 DSH」，仅在打开会话时渲染。
- **有任务正在运行** → 弹确认层，确认后才重启；**无任务** → 直接重启；判定异常时保守弹确认，绝不误杀。
- **重启全程**：覆盖层提示「DSH 正在重启…」，由脱离进程组的孤儿脚本完成——优雅退出（90 秒宽限）→ 等待完全退出 → 重新启动；桌面窗口由 Electron 单实例自动恢复，在宿主弹窗中取消后，可点“已在弹窗点了取消，返回”收起等待层，再关闭插件确认框。此操作仅停止界面等待，后台脚本可能仍在等待宿主退出。浏览器用户（次要场景）：DSH 0.2.x 自动登录带回新地址，0.3.0+ 暂不可用（见对比表脚注）。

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
node <本仓库路径>/restart.js browser   # 可选 browser / desktop
```

### 诊断

- `~/.dsh/dsh-quick-restart-state.json`：本次会话 runId 与 Web 端口（脚本判定「新会话已就绪」的依据）
- `~/.dsh/dsh-quick-restart.log`：重启脚本全程日志
- `~/.dsh/dsh-quick-restart-host.log`：宿主半片日志（module loaded → apply → register ok → restart armed）

### 文件结构

| 文件 | 职责 |
| --- | --- |
| `index.js` | 宿主半片：维护状态文件（runId/端口/入口 URL），注册 `/dsh-quick-restart/*` 路由，POST 拉起重启脚本 |
| `client.js` | Web 半片：注入会话头按钮 + 确认弹层 + 重启覆盖层 + running 判定 |
| `restart.js` | 跨平台重启脚本：quit → 等完全退出 → 重开 → 等新 runId → 回连浏览器（macOS / Windows 桌面端） |
| `test/` | 单元测试（`node --test test/`，CI 三平台矩阵跑） |
| `cordis.patch.yml` | Cordis bundle patch：把本插件插进 profile 的插件清单 |

版本变更见 [CHANGELOG.md](./CHANGELOG.md)。

---

用得顺手？去 [GitHub 仓库](https://github.com/summertig/dsh-quick-restart) 点个 star，帮更多人发现它。 / Finding it useful? A star on [the GitHub repo](https://github.com/summertig/dsh-quick-restart) helps more people find it.

# dsh-quick-restart · DSH 快速重启按钮

[![npm](https://img.shields.io/npm/v/@summertig/dsh-quick-restart.svg)](https://www.npmjs.com/package/@summertig/dsh-quick-restart)
[![npm downloads](https://img.shields.io/npm/dm/@summertig/dsh-quick-restart.svg)](https://www.npmjs.com/package/@summertig/dsh-quick-restart)
[![license](https://img.shields.io/npm/l/@summertig/dsh-quick-restart.svg)](./LICENSE)

在会话右上角重启 DeepSeek Harness。忙时可以预约，继续工作，随时撤销。适用于 macOS 和 Windows 桌面端。以下为 1.1.0 候选功能，npm 安装命令获取的是当前已发布版本。

**Restart now or when idle.** The host watches live sessions, pending work and background jobs. An idle reservation expires after 30 minutes without forcing a quit. If you cancel in the native dialog, choose **Stop relaunch** to revoke the helper. Browser sign-in and session navigation depend on host services.

## 有任务时怎么用

- **任务结束后重启**。查看活动会话与后台作业数量。等待期间可以继续工作，右上角显示待完成数量。连续空闲 5 秒后再次检查，30 分钟仍不满足条件就取消。预约后只显示右上角角标，悬停或用 Tab 聚焦可查看任务清单，每 3 秒更新一次。浮窗显示“预约剩余”，到期只取消预约，不会强制重启。任务清空后才显示“距重启约几秒”，出现新任务就继续等待，预约到期时间不变。清单显示会话标题、后台作业及各自状态。移开鼠标或按 Esc 收起，再点一次带角标的重启按钮即可撤销。预约和撤销成功都不弹窗。
- **立即重启**。可能中断任务，DSH 会按需进行系统确认。若无法可靠读取任务，插件禁用自动预约。默认 desktop 配置安装锁存在时禁止立即重启。
- **取消退出**。原生弹窗没有稳定的取消回调。在系统弹窗取消退出后，点击右上角带圆点的重启按钮即可撤销自动重开。收到撤销确认后圆点消失。桌面工作区恢复输入时插件也会请求撤销。已发送的系统退出请求不能收回。
- **重启结果**。等待系统确认、撤销成功和正常重启成功时不弹窗。新宿主注册插件后才确认就绪。重启失败、超时或撤销未确认时保留提醒。若工作区服务可用，尝试回到原会话，不会自动重发消息。外部浏览器只有在获得有效登录入口时才尝试打开。未登录时请从桌面进入。
- **断网**。等待提示不阻塞工作，状态不明时可重查。不要重复提交。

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

## 维护与诊断

- 开发前阅读仓库内 AGENTS.md 与 docs/maintenance.md。完整自动化检查运行 npm run check:release。
- 本地诊断日志位于 ~/.dsh/dsh-quick-restart-host.log 和 ~/.dsh/dsh-quick-restart.log。请勿分享可能含登录信息的 state 文件。
- 版本变更见 [CHANGELOG.md](./CHANGELOG.md)。

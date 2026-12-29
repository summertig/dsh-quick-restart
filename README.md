# DSH 快速重启 · 一键重启，任务无忧

[![npm](https://img.shields.io/npm/v/@summertig/dsh-quick-restart.svg)](https://www.npmjs.com/package/@summertig/dsh-quick-restart)
[![npm downloads](https://img.shields.io/npm/dm/@summertig/dsh-quick-restart.svg)](https://www.npmjs.com/package/@summertig/dsh-quick-restart)
[![license](https://img.shields.io/npm/l/@summertig/dsh-quick-restart.svg)](./LICENSE)

**改完插件，一键重启。任务没跑完，预约重启。变更没生效，看得见。**

在 DeepSeek Harness 会话右上角点一次，DSH 就能**优雅退出、自动重开**。独立进程负责等到桌面端完全退出后再启动，确认新宿主就绪后尝试回到原会话。使用浏览器时，若宿主提供可用的登录入口，插件还能自动回连新地址，省去查找端口的步骤。

另一个会话还在跑任务？选择 **任务结束后重启**，就可以继续工作。所有任务结束、连续空闲 5 秒并复查通过后，插件才会发起自动重启。

**预约 30 分钟内有效。到期只取消预约，不会强制退出，也不会打断仍在运行的任务。**

![悬停查看运行中、排队中和正在停止的任务，以及预约剩余时间](assets/market/tasks.png)

## 一个按钮，按当前任务状态选择

| 当前状态 | 你可以怎么做 |
| --- | --- |
| 空闲 | 点一次即可重启。退出前会再检查一次，避免刚开始的新任务被打断。悬停可确认当前没有任务。 |
| 有任务 | 先看哪些会话和后台作业还没结束，再选择预约、立即重启或取消。立即重启可能中断任务，DSH 会按需弹出系统确认框。 |
| 有待生效变更 | 升级或装卸插件后需要重启才生效时，按钮出现小圆点。悬停查看插件名、变更类型和前后版本。 |
| 已预约 | 右上角角标显示待完成数量。悬停或按 Tab 聚焦就能查看清单和预约剩余时间。再点一次即可撤销。 |
| 任务已清空 | 浮窗显示预计重启倒计时。期间来了新任务就继续等待，原预约到期时间不变。 |

![有任务时可以先看清单，再决定是否重启](assets/market/choices.png)

![升级或装卸插件后，需要重启才生效的变更单独提示](assets/market/changes.png)

![重启记录按阶段展示每次耗时与升级核对结果](assets/market/history.png)

以上为插件界面示例，使用模拟任务。支持 macOS 和 Windows 桌面端，界面提供中文和英文。

## 不用预约，也能查看任务与变更

- **悬停即看。** 鼠标悬停或按 Tab 聚焦右上角按钮，即可查看运行中、排队中和正在停止的跨会话任务，无需先预约。移开、失焦或按 Esc 收起，清单可滚动。
- **变更单独一行。** 插件安装、升级、卸载或启停需要重启才生效时，浮窗单独显示「N 项变更需要重启」，与任务数量分开，避免一个数字两种含义。已热生效或被撤销的变更不会重复提示。插件不会因为发现变更而自动重启。
- **可直接跳转。** 点击清单中的会话名即可回到该会话；跳转失败时停留在当前会话。
- **读取失败不装空闲。** 网络异常或服务未就绪时，浮窗显示「暂时无法读取任务」，不会误显示为空闲。

## 重启历史与诊断

- **最近 10 次重启记录。** 浮窗底部打开「重启记录」：分阶段展示每次的预约等待、退出、启动就绪与总耗时，缺失数据如实标注「未测得」；区分已就绪、已撤销、预约到期、退出超时、拉起失败和未收到回执。平均耗时只统计成功的可比记录，并注明样本数。
- **升级核对。** 重启完成后，插件会按新宿主实际加载的插件版本核对升级是否生效，结果附在历史条目里；未能核对的项目会明确标出。
- **复制诊断。** 需要排查时一键复制白名单字段（版本、平台、阶段、耗时、错误类别），不含会话内容、路径或凭据。

## 等待时可以继续工作

- **跨会话查看进度。** 同一宿主的多个窗口共享一次预约。清单每 3 秒更新，区分运行中、排队中和正在停止的工作，无需逐个打开会话。倒计时每秒更新。
- **正常操作不打扰。** 预约、撤销和重启成功时不弹出额外通知。退出超时、撤销未确认或重开失败时会提示。网络异常时可查看状态，插件不会自动重发重启请求。
- **尽量回到原会话。** 工作区服务可用时，插件会尝试打开重启前的会话，不会重发消息或重复执行任务。浏览器无法自动登录时，请从桌面端进入。

## 什么时候不会自动重启？

任务状态无法确认、检测到插件安装锁或仍有待处理的工作时，预约会继续等待，直到条件满足或预约到期。状态无法读取时不能新建预约。插件不强杀 DSH。

若你在系统确认框中取消了退出，回到会话后点击右上角带圆点的按钮即可请求撤销自动重开。若无法确认撤销，插件会提示你查看状态。恢复在桌面工作区输入时也会请求撤销。此操作只能阻止自动重开，无法收回已经发送的系统退出请求。

## 变更提醒的覆盖边界

待生效变更来自 DSH 插件管理器的官方回执（安装、升级、卸载、启停）。以下情形不产生提示：插件配置内容的修改（宿主未提供公开信号）、在插件管理器之外手工编辑 profile 文件、以及变更被更高优先级层覆盖或被撤销。发现变更不会触发任何自动重启。

## 安装

在 DSH 插件市场搜索 `@summertig/dsh-quick-restart`，或在终端运行

```sh
dsh plugin --profile desktop add @summertig/dsh-quick-restart
```

使用其他配置时，将 `desktop` 换成对应的配置名。首次安装后完整退出并重新打开 DSH，在会话右上角找到重启按钮。变更提醒、免预约任务清单与重启历史需要 **1.2.0 或更高版本**。

## Quick restart for DeepSeek Harness

Restart DeepSeek Harness from the session header. A separate helper waits for DSH to quit gracefully, then reopens the desktop app. Browser reconnection depends on the host providing a usable sign-in URL. If work is still running, choose **Restart when idle** to let work finish. Hover over the badge to see active sessions, queued work and background jobs without scheduling anything. Pending plugin changes appear on their own line with a dot on the button; restarts never start automatically. Click again to cancel. The schedule requires five continuous idle seconds and a final check. It expires after 30 minutes without forcing a quit. After relaunch, the plugin tries to return to your session and verifies whether pending plugin updates actually loaded. A read-only history keeps the last 10 restarts with per-stage timings and one-click diagnostics. Available on macOS and Windows in English and Chinese.

## 本机访问与权限

查询任务、重启、撤销、历史与自检均接入 DSH 官方 Connection 路由，仅允许宿主认可的所有者会话访问。插件还会检查请求中的目标地址和来源（Host 和 Origin）。浏览器登录失效时，请重新登录并刷新页面。升级后请完整重启 DSH，刷新此前打开的浏览器标签页。旧版独立接口已移除，缺少官方准入服务时不会降级开放访问。

## 维护与诊断

- 开发前阅读仓库内 AGENTS.md 与 docs/maintenance.md。完整自动化检查运行 npm run check:release。
- 本地诊断日志位于 ~/.dsh/dsh-quick-restart-host.log 和 ~/.dsh/dsh-quick-restart.log。请勿分享可能含登录信息的 state 文件。
- 版本变更见 [CHANGELOG.md](./CHANGELOG.md)。

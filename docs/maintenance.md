# 快速重启维护与交接

## 版本与接手

1.1.0 为待批准候选。以 git rev-parse HEAD、git status -sb、npm view @summertig/dsh-quick-restart version 和本机实际加载路径判断环境。分支名称、package.json 版本及软链接均不能证明已上线。工作区通过 link 使用主分支时，另开 worktree 开发，勿切换运行中的源码。候选分支采用 release/版本号，获批前不打 v 标签。

## 关键行为与代码位置

- client.js 使用 sessions.list 快照显示会话名称，以 retainedBy.mainView 识别原会话。运行中显示操作选择，空闲走 idle 二次检查。发送请求前加锁，单次请求 5 秒超时。网络错误后只查询状态，不重发 POST。每 3 秒查询一次，空闲时省略任务列表。预约成功只显示角标。悬停或聚焦时从同一份状态生成清单，queued 标识排队会话，backgroundJobs 仅返回所属会话 ID 和状态。禁止返回作业命令、输出或日志。标题从客户端快照读取。验收时检查新任务加入、作业停止、断网隐藏旧清单、滚动、Esc 收起和空闲复查，悬停不得触发操作。预约浮窗以宿主 serverNow 校正本地时钟，deadline 仅表示预约剩余有效期，必须说明到期只取消预约。只有宿主提供有效的 idleCheckAt 且当前空闲才显示预计重启时间，出现新任务恢复显示预约剩余时间。仅浮窗打开时每秒本地刷新，计时归零不得由客户端发起重启。再次点击带角标的按钮按用户看到的操作 ID 撤销，清除角标。网络失败时必须提示未确认，不能误发新的重启。
- index.js 经 ctx.connection.fetch.register 注册 GET /api/dsh-quick-restart/state 和 POST /restart、/cancel（后两个路径同前缀）。state 仅返回 runId、任务摘要及操作，不返回登录 URL 和可执行文件路径。restart 必须带当前 runId、mode、client，sessionId 可选。idle 只在空闲时接受，wait 预约，now 为用户明确要求的立即重启。cancel 必须带本次操作 id。旧客户端缺少协议字段时拒绝，升级后请刷新旧页面。
- operations.js 参考 DSH 0.3.0-rc.5 桌面宿主的退出检查。读取 agents.list() 的 running、inbox.nextTurn 和 nextStep，以及 jobs.list() 和各会话作业的 running、stopping。预约每秒重查，新增任务、状态未知、默认 desktop profile 的 package.json.lock 和采样长间隔会重置空闲计时。连续空闲 5 秒后再确认一次，30 分钟到期作废。服务不兼容时不自动派发。定时提醒等额外确认仍由 DSH 负责。其他 profile 的安装锁未覆盖。
- 同一宿主一个操作，重复请求返回原操作。预约仅存在宿主内存，插件卸载时撤销。派发后宿主与分离进程竞争同一操作的 .permit 文件。撤销和最终重开前各自尝试删除，只有一个能成功。已经发给系统的退出请求无法撤回。原生弹窗没有稳定的取消回调，能识别的取消信号直接中止，否则在桌面恢复工作区输入时请求撤销，亦可点击右上角带圆点的按钮按操作 ID 撤销自动重开。等待退出、正常就绪及撤销成功时不得显示右下角提示。验收时核对原会话恢复、超时、浏览器回连失败和撤销失败提醒。未得到撤销回执不能承诺停止。退出窗口最长 90 秒。
- restart.js 调用系统优雅退出，确认进程消失再拉起。独立助手最多等 60 秒，以新 runId 和插件路由就绪为准，窗口是否已渲染不在判据内。凭据只用于本地登录交接；无可用登录入口时提示从桌面进入。receipt 不存 token，客户端读取最近 5 分钟且匹配当前 runId 的结果。uiWorkspace 可用、原会话存在时尝试打开，不发送消息。浏览器登录、宿主就绪和会话恢复是独立结果。

## 官方路由准入

- 必须注入 connection，使用 DSH 共享 /api 下的精确 Fetch 路由。DSH 0.2.2 的共享 HTTP 入口调用 connection.admit，0.3.0 通过宿主认证后分派。两代 Connection 均检查调用方的 owner 身份，桌面 IPC 也走共享分派。插件仅在准入之后追加 Host 和 Origin 检查，不接收或转存请求凭据。
- 禁止重新挂载独立 webServer 路由或在准入失败后重试旧地址。没有 Connection Fetch 时停止加载。401 重新登录，403 核对本机所有者身份。升级时完整重启并刷新旧页面。
- npm run check:release 打包后自动运行 npm run check:connection。用同一份 tgz 与官方 @deepseek-ai/dsh-client-connection 的 0.2.2-rc.3、0.2.2-rc.5、0.3.0-rc.1、0.3.0-rc.5 分别安装。验证未登录、非所有者、错误方法、旧路径、桌面所有者和浏览器预约撤销。测试替代登录凭据提供方和桌面传输，不替代真实桌面退出和浏览器登录验收。
- 实机核对宿主日志出现 connection.fetch /api/dsh-quick-restart。用有任务的会话检查预约、清单和撤销。若出现拒绝，检查当前 DSH 登录与版本，不放宽接口。

## 自动化验收

在仓库根目录执行，Node 20 或以上。

```sh
git status -sb
git rev-parse HEAD
npm run check:release
node scripts/verify-release.mjs .release/dsh-quick-restart-1.1.0.tgz
```

版本变化时同步替换文件名。检查完整输出，禁止用 tail 或 grep 丢弃失败状态或打包清单。test/restart.test.mjs 覆盖平台命令、回连及异常，test/operations.test.mjs 覆盖预约和撤销竞态，test/client.test.mjs 模拟客户端网络、状态和按钮。scripts/verify-release.mjs 生成带摘要的实际包，安装到空白 npm 工程，隔离主目录并校验声明路径。scripts/smoke-installed.mjs 调用安装包注册的真实 handler，截获 spawn 核对启动参数，另起 Node 子进程运行已安装的 supervise，注入退出和拉起替身，最后删除临时安装的 restart.js 验证拒绝。客户端测试也从安装包重新加载。不得在真实主目录直接运行冒烟脚本。

## 宿主验收清单

在可中断的独立测试环境操作，记录系统、DSH 版本、安装来源和实际加载路径。未做的项目写“未测”，严禁影响日常会话。

| 场景 | 通过条件 |
| --- | --- |
| 空闲、运行、排队、后台作业、任务不可读 | 空闲可直接重启，其他情况不得静默退出，忙碌时显示摘要与选项 |
| 连续空闲前又来任务、安装中、休眠唤醒、超时 | 重新计时或放弃，不强制退出 |
| 两窗口同时点击、断网和恢复 | 一个助手，界面可操作，恢复后不重发 |
| 预约后切换会话、撤销再正常退出 | 预约跨会话有效，撤销成功后旧助手不拉起 |
| 原生弹窗取消、明确撤销、继续输入 | 不再显示插件二次确认，核对撤销回执，随后正常退出不重开 |
| 重开成功、启动失败、未出现新 runId | 只在新宿主就绪后提示完成；尝试返回原会话，不重放任务 |
| 缺少登录入口和浏览器打开失败 | 不暴露凭据，不误报浏览器登录成功 |

## 发布与回退

记录包名、候选提交、完整文件清单、摘要、CI 运行号、平台结果、未测项和回退版本。1.1.0 回退基线为 1.0.10。先取得用户明确批准；再按上级工作区统一发布规范核对当前提交和三平台 CI、全量测试、隔离安装及摘要，发布同一个包。若入口重打包，必须在上传前核对审批摘要，摘要变化立即停止。发布后检查 npm latest，重新下载并复验，关联同一提交的正式标签。切回旧版或调整 dist-tag 需单独授权。回退前撤销尚未完成的预约并等待助手结束。

## 历史回归

2026-12-05 两次出现本地包名残留，分别造成 patch 和客户端注册失败。2026-12-23 在 2bf458f 将 restart.sh 改为 restart.js 时遗漏了 files 和 exports。开发机加载过旧安装和源码 link，预演过滤掉清单，两个版本的 macOS CI 未获得运行器。1.0.8 和 1.0.9 都缺脚本。1.0.10 用真实包安装测试恢复。后续每次故障都须留下能在错误版本失败、修复后通过的自动化测试。


## 2026-12-26 同名助手故障

macOS 以 ELECTRON_RUN_AS_NODE 启动桌面可执行文件时，ps 仍显示 DeepSeek Harness。旧助手检查进程名时把自己算入，桌面已经退出也会等满 90 秒。手工从独立 Node 运行脚本不会复现。只用模拟 dshAlive 的成功用例会漏检。

- macOS 使用 Resources/runtime/primary-runtime/dependencies/node/bin/node。runtime/bin/node 是依赖环境变量的包装脚本，不能替代独立运行时。主进程必须是宿主的父进程且可执行文件路径一致。发出 NSRunningApplication.terminate 正常退出请求，保留系统任务确认。不能调用强制退出或把关窗口当退出。
- macOS 定向检查原 PID、可执行文件路径和进程状态。其他同名进程不阻止重开。无定向信息时，进程列表过滤助手自己的 PID 和已退出进程。检查失败不能直接当作已退出。
- 每次跨平台改造都应实际运行打包产物，以同名独立测试进程验证目标选择，再在获准的真实桌面点击按钮复验。日志须依次出现请求退出、原进程消失、请求拉起和新 runId 就绪。仅有 restart begin 或新窗口出现不足以验收。记录 helper 路径和目标 PID，禁止记录登录参数。

## 市场展示与本地开发

- 市场列表的中英文描述来自 awesome-dsh-plugin/awesome-dsh-plugin 的 `data/plugins/summertig__dsh-quick-restart.yml`。发布后按上游规则单独提交条目，保留原有权限说明。仅更新 npm 简介不会覆盖市场卡片。
- 市场截图由仓库根目录 `screenshots.json` 指定。用实际安装包渲染，示例数据不得包含真实会话。改动时同步核对 README 相对路径、package.json 的 files 与最终压缩包，避免断图。
- 需要固定版本时，desktop profile 的 dependencies 使用准确版本号，并在 dsh.profile.bundles 中登记同名包。开发调试可用同名 link 指向源码，不能改为 @local 别名。安装后完整重启。发布验收必须改用实际 tgz 隔离安装。

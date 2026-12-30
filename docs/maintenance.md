# 快速重启维护与交接

## 版本与接手

1.2.0 为待批准候选（npm 现行 latest 为 1.1.0，回退基线 1.0.10）。以 git rev-parse HEAD、git status -sb、npm view @summertig/dsh-quick-restart version 和本机实际加载路径判断环境。分支名称、package.json 版本及软链接均不能证明已上线。工作区通过 link 使用主分支时，另开 worktree 开发，勿切换运行中的源码。候选分支采用 release/版本号，获批前不打 v 标签。

## 关键行为与代码位置

- client.js 使用 sessions.list 快照显示会话名称，以 retainedBy.mainView 识别原会话。运行中显示操作选择，空闲走 idle 二次检查。发送请求前加锁，单次请求 5 秒超时。网络错误后只查询状态，不重发 POST。每 3 秒查询一次，空闲时省略任务列表。预约成功只显示角标。悬停或聚焦时从同一份状态生成清单，queued 标识排队会话，backgroundJobs 仅返回所属会话 ID 和状态。禁止返回作业命令、输出或日志。标题从客户端快照读取。验收时检查新任务加入、作业停止、断网隐藏旧清单、滚动、Esc 收起和空闲复查，悬停不得触发操作。预约浮窗以宿主 serverNow 校正本地时钟，deadline 仅表示预约剩余有效期，必须说明到期只取消预约。只有宿主提供有效的 idleCheckAt 且当前空闲才显示预计重启时间，出现新任务恢复显示预约剩余时间。仅浮窗打开时每秒本地刷新，计时归零不得由客户端发起重启。再次点击带角标的按钮按用户看到的操作 ID 撤销，清除角标。网络失败时必须提示未确认，不能误发新的重启。
  1.2.0：悬停/Tab 聚焦在任何状态（不只预约）都展开浮窗；打开立即读一次全量 state（expanded 期间轮询不带 brief），收起后恢复 brief；浮窗分任务视图与历史视图（view 状态），Esc 在历史视图先返回任务视图；任务行 sessionId 可解析时可点击前往会话（uiWorkspace.openSession，失败保留当前会话）；未预约且有可靠待生效变更时按钮显示 qr-dot 圆点，变更与任务分行渲染；历史/自检按需请求（/history、/selfcheck、/history-clear），复制诊断按字段白名单拼装 JSON。
- index.js 经 ctx.connection.fetch.register 注册 GET /api/dsh-quick-restart/state 和 POST /restart、/cancel、/history-clear、GET /history、/selfcheck（同前缀）。state 仅返回 runId、任务摘要、待生效变更与操作，不返回登录 URL 和可执行文件路径。restart 必须带当前 runId、mode、client，sessionId 可选。idle 只在空闲时接受，wait 预约，now 为用户明确要求的立即重启。cancel 必须带本次操作 id。旧客户端缺少协议字段时拒绝，升级后请刷新旧页面。
  1.2.0：apply 时注入可选 profileContext（profile 名与 runtimeVersion）与 pluginManager；监听公开事件 plugin-manager/operation（0.2.2-rc.3 起三版本一致，emit 无 thisArg 不受事件过滤），回执 restart-required 记待生效、applied/overridden/failed/cancelled 清除、unknown 标暂无法确认；state 文件新增 changes/profile/pluginVersion/runtimeVersion 白名单字段，供重启后核对；activate 时读旧 state 的 changes 经 listBundles({names}) 逐项核对（verified/stale/unverified），核对仅执行一次，结果并入 5 分钟内回执对应的历史条目；coordinator 增加 record 回调把宿主侧终态（撤销/到期/失败）写进历史；installLockPath 按当前 profile 取锁（未知时回退 desktop，1.1.0 行为）。
- changes.js 纯逻辑模块：classifyOperation（事件 → 分类）、createChangesTracker（按 target 合并、baseline 推断 from 版本）、verifyChanges/splitVerification（重启后核对三态）。新增文件必须进 package.json 的 files 与 exports（1.0.8/1.0.9 历史事故的回归点）。
- history.js 历史存储：~/.dsh/dsh-quick-restart-history.json 按 profile 键隔离，保留最近 10 条，按 id 浅合并（显式 null 覆盖旧值，后写回执为权威）；写入走 operations.save 原子写，损坏/只读/超限一律静默失败不阻塞主流程；sanitizeEntry 只留白名单字段；timingsOf 分阶段耗时（缺阶段为 null，UI 显示未测得，预约等待不计入重启耗时）；summarize 仅统计 phase ready 且 totalMs 可测的记录。
- operations.js 参考 DSH 0.3.0-rc.5 桌面宿主的退出检查。读取 agents.list() 的 running、inbox.nextTurn 和 nextStep，以及 jobs.list() 和各会话作业的 running、stopping。预约每秒重查，新增任务、状态未知、安装锁和采样长间隔会重置空闲计时。连续空闲 5 秒后再确认一次，30 分钟到期作废。服务不兼容时不自动派发。定时提醒等额外确认仍由 DSH 负责。1.2.0：dispatch 记录 armedAt（预约等待终点）；coordinator 接受 record 回调，在 terminal() 时以白名单快照通知（历史写失败被吞）。
- restart.js 调用系统优雅退出，确认进程消失再拉起。独立助手最多等 60 秒，以新 runId 和插件路由就绪为准，窗口是否已渲染不在判据内。凭据只用于本地登录交接；无可用登录入口时提示从桌面进入。receipt 不存 token，客户端读取最近 5 分钟且匹配当前 runId 的结果。uiWorkspace 可用、原会话存在时尝试打开，不发送消息。浏览器登录、宿主就绪和会话恢复是独立结果。1.2.0：run() 经 opts.marks 收集 quitDoneAt/launchAt/readyAt（注入对象，返回值形状不变）；supervise 把回执与 marks upsert 进历史（profile 取 opts.profile 或 env DSH_QUICK_RESTART_PROFILE，宿主 arm 时经 env 传递）；marks 中 undefined 键不覆盖已有值。
- 同一宿主一个操作，重复请求返回原操作。预约仅存在宿主内存，插件卸载时撤销。派发后宿主与分离进程竞争同一操作的 .permit 文件。撤销和最终重开前各自尝试删除，只有一个能成功。已经发给系统的退出请求无法撤回。原生弹窗没有稳定的取消回调，能识别的取消信号直接中止，否则在桌面恢复工作区输入时请求撤销，亦可点击右上角带圆点的按钮按操作 ID 撤销自动重开。等待退出、正常就绪及撤销成功时不得显示右下角提示。验收时核对原会话恢复、超时、浏览器回连失败和撤销失败提醒。未得到撤销回执不能承诺停止。退出窗口最长 90 秒。

## 官方路由准入

- 必须注入 connection，使用 DSH 共享 /api 下的精确 Fetch 路由。DSH 0.2.2 的共享 HTTP 入口调用 connection.admit，0.3.0 通过宿主认证后分派。两代 Connection 均检查调用方的 owner 身份，桌面 IPC 也走共享分派。插件仅在准入之后追加 Host 和 Origin 检查，不接收或转存请求凭据。
- 禁止重新挂载独立 webServer 路由或在准入失败后重试旧地址。没有 Connection Fetch 时停止加载。401 重新登录，403 核对本机所有者身份。升级时完整重启并刷新旧页面。
- npm run check:release 打包后自动运行 npm run check:connection。用同一份 tgz 与官方 @deepseek-ai/dsh-client-connection 的 0.2.2-rc.3、0.2.2-rc.5、0.3.0-rc.1、0.3.0-rc.5 分别安装。验证未登录、非所有者、错误方法、旧路径、桌面所有者和浏览器预约撤销（1.2.0 起含 history/selfcheck 新路由的准入与白名单）。测试替代登录凭据提供方和桌面传输，不替代真实桌面退出和浏览器登录验收。
- 实机核对宿主日志出现 connection.fetch /api/dsh-quick-restart。用有任务的会话检查预约、清单和撤销。若出现拒绝，检查当前 DSH 登录与版本，不放宽接口。
- 公开能力依据（2026-12-29 核实，写进 1.2.0 验收报告）：plugin-manager/operation 与 plugin-manager/changed 事件、application 值域（applied/restart-required/overridden/failed/cancelled）、profileContext（name/dir/runtimeVersion）在 0.2.2-rc.3、0.3.0-rc.5 的 npm 包源码与 0.4.0-rc.1 asar 内一致；cordis 4.1/4.2/4.3 的 emit 无 thisArg 时不过滤监听器（跨插件可收）。配置内容变更无公开跨插件信号，属声明覆盖边界。

## 自动化验收

在仓库根目录执行，Node 20 或以上。

```sh
git status -sb
git rev-parse HEAD
npm run check:release
node scripts/verify-release.mjs .release/dsh-quick-restart-1.2.0.tgz
```

版本变化时同步替换文件名。检查完整输出，禁止用 tail 或 grep 丢弃失败状态或打包清单。test/restart.test.mjs 覆盖平台命令、回连及异常，test/operations.test.mjs 覆盖预约、撤销竞态与终态历史记录，test/changes.test.mjs 覆盖事件分类、合并与重启后核对三态，test/history.test.mjs 覆盖历史合并、容量、损坏与只读，test/client.test.mjs 模拟客户端网络、状态、按钮、悬停浮窗、历史视图与诊断复制。scripts/verify-release.mjs 生成带摘要的实际包，安装到空白 npm 工程，隔离主目录并校验声明路径。scripts/smoke-installed.mjs 调用安装包注册的真实 handler，截获 spawn 核对启动参数，另起 Node 子进程运行已安装的 supervise，注入退出和拉起替身，验证历史落盘、变更事件、自检白名单、移走 restart.js 与 history.js 的失败路径，最后删除临时安装。客户端测试也从安装包重新加载。不得在真实主目录直接运行冒烟脚本（2026-12-29 开发期曾因未隔离 HOME 覆盖真实 state 文件，已按真实宿主进程信息恢复——任何宿主侧验证必须以隔离 HOME 运行）。

**改 client.js 的任何交互行为时必须跑 UI harness（2026-12-30 mini 实机事故后新增纪律）**：mock 测试只验证逻辑，看不见真实布局重排、事件派发与指针轨迹；空数据形态（新装机器）是 UI 缺陷重灾区，必须覆盖。执行：

```sh
node scripts/ui-harness/setup.mjs          # 拉取 React UMD（已 gitignore）
cd 仓库根 && python3 -m http.server 4173 &  # 静态服务根必须是仓库根（shot.html 以 ../../ 引用 client.js）
# 浏览器打开 http://127.0.0.1:4173/scripts/ui-harness/shot.html?scene=empty&selftest=1
# 以及 scene=changes、scene=history；页面标题 SELFTEST-PASS 才算过。
```

自检覆盖：hover 打开、点击「重启记录」切换视图后浮窗在重排间隙存活（mouseleave 悬空 250ms）、移回后长期保留、返回任务、失焦关闭。改动悬停/浮窗/视图切换逻辑而未跑此自检的提交不得发布（1.2.3 曾因 mock 盲区带着 mini 实机一触即溃的缺陷进入候选）。

## 宿主验收清单

在可中断的独立测试环境操作，记录系统、DSH 版本、安装来源和实际加载路径。未做的项目写“未测”，严禁影响日常会话。

| 场景 | 通过条件 |
| --- | --- |
| 空闲、运行、排队、后台作业、任务不可读 | 空闲可直接重启，其他情况不得静默退出，忙碌时显示摘要与选项；不可读时浮窗明示，不得显示成空闲 |
| 悬停/Tab 查看与前往会话 | 免预约可展开清单，Esc 收起，会话行跳转后仍停留原会话（跳转失败时） |
| 插件安装/升级/启停回执 | 仅 restart-required 提示；applied 后浮窗撤下；升级重启后核对结果显示在历史条目 |
| 连续空闲前又来任务、安装中、休眠唤醒、超时 | 重新计时或放弃，不强制退出 |
| 两窗口同时点击、断网和恢复 | 一个助手，界面可操作，恢复后不重发 |
| 预约后切换会话、撤销再正常退出 | 预约跨会话有效，撤销成功后旧助手不拉起 |
| 原生弹窗取消、明确撤销、继续输入 | 不再显示插件二次确认，核对撤销回执，随后正常退出不重开 |
| 重开成功、启动失败、未出现新 runId | 只在新宿主就绪后提示完成；尝试返回原会话，不重放任务；各阶段耗时入历史 |
| 缺少登录入口和浏览器打开失败 | 不暴露凭据，不误报浏览器登录成功 |
| 历史与自检 | 历史按 profile 隔离且可清空；诊断复制仅含白名单字段 |

## 发布与回退

记录包名、候选提交、完整文件清单、摘要、CI 运行号、平台结果、未测项和回退版本。1.2.0 回退基线为 1.1.0（再往前 1.0.10）。先取得用户明确批准；再按上级工作区统一发布规范核对当前提交和三平台 CI、全量测试、隔离安装及摘要，发布同一个包。若入口重打包，必须在上传前核对审批摘要，摘要变化立即停止。发布后检查 npm latest，重新下载并复验，关联同一提交的正式标签。切回旧版或调整 dist-tag 需单独授权。回退前撤销尚未完成的预约并等待助手结束。1.2.0 起回退到 1.1.0 时，~/.dsh/dsh-quick-restart-history.json 留在原地无害（1.1.0 不读它），可手动删除。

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

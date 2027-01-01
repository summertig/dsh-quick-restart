# Changelog

本文件记录 dsh-quick-restart 的全部版本变更（遵循 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/) 约定）。

## [1.2.5]

### 修复插件管理页中文显示

- `locale/zh-CN.json` 改名为 `locale/zh.json`：DSH 客户端解析插件元信息时按小写语言键匹配（界面中文的语言 id 为 `zh`，键名由 locale 文件名生成），`zh-CN` 键永远命中不了，1.2.3 起中文环境在插件面板回落显示 en.json 英文标题与描述。官方插件（如 dsh-context）均使用 `zh.json` 命名。
- `package.json` 的 `files` 与 `exports` 同步改为 `locale/zh.json`。
- 无行为与接口变更；英文环境显示不变。

## [1.2.4]

### 市场截图重制

- `changes.png` 与 `history.png` 重制为与前两张同风格的主体特写构图（简洁背景 + 会话头条 + 放大浮窗主体），替换 1.2.1 引入的整窗场景版；仍为模拟数据、1280x708。摆拍 harness 同步支持特写构图，交互自检不受影响。
- 无代码与行为变更。

## [1.2.3]

### 插件管理页显示名

- 新增包内 `locale/en.json` 与 `locale/zh-CN.json`（`meta.title`/`meta.description`）并列入 `files` 与 `exports`。此前缺少本地化字典，DSH 插件列表回落显示完整包名 `@summertig/dsh-quick-restart`；本版本起中文环境显示「快速重启」、英文环境显示「Quick Restart」，与官方插件一致。

### 浮窗稳定性（实机反馈修复）

- 打开「重启记录」或返回任务视图时，浮窗不再因内容重排后指针短暂悬空而被收起：切换视图会先清掉挂起的关闭定时器并锁定浮窗最小高度（指针停留处保持可交互）。
- 鼠标离开的收起宽限由 160 毫秒放宽到 300 毫秒，跨过按钮与浮窗间 8px 间隙的慢速移动不再误关浮窗。已加回归用例（模拟点击切换后指针悬空 250 毫秒浮窗仍在）。

- 无行为与接口变更。

## [1.2.2]

### 修复

- 1.2.1 的 `screenshots.json` 列出四张市场截图，但 `files` 清单漏列新增的 `changes.png` 与 `history.png`，发布的包内实际只有两张（另两处引用 404）。本版本把两张新图补进 `files`，包内为完整四张；发布校验器同步新增「screenshots.json 引用的文件必须在包内」的强制断言，防止同类漏配再次上线。

## [1.2.1]

### 市场素材

- 市场截图由两张增至四张：新增「待生效变更浮窗」（小圆点、变更与任务分行、前后版本、前往会话）与「重启记录」（分阶段耗时、变更核对、平均样本、复制诊断）。截图为插件界面示例，使用模拟数据，规格与既有截图一致（1280x708）。
- 无代码与行为变更；`screenshots.json` 同步列为四张。（发布缺陷：`files` 清单漏列两张新图，包内实际只有两张，见 1.2.2。）

## [1.2.0]

### 待生效变更提醒

- 宿主侧监听 DSH 公开事件 `plugin-manager/operation`（0.2.2-rc.3 起三版本语义一致），仅在插件安装、升级、卸载、启停操作的回执明确为 `restart-required` 时记为「需要重启」；`applied` 热生效、`overridden` 被覆盖、`failed`/`cancelled` 无变更均不提示，事件异常逃逸标「暂时无法确认」。
- 同一插件的重复事件按目标合并，一次更新不会计成多项；升级类变更附带可核实的前后版本（前版本尽力取运行基线，不可核实时如实显示未知）。
- 未预约时右上角按钮出现小圆点；浮窗内变更与任务分行显示，避免同一数字两种含义。检测到变更不会自动发起重启。
- 重启后新宿主按 `pluginManager.listBundles` 实际加载状态逐项核对（手动重启同样在下次启动时核对）：已生效、仍旧、未能核对三种结果分别呈现，核对失败不虚报成功；核对结果并入本次重启的历史条目。
- 覆盖边界：DSH 对「插件配置内容变更」无公开的跨插件信号，本版本不追踪配置内容；CLI 或手工编辑 profile 文件触发的变更不经插件管理器，事件不广播（宿主限制），此时不做提示。首次启用建立空基线，不把存量插件列为新增。

### 悬停查看任务清单（无需预约）

- 右上角按钮悬停或 Tab 聚焦即展开跨会话任务清单：运行中、排队中、正在停止的会话与后台作业，移开、失焦或 Esc 收起，允许移入浮窗滚动；触屏与键盘访问不会意外触发重启。
- 打开浮窗立即读取一次全量状态，展开期间沿用 3 秒刷新，收起后恢复轻量查询；在途请求共享，旧响应不覆盖较新结果；断网或服务未就绪时显示「暂时无法读取任务」，不会显示成空闲。
- 会话行提供「前往会话」跳转（宿主 `uiWorkspace.openSession`），失败时保留当前会话；缺标题使用安全占位名，无可信时间戳不显示耗时。

### 重启历史与诊断

- 浮窗新增「重启记录」入口：最近 10 次重启的只读详情，按操作 ID 合并、按 profile 隔离，跨进程原子写入，历史损坏、只读或空间不足均不阻塞重启主流程；支持一键清空。
- 每条记录区分已就绪、已确认撤销、预约到期、退出超时、拉起失败、未收到回执，分阶段展示预约等待、退出、启动就绪与总耗时（缺失字段显示「未测得」，预约等待不计入重启耗时）；平均耗时仅统计可比的成功记录并给出样本数。
- 自检覆盖助手文件、官方权限服务、任务状态、安装锁与最近回执，附简明下一步建议；「复制诊断」仅由用户主动触发，按字段白名单输出版本、平台、阶段、耗时与错误类别，不含会话标题、命令、路径、凭据或原始日志。

### 兼容与安全

- 新增路由 `GET /history`、`GET /selfcheck`、`POST /history-clear` 与既有路由一样走官方 Connection Fetch 所有者准入与本机来源检查；历史与自检仅按需读取，不进入轮询。
- 保留 1.1.0 全部行为：连续空闲 5 秒复查、预约 30 分钟到期取消、安装期间保护、90 秒退出等待、新宿主确认、多窗口共享操作与撤销匹配操作 ID；正常成功不增加右下角通知。
- 新增模块 `changes.js`、`history.js`（已列入 files 与 exports）；四版本 Connection（0.2.2-rc.3 / 0.2.2-rc.5 / 0.3.0-rc.1 / 0.3.0-rc.5）兼容矩阵与真实 tgz 隔离安装验证全部通过。

## [1.1.0]

### 访问控制

- 查询任务、重启与撤销统一接入 DSH 官方 Connection 路由，仅对所有者会话开放。移除旧版独立 HTTP 路由，保留本机来源检查。登录失效或权限不足时给出明确提示。
- 升级后完整退出再打开 DSH，并刷新旧浏览器标签页。

### 任务结束后重启

- 有任务时可查看清单，选择立即重启或预约。预约期间继续工作，连续空闲 5 秒并复查通过后才重启。30 分钟到期只取消预约，不会强制退出。
- 在右上角悬停查看运行中、排队中和正在停止的任务。预约剩余时间与预计重启倒计时分开显示，再点一次即可撤销。
- 同一宿主的多个窗口共享预约。正常等待、撤销成功和重启成功不再弹出额外提示。取消系统退出后，可用右上角按钮撤销自动重开。

### 退出与恢复

- 修复 macOS 上重启助手被误认为桌面主进程、导致退出等待超时的问题。核对进程和应用路径后正常退出，再打开原应用。
- 新宿主就绪后尝试回到原会话。网络异常不自动重发重启请求，缺少可用登录入口时避免打开无法登录的浏览器页面。

## [1.0.10] - 2026-12-25

### Fixed

- 修复 1.0.8、1.0.9 的 npm 安装包缺少 restart.js，导致点击重启后提示“重启脚本缺失”的问题。同步更新脚本导出路径和诊断日志。
- 发布前从实际 tgz 独立安装并验证重启接口、子进程参数和脚本缺失时的错误处理。浏览器回连行为沿用 1.0.9。

## [1.0.9] - 2026-12-23

### Added

- **回连自动登录（DSH 0.2.x 现役版本，真机验证）**：DSH 0.2.3-alpha 起 Web GUI 带 launch token 鉴权，浏览器裸地址 401。宿主半片按官方 web-app printUrl 同款姿势运行时注入 `connection` 服务（`ctx.inject(['connection'], cb)`；直接 `ctx.get` 被 provider-fiber-active 严格判定挡住，probe 实证），回调内 `connection.authenticatedUrl(origin)` 直取带本进程 token 的完整入口 URL，落盘状态文件 `entryUrl` 字段；restart.js 回连优先使用，缺失退回裸端口 URL。验证：0.2.2-rc.1 宿主真机，entryUrl 获取与落盘全程实证；回连链路由 23 项单测覆盖。
- **可观测性**：`fetchEntryUrl` 全分支 trace（服务缺失/方法异常/emit 抛出/entries 为空/连接方法返回异常），host log 任一失败形态可定位；附隔离探针（emit 各 thisArg 变体与服务 symbol dump），用于 0.3.x 桌面宿主死因诊断。

### Known Issues（如实声明）

- **DSH 0.3.0+ 桌面宿主上浏览器自动登录暂不可用**：0.3.0 移除了 `connection.authenticatedUrl`（v0.2.2-rc.2 迁移），官方唯一公开途径变为 `webserver/entry-url` 事件——经官方升级指南第 6 条确认普通监听器受 `webServer` isolation 过滤，跨 bundle 插件主动 emit 实测（web/desktop 一致）0 entries；desktop 且无 loader 服务、启动广播早于 token 行注册，广播自身空转。0.3.0 桌面场景回退为裸地址（浏览器将见到宿主 401 鉴权页，可从页面粘贴 token URL 或配对），桌面内嵌窗口不受影响（`dsh-app://` 免 token）。已计划向官方提 issue 请求跨 bundle 通道。

### Changed

- 单测 24 项：新增 `selectEntryUrl` 纯函数（带 token entry 选择）与 entryUrl 回连分支。

## [1.0.8] - 2026-12-23

### Added

- **回连自动登录（DSH 0.3.0 token 鉴权适配）**：DSH 0.3.0 起 Web GUI 带 launch token 鉴权——token 每次进程启动随机、签名 cookie 绑定 `host:port`，端口随机变化后旧 cookie 必失效，裸地址回连 401 unauthorized。宿主半片监听 `webserver/entry-url` 事件截获带本进程 token 的完整入口 URL（事件在全部插件加载完成后 emit，晚于本监听注册，时序安全），写入状态文件 `entryUrl` 字段；restart.js 回连优先用 entryUrl，缺失（老 DSH / 事件未达）退回裸端口 URL，行为同 1.0.7。真机发现：1.0.7 的裸地址回连在 DSH 0.3.0 宿主上必然 unauthorized，本修复使回连闭环在新版宿主上重新成立。

- **Windows 与 Linux 支持**：restart.sh（zsh/macOS 专属）重写为跨平台 restart.js——宿主半片改以 `ELECTRON_RUN_AS_NODE` 模式经 `process.execPath` 拉起脚本，一份逻辑三平台跑。Windows 动作：不带 `/F` 的 `taskkill` 优雅退出（向 GUI 发 WM_CLOSE，与 macOS osascript quit 同语义，有任务确认弹窗时不误杀、轮询超时后放弃）、`tasklist` 存活检测、启动优先取状态文件 `appPath`（宿主 activate 时写入的 `process.execPath`，App 装在任意盘符都找得到）、electron-builder 惯例候选路径兜底、`cmd start` 开浏览器；Linux：`pkill`/`ps`/`xdg-open` 尽力而为。命令一律绝对路径（System32 等），不依赖用户 PATH。relaunch 前剔除继承的 `ELECTRON_RUN_AS_NODE`（防 App 以纯 node 模式启动无 GUI）。通知仅 macOS 保留（osascript），win/linux 降级为日志。
- 单元测试 20 项（`node --test test/`）：三平台命令构造、状态文件读写、relaunch 目标解析（appPath 优先/候选兜底）、run() 全流程七分支（主线回连/desktop 不回连/混合回连/退出失败/超时不杀/relaunch 失败/新会话超时）、访问校验与浏览器在场纯函数。
- GitHub Actions CI（`.github/workflows/ci.yml`）：windows / macos / ubuntu 三平台矩阵跑单测，Windows 额外真机冒烟（真实执行 tasklist / taskkill / cmd start 验证参数被系统接受）；Windows 无 DSH 桌面 App 的全链路闭环由 CI 冒烟 + 单测分支覆盖兜底，后续以真实用户反馈校准。
- 状态文件新增 `appPath` 字段（宿主可执行文件路径，供重启脚本 relaunch 与诊断）。

### Changed

- 宿主半片 `POST /restart` 拉起方式：`/bin/zsh restart.sh` → `process.execPath restart.js`（detached + unref 语义不变；env 最小集按平台补 `SystemRoot`）。
- 市场文案收整（README + npm description）：「功能背景」开发论证段压缩为三行「为什么需要它」；对比表格子短语化（✅/❌ 记号，每格一句以内）；「按钮与交互」删除 UI 微观描述与实现细节，保留行为语义；修正残留的 restart.sh 引用（1.0.8 已改 restart.js）。

### 修复动机

同类插件里 `dsh-restart`/`dsh-restart-now` 等已覆盖 Windows 用户，本插件此前仅 macOS——周下载已居同类第一，Windows 是最后一个明显短板。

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

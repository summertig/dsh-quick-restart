/* dsh-quick-restart · 宿主半片
 *
 * 职责：
 *   1. activate 时把本次会话的 runId / Web 端口写进 ~/.dsh/dsh-quick-restart-state.json，
 *      供重启脚本在 DSH 完全重启后辨认“新会话已就绪”并拿到新端口（端口每次启动随机）。
 *   2. HTTP 路由 /dsh-quick-restart/*：
 *      GET  state            返回当前会话信息（并自愈式补写状态文件）
 *      POST restart          拉起包内 restart.js 作为脱离进程组的孤儿进程（detached + unref），
 *                            脚本负责“优雅退出 → 等完全退出 → 重新打开 → 浏览器回连新地址”。
 *
 * 访问控制（1.0.5 起）：路由带 Origin/Host 白名单校验——浏览器里打开的第三方网页无法再
 *   探测/调用本插件路由（Origin 跨源请求必带且不可伪造）；与宿主自身对内部通道的
 *   `headers.origin !== "dsh-app://app"` 校验同款思路。本机脚本（curl 等）不带 Origin，不受影响。
 *
 * 约束（同 summer-req-board）：link: 安装运行时无法 import @deepseek-ai/*，一律 ctx.get(...)
 * 懒取；服务缺失时降级并在响应里如实说明，绝不抛未捕获异常。 */
import { spawn } from 'node:child_process'
import { appendFileSync, existsSync, statSync, writeFileSync, mkdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const PREFIX = '/dsh-quick-restart'
const APP_NAME = 'DeepSeek Harness'
const STATE_FILE = join(homedir(), '.dsh', 'dsh-quick-restart-state.json')
const LOG_FILE = join(homedir(), '.dsh', 'dsh-quick-restart-host.log')

/* 每次宿主进程启动必变（pid + 时刻），重启脚本据此判定新会话就绪 */
const RUN_ID = `${process.pid}-${Date.now()}`

/* ---------- 浏览器在场检测（1.0.7 起） ----------
 *
 * 场景：混合用户（桌面 App 工作中 + 浏览器同时开着 DSH 页面）从桌面点重启——
 * 旧版判定 from=desktop 即跳过浏览器回连，浏览器标签页被留在死地址上。
 * 机制：浏览器环境的 client 半片每 60 秒心跳一次 GET /state?client=browser 自报在场；
 * 宿主半片记录 lastBrowserSeen，arm 重启时若 5 分钟内浏览器在场，即使 from=desktop
 * 也经 env 嘱托 restart.js 带回浏览器回连。纯桌面用户（从无浏览器访问）零打扰。 */
let lastBrowserSeen = 0

/* DSH 0.3.0 起浏览器 GUI 带 token 鉴权：launch token 每次进程启动随机，签名 cookie 绑定
 * host:port（authority）——端口随机变化后旧 cookie 必失效，回连必须带新进程的 token。
 * 拿 token URL 的公开通道是 "webserver/entry-url" 事件：token 插件监听并向 entries push
 * 带 launch token 的完整 URL。desktop host 无 loader 服务，web-app 的启动广播在自身
 * apply 内同步 emit（早于本插件加载，收听不到）；但该事件可同步重入触发（宿主
 * remote-connection 的 tokenLoginUrl 即此用法）——本插件 apply 时 token 插件必已就绪，
 * 主动 emit 一次即可取到；广播事件仍保留监听作补充（幂等）。 */
let entryUrl = ''

/* connection 服务经运行时注入后由 apply 的 inject 回调存到这里（0.2.x 专用通道）。 */
let ctxInjectedConnection = null

/* token 登录三态（writeState 落盘，restart.js 据此决定回连行为）：
 *   'legacy' 初始；connection 注入且拿到带 token URL → 'ok'；
 *   connection 注入但无 authenticatedUrl（DSH 0.3.0+ 移除）→ 'unavailable'。 */
let tokenLogin = 'legacy'

/** 从 entries 里选带 token 的入口 URL（纯函数，导出供单测）。 */
export function selectEntryUrl(entries) {
  if (!Array.isArray(entries)) return ''
  const hit = entries.find((e) => e && typeof e.url === 'string' && e.url.includes('token='))
  return hit ? hit.url : ''
}

/** 主动获取带 launch token 的入口 URL。按宿主版本逐条探测官方公开途径：
 *  ① 0.2.2 / 0.2.3（Connection 时代）：connection.authenticatedUrl(baseUrl) 服务方法
 *     ——服务调用无事件隔离，跨 fiber 可用（v0.2.2 源码 authenticatedUrl 实证）；
 *  ② 0.3.0+（Token 时代，Connection 移除了该方法）：webserver/entry-url 事件重入
 *     emit——同 fiber 有效；跨 fiber 受 webServer isolation 影响（desktop 实测 0 entries，
 *     死因由 probeIsolation 落 trace）。
 *  全分支打 trace，任何失败形态可在 host log 定位。 */
function fetchEntryUrl(ctx) {
  const ws = svcOf(ctx, 'webServer')
  if (!ws) {
    trace('entry url unavailable', 'webServer-service-missing')
    return ''
  }
  let origin = ''
  try {
    origin = ws.getOrigin()
  } catch (e) {
    trace('entry url unavailable', `getOrigin threw: ${String((e && e.message) || e)}`)
    return ''
  }
  /* ① 0.2.x：运行时注入 connection 服务直取（官方 web-app 同款姿势：回调 ctx 暴露服务，
   *    绕开 ctx.get 的 provider-fiber-active 严格判定——probe 实证直接 get 返回 undefined）。
   *    0.3.0 的 connection 服务仍存在但 authenticatedUrl 已移除（v0.2.2-rc.2 迁移），
   *    typeof 探测自然跳过，落到 ② 事件路径。 */
  const conn = ctxInjectedConnection
  if (!probed) {
    probed = true
    trace('probe connection', `injected=${conn ? Object.prototype.toString.call(conn).slice(8, -1) : String(conn)} hasMethod=${typeof conn?.authenticatedUrl}`)
  }
  if (conn && typeof conn.authenticatedUrl === 'function') {
    try {
      const url = conn.authenticatedUrl(origin)
      if (typeof url === 'string' && url.includes('token=')) {
        tokenLogin = 'ok'
        trace('entry url fetched', `via connection.authenticatedUrl (${url.replace(/token=[^&]+/, 'token=***')})`)
        return url
      }
      trace('entry url unavailable', `connection.authenticatedUrl returned no-token url: ${url}`)
    } catch (e) {
      trace('entry url unavailable', `connection.authenticatedUrl threw: ${String((e && e.message) || e)}`)
    }
  } else if (ctxInjectedConnection) {
    /* connection 服务已注入但没有 authenticatedUrl：DSH 0.3.0+ 移除了该方法——
     * 裸地址回连必 401，restart.js 依 tokenLogin=unavailable 跳过弹浏览器 */
    tokenLogin = 'unavailable'
  }
  /* ② 0.3.x：entry-url 事件重入 emit */
  if (typeof ctx.emit !== 'function') {
    trace('entry url unavailable', 'ctx.emit-not-a-function')
    return ''
  }
  try {
    const entries = []
    ctx.emit(ws, 'webserver/entry-url', origin, entries)
    const url = selectEntryUrl(entries)
    if (url) {
      trace('entry url fetched', `via re-entrant emit (${url.replace(/token=[^&]+/, 'token=***')})`)
      return url
    }
    probeIsolation(ctx, ws, origin)
    trace('entry url unavailable', `emit delivered ${entries.length} entries, none carries a token`)
    return ''
  } catch (e) {
    trace('entry url unavailable', `emit threw: ${String((e && e.message) || e)}`)
    return ''
  }
}

let probed = false
function probeIsolation(ctx, ws, origin) {
  if (probed) return
  probed = true
  try {
    const syms = [
      ...Object.getOwnPropertySymbols(ws).map(String),
      ...Object.getOwnPropertySymbols(Object.getPrototypeOf(ws)).map(String),
    ].join(',')
    trace('probe ws symbols', syms.slice(0, 240))
    const e1 = []
    ctx.emit(ctx, 'webserver/entry-url', origin, e1)
    trace('probe emit(thisArg=ctx)', `${e1.length} entries`)
    const e2 = []
    ctx.emit(e2, 'webserver/entry-url', origin, e2)
    trace('probe emit(thisArg=plain-array)', `${e2.length} entries`)
    if (ctx.events && typeof ctx.events.emit === 'function') {
      const e3 = []
      ctx.events.emit(ws, 'webserver/entry-url', origin, e3)
      trace('probe events.emit(thisArg=ws)', `${e3.length} entries`)
      const rootSym = Object.getOwnPropertySymbols(ctx).find((s) => String(s).includes('root'))
      if (rootSym) {
        const e4 = []
        ctx.events.emit(ctx[rootSym], 'webserver/entry-url', origin, e4)
        trace('probe events.emit(thisArg=root)', `${e4.length} entries`)
      }
    }
  } catch (e) {
    trace('probe threw', String((e && e.message) || e))
  }
}

export const BROWSER_SEEN_WINDOW_MS = 300_000

/* 纯函数：浏览器近期是否在场（导出供离线单测）。 */
export function browserRecentlySeen(lastSeen, now = Date.now(), windowMs = BROWSER_SEEN_WINDOW_MS) {
  return Number.isFinite(lastSeen) && lastSeen > 0 && now - lastSeen >= 0 && now - lastSeen < windowMs
}

function trace(tag, detail) {
  try {
    try {
      if (statSync(LOG_FILE).size > 200_000) writeFileSync(LOG_FILE, '')
    } catch { /* 文件尚不存在 */ }
    mkdirSync(dirname(LOG_FILE), { recursive: true })
    appendFileSync(LOG_FILE, `${new Date().toISOString()} [${tag}] ${detail ?? ''}\n`)
  } catch { /* 日志失败不影响功能 */ }
}
trace('module loaded', `runId=${RUN_ID} pid=${process.pid}`)

function json(res, status, payload) {
  try {
    res.statusCode = status
    res.setHeader('Content-Type', 'application/json; charset=utf-8')
    res.setHeader('Cache-Control', 'no-store')
    res.end(JSON.stringify(payload))
  } catch { /* 已发送 */ }
}

function readJsonBody(req, maxBytes = 20000) {
  return new Promise((resolveBody, reject) => {
    let size = 0
    const chunks = []
    req.on('data', (c) => {
      size += c.length
      if (size > maxBytes) { reject(new Error('请求体过大')); req.destroy(); return }
      chunks.push(c)
    })
    req.on('end', () => {
      try { resolveBody(chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {}) }
      catch { resolveBody({}) }
    })
    req.on('error', reject)
  })
}

function svcOf(ctx, n) {
  try { if (ctx[n] && typeof ctx[n] === 'object') return ctx[n] } catch { /* 忽略 */ }
  try { return typeof ctx.get === 'function' ? ctx.get(n) : undefined } catch { return undefined }
}

/* ---------- 访问校验（1.0.5 起） ----------
 *
 * 信任模型：Web 端口只监听本机回环、但端口可被本机进程探测，浏览器里打开的第三方网页
 * 可借跨源请求触达（GET state 探测 / POST restart 骚扰式重启）。防护原则：
 *   1. Host 头 hostname 必须是回环地址（127.0.0.1 / localhost / [::1]）—— 防公网域名
 *      经 DNS rebinding 指到本机后以浏览器同源身份通行；
 *   2. 带 Origin 的请求，Origin 必须是本机回环地址上的源，或宿主内嵌窗口源
 *      `dsh-app://app`（宿主自身对内部通道用的就是这个判定）；
 *   3. 不带 Origin 的请求（curl / restart 脚本 / 地址栏导航 / 同源 GET fetch）全部放行
 *      ——跨源 POST 在浏览器侧强制带 Origin，无 Origin 的 POST 只可能来自非浏览器客户端。
 * 被拒请求写宿主日志便于诊断误拦。导出纯函数以便离线单测。 */

const LOCAL_HOSTNAMES = new Set(['127.0.0.1', 'localhost', '[::1]', '::1'])

function hostnameOf(hostHeader) {
  const value = String(hostHeader || '').trim().toLowerCase()
  if (!value) return ''
  /* [::1]:57101 形态先剥离端口再保留方括号；127.0.0.1:57101 直接剥端口 */
  const bracket = value.match(/^\[(.+)\](?::\d+)?$/)
  if (bracket) return `[${bracket[1]}]`
  return value.replace(/:\d+$/, '')
}

function isLocalOrigin(origin) {
  if (origin === 'dsh-app://app') return true
  try {
    const u = new URL(origin)
    return LOCAL_HOSTNAMES.has(u.hostname.toLowerCase()) || LOCAL_HOSTNAMES.has(`[${u.hostname.toLowerCase()}]`)
  } catch { return false }
}

/* 返回 null 表示可信；返回字符串为拒绝原因。headers 为 Node 惯例的小写键。 */
export function requestTrustCheck(headers = {}) {
  const hostName = hostnameOf(headers.host)
  if (hostName && !LOCAL_HOSTNAMES.has(hostName)) return `host 不在回环白名单：${headers.host}`
  const origin = String(headers.origin || '').trim()
  if (origin && !isLocalOrigin(origin)) return `origin 不在回环白名单：${origin}`
  return null
}

/* 写状态文件：runId 必写；port 尽力而为（webServer 未监听时为空，GET state 会自愈补写）。
 * entryUrl 每次 writeState 都尝试刷新（apply 时取一次 + GET state 心跳自愈重取，幂等；
 * 老 DSH 无 token 插件时为空，回连退回裸端口 URL）。 */
function writeState(ctx) {
  const ws = svcOf(ctx, 'webServer')
  const port = Number.isSafeInteger(ws?.port) ? ws.port : ''
  const fetched = fetchEntryUrl(ctx)
  if (fetched) entryUrl = fetched
  const record = {
    app: APP_NAME,
    runId: RUN_ID,
    pid: process.pid,
    /* 宿主可执行文件绝对路径（Windows 重启脚本据此 relaunch，用户装在任意盘符都找得到） */
    appPath: process.execPath || null,
    port: port === '' ? null : port,
    protocol: ws?.protocol || 'http',
    startedAt: new Date().toISOString(),
    browserSeenAt: lastBrowserSeen > 0 ? new Date(lastBrowserSeen).toISOString() : null,
    /* 带本进程 launch token 的完整入口 URL（entry-url 事件到达后非空；老 DSH 无此事件则为空，
     * restart.js 退回裸端口 URL——同 1.0.7 行为） */
    entryUrl: entryUrl || null,
    /* token 登录三态（restart.js 据此决定弹不弹浏览器）：
     *   ok          已拿到带 token 入口（0.2.x connection 通道）——弹开自动登录；
     *   unavailable 宿主有 token 鉴权但插件层拿不到入口（DSH 0.3.0+ 事件隔离）——裸地址必
     *              401，弹开纯打扰，restart.js 不弹、仅通知；
     *   legacy      老宿主无 token 鉴权（无 connection 服务）——裸地址直接进，保留 1.0.7 行为。 */
    tokenLogin,
  }
  try {
    mkdirSync(dirname(STATE_FILE), { recursive: true })
    writeFileSync(STATE_FILE, JSON.stringify(record, null, 2))
    trace('state written', `runId=${RUN_ID} port=${record.port ?? 'n/a'}`)
    return record
  } catch (e) {
    trace('state write failed', String((e && e.message) || e))
    return record
  }
}

/* 包内 restart.js 的定位：import.meta.url 在 ESM 下通常已是真实路径；再兜底 profile
 * 安装位置（pnpm link 目标），与 summer-req-board 的目录兜底策略一致。 */
function scriptCandidates() {
  const here = dirname(fileURLToPath(import.meta.url))
  return [
    join(here, 'restart.js'),
    join(homedir(), '.dsh', 'profiles', 'desktop', 'node_modules', '@summertig', 'dsh-quick-restart', 'restart.js'),
  ]
}

function armRestart(ctx, from) {
  const script = scriptCandidates().find((p) => existsSync(p))
  if (!script) {
    trace('arm failed', `restart.js 不存在，候选=${scriptCandidates().join(';')}`)
    return { ok: false, reason: `重启脚本缺失（已尝试 ${scriptCandidates().length} 个候选路径）` }
  }
  const reconnectBrowser = from === 'browser' || browserRecentlySeen(lastBrowserSeen)
  try {
    /* 1.0.8 起重启脚本为跨平台 Node 脚本：宿主是 Electron，须以 ELECTRON_RUN_AS_NODE
     * 让 process.execPath 表现为纯 node 解释器；不依赖 /bin/zsh（Windows 没有）。
     * env 给最小集：HOME（win 也会被自动补 USERPROFILE 逻辑用不到，脚本自己兜底）、
     * SystemRoot（win spawn 系统命令必需）、自定义两个嘱托变量。 */
    const child = spawn(process.execPath, [script, from], {
      cwd: homedir(),
      detached: true,
      stdio: 'ignore',
      env: {
        ELECTRON_RUN_AS_NODE: '1',
        HOME: process.env.HOME || homedir(),
        ...(process.platform === 'win32' ? { SystemRoot: process.env.SystemRoot || 'C:\\Windows' } : {}),
        DSH_QUICK_RESTART_FROM: from,
        DSH_QUICK_RESTART_RECONNECT: reconnectBrowser ? '1' : '0',
      },
    })
    child.unref()
    trace('restart armed', `from=${from} reconnectBrowser=${reconnectBrowser} lastBrowserSeen=${lastBrowserSeen || 'never'} script=${script} orphanPid=${child.pid} runId=${RUN_ID}`)
    return { ok: true, from, script, runId: RUN_ID, reconnectBrowser }
  } catch (e) {
    trace('arm failed', String((e && e.message) || e))
    return { ok: false, reason: String((e && e.message) || e) }
  }
}

export const name = 'dsh-quick-restart'
/* Cordis 宿主语义：声明后宿主保证 webServer 就绪才调用 apply（media-desk / summer-req-board 同款）。 */
export const inject = ['webServer']

export function apply(ctx) {
  const start = () => {
    if (typeof ctx.webServer?.register !== 'function') {
      trace('routes skipped', 'webServer.register 不可用')
      return
    }
    writeState(ctx)
    /* 0.2.x 官方姿势：运行时注入 connection 服务（web-app printUrl 同款）。
     * 服务注入回调同步/异步皆可——最终 entryUrl 落盘，restart 轮询窗口内可见。 */
    try {
      ctx.inject(['connection'], (cctx) => {
        const conn = cctx?.connection ?? null
        ctxInjectedConnection = conn
        trace('connection injected', `hasAuthenticatedUrl=${typeof conn?.authenticatedUrl === 'function'}`)
        if (typeof conn?.authenticatedUrl === 'function') {
          const fetched = fetchEntryUrl(ctx)
          if (fetched) writeState(ctx)
        }
      })
    } catch (e) {
      trace('connection inject failed', String((e && e.message) || e))
    }
    /* 官方 entry-url 广播监听（global: true 豁免 webServer isolation——官方升级指南
     * v0.2.2-rc.2 第 6 条钦点的豁免方式）。dsh web 模式（有 loader）：广播在全部插件
     * settle 后 emit，token hook 先收、我们 global 监听器同轮收到带 token URL。
     * desktop 模式（无 loader）：广播在 web-app apply 内同步 emit 且早于 token 行注册，
     * entries 天然为空——desktop 上监听不到任何带 token entry（宿主机制锁死，
     * 见 README「已知限制」）；apply 期的主动重入 emit 亦被 isolation 过滤（0 entries，
     * web/desktop 一致——webtest 宿主实测）。 */
    try {
      ctx.on('webserver/entry-url', (baseUrl, entries) => {
        const url = selectEntryUrl(entries)
        if (url && url !== entryUrl) {
          entryUrl = url
          trace('entry url captured', `via broadcast (${url.replace(/token=[^&]+/, 'token=***')})`)
          writeState(ctx)
        }
      }, { global: true })
      trace('broadcast listener registered', 'global:true')
    } catch (e) {
      trace('broadcast listener failed', String((e && e.message) || e))
    }
    ctx.effect(() => ctx.webServer.register({
      kind: 'prefix',
      path: PREFIX,
      async handler(req, res) {
        const url = new URL(req.url || '/', 'http://dsh.invalid')
        const path = url.pathname
        const method = req.method || 'GET'
        const headers = req.headers || {}
        const untrusted = requestTrustCheck(headers)
        if (untrusted !== null) {
          trace('request DENIED', `${method} ${path} ${untrusted} ua=${String(headers['user-agent'] || '').slice(0, 120)}`)
          json(res, 403, { ok: false, reason: `请求被访问校验拒绝（Request rejected by access check）：${untrusted}` })
          return
        }
        trace('request', `${method} ${path}`)
        try {
          if (method === 'GET' && path === `${PREFIX}/state`) {
            if (url.searchParams.get('client') === 'browser') {
              lastBrowserSeen = Date.now() /* 浏览器在场心跳（自报） */
            }
            const record = writeState(ctx) /* 自愈：浏览器每次打开都刷新状态文件 */
            json(res, 200, { ok: true, ...record })
            return
          }
          if (method === 'POST' && path === `${PREFIX}/restart`) {
            const body = await readJsonBody(req)
            const from = body && body.client === 'desktop' ? 'desktop' : 'browser'
            const result = armRestart(ctx, from)
            json(res, result.ok ? 200 : 500, result)
            return
          }
          json(res, 404, { ok: false, reason: 'not found' })
        } catch (e) {
          json(res, 500, { ok: false, reason: String((e && e.message) || e) })
        }
      },
    }), 'dsh-quick-restart: routes')
    trace('register ok', `prefix=${PREFIX}`)
  }
  start()
}

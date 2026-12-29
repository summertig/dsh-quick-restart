/* Host API: GET state, POST restart (idle / wait / now), POST cancel (operation id).
 * 1.2.0：GET history / selfcheck，POST history-clear；state 附带待生效变更。
 * Credentials and executable paths stay in the private helper handoff file. */
import { coordinator, inspect, permit, save, active, read, receipt } from './operations.js'
import { createChangesTracker, verifyChanges, splitVerification } from './changes.js'
import {
  HISTORY_FILE,
  upsert as upsertHistory,
  readProfile as readHistory,
  clearProfile as clearHistory,
  summarize as summarizeHistory,
} from './history.js'
import { spawn, spawnSync } from 'node:child_process'
import {
  accessSync,
  constants,
  appendFileSync,
  existsSync,
  readFileSync,
  statSync,
  writeFileSync,
  mkdirSync,
} from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const PREFIX = '/api/dsh-quick-restart'
const APP_NAME = 'DeepSeek Harness'
const STATE_FILE = join(homedir(), '.dsh', 'dsh-quick-restart-state.json')
const LOG_FILE = join(homedir(), '.dsh', 'dsh-quick-restart-host.log')

/* 每次宿主进程启动必变（pid + 时刻），重启脚本据此判定新会话就绪 */
const RUN_ID = `${process.pid}-${Date.now()}`

/* ---------- 1.2.0：待生效变更 / profile / 历史支持 ---------- */
let PLUGIN_VERSION = null
try {
  const pkg = JSON.parse(
    readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'package.json'), 'utf8'),
  )
  PLUGIN_VERSION = typeof pkg.version === 'string' ? pkg.version : null
} catch {
  PLUGIN_VERSION = null
}
let profileName = 'unknown'
let runtimeVersion = null
let pmService = null /* pluginManager 服务，0.2.2+ 公开；缺失时变更核对降级 */
const changes = createChangesTracker()
let lastVerification = null /* 最近一次重启后核对结果（一次性） */

/* ---------- 浏览器在场检测（1.0.7 起） ----------
 *
 * 场景：混合用户（桌面 App 工作中 + 浏览器同时开着 DSH 页面）从桌面点重启——
 * 旧版判定 from=desktop 即跳过浏览器回连，浏览器标签页被留在死地址上。
 * 机制：浏览器环境的 client 定期通过状态查询自报在场；
 * 宿主半片记录 lastBrowserSeen，arm 重启时若 5 分钟内浏览器在场，即使 from=desktop
 * 也经 env 嘱托 restart.js 带回浏览器回连。纯桌面用户（从无浏览器访问）零打扰。 */
let lastBrowserSeen = 0

// Entry URLs are optional. No authenticated local URL means desktop only.
let entryUrl = ''

let registered = false

/** 从 entries 里选带 token 的入口 URL（纯函数，导出供单测）。 */
export function selectEntryUrl(entries) {
  if (!Array.isArray(entries)) return ''
  const hit = entries.find((e) => {
    try {
      const url = new URL(e.url)
      return LOCAL_HOSTNAMES.has(url.hostname) && !!url.searchParams.get('token')
    } catch {
      return false
    }
  })
  return hit ? hit.url : ''
}

function fetchEntryUrl(ctx) {
  const ws = svcOf(ctx, 'webServer')
  try {
    const origin = ws.getOrigin()
    const entries = []
    try {
      const url = ctx.connection?.authenticatedUrl?.(origin)
      if (url) entries.push({ url })
    } catch {
      /* optional service */
    }
    if (!selectEntryUrl(entries)) ctx.emit?.(ws, 'webserver/entry-url', origin, entries)
    const url = selectEntryUrl(entries)
    if (url && new URL(url).origin === new URL(origin).origin) return url
  } catch {
    /* host may not have a public browser entry */
  }
  return ''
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
    } catch {
      /* 文件尚不存在 */
    }
    mkdirSync(dirname(LOG_FILE), { recursive: true })
    appendFileSync(LOG_FILE, `${new Date().toISOString()} [${tag}] ${detail ?? ''}\n`)
  } catch {
    /* 日志失败不影响功能 */
  }
}

function json(status, payload) {
  return Response.json(payload, { status, headers: { 'Cache-Control': 'no-store' } })
}

async function readJsonBody(request) {
  const limit = 20000
  if (Number(request.headers.get('content-length')) > limit) return null
  const chunks = []
  let bytes = 0
  for await (const chunk of request.body || []) {
    bytes += chunk.byteLength
    if (bytes > limit) return null
    chunks.push(chunk)
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'))
  } catch {
    return null
  }
}

function svcOf(ctx, n) {
  try {
    if (ctx[n] && typeof ctx[n] === 'object') return ctx[n]
  } catch {
    /* 忽略 */
  }
  try {
    return typeof ctx.get === 'function' ? ctx.get(n) : undefined
  } catch {
    return undefined
  }
}

// Additional local-source restriction *after* Connection authenticates the owner.
// The desktop IPC carrier may omit HTTP headers. Missing headers never grant admission here.
const LOCAL_HOSTNAMES = new Set(['127.0.0.1', 'localhost', '[::1]', '::1'])

function hostnameOf(hostHeader) {
  const value = String(hostHeader || '')
    .trim()
    .toLowerCase()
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
    return (
      LOCAL_HOSTNAMES.has(u.hostname.toLowerCase()) || LOCAL_HOSTNAMES.has(`[${u.hostname.toLowerCase()}]`)
    )
  } catch {
    return false
  }
}

/* 返回 null 表示可信；返回字符串为拒绝原因。headers 为 Node 惯例的小写键。 */
export function requestTrustCheck(headers = {}) {
  const hostName = hostnameOf(headers.host)
  if (hostName && !LOCAL_HOSTNAMES.has(hostName)) return `host 不在回环白名单：${headers.host}`
  const origin = String(headers.origin || '').trim()
  if (origin && !isLocalOrigin(origin)) return `origin 不在回环白名单：${origin}`
  return null
}

// Publish readiness only after the route has been registered.
function writeState(ctx) {
  const ws = svcOf(ctx, 'webServer')
  const port = Number.isSafeInteger(ws?.port) ? ws.port : ''
  const fetched = fetchEntryUrl(ctx)
  if (fetched) entryUrl = fetched
  const record = {
    ready: registered,
    app: APP_NAME,
    runId: RUN_ID,
    pid: process.pid,
    /* 宿主可执行文件绝对路径（Windows 重启脚本据此 relaunch，用户装在任意盘符都找得到） */
    appPath: process.execPath || null,
    port: port === '' ? null : port,
    protocol: ws?.protocol || 'http',
    startedAt: new Date().toISOString(),
    browserSeenAt: lastBrowserSeen > 0 ? new Date(lastBrowserSeen).toISOString() : null,
    entryUrl: entryUrl || null,
    tokenLogin: entryUrl ? 'ok' : 'unavailable',
    /* 待生效变更（A 项）：重启后新宿主据此逐项核对；仅版本白名单字段。 */
    changes: changes ? changes.list() : [],
    profile: profileName,
    pluginVersion: PLUGIN_VERSION,
    runtimeVersion,
  }
  try {
    mkdirSync(dirname(STATE_FILE), { recursive: true })
    save(STATE_FILE, record)
    trace('state written', `runId=${RUN_ID} port=${record.port ?? 'n/a'}`)
    return record
  } catch (e) {
    trace('state write failed', String((e && e.message) || e))
    return null
  }
}

// Only use this installation. A linked profile must never mask an incomplete archive.
const script = join(dirname(fileURLToPath(import.meta.url)), 'restart.js')

// Electron in Node mode still has the GUI process name and can keep a Dock
// indicator alive. Prefer the real bundled node, never the runtime/bin shim.
export function helperRuntime(
  executable,
  platform,
  usable = (file) => {
    try {
      accessSync(file, constants.X_OK)
      return statSync(file).isFile()
    } catch {
      return false
    }
  },
) {
  const bin = dirname(executable)
  const resources = platform === 'darwin' ? join(bin, '..', 'Resources') : join(bin, 'resources')
  const node = join(resources, 'runtime', 'primary-runtime', 'dependencies', 'node')
  const standalone = platform === 'win32' ? join(node, 'node.exe') : join(node, 'bin', 'node')
  if (usable(standalone)) return { exe: standalone, env: {} }
  return { exe: executable, env: { ELECTRON_RUN_AS_NODE: '1' } }
}

// The desktop host is a child of the actual Electron app. Bind only to a
// verified parent that runs the same bundle, never a process found by name.
export function desktopParent(exe = process.execPath, pid = process.ppid) {
  if (process.platform !== 'darwin' || !exe.endsWith('.app/Contents/MacOS/DeepSeek Harness') || pid <= 1)
    return null
  const r = spawnSync('/bin/ps', ['-p', String(pid), '-o', 'comm='], { encoding: 'utf8', timeout: 1500 })
  return r.status === 0 && r.stdout.trim() === exe ? pid : null
}

function armRestart(ctx, op, failed) {
  const { from } = op
  if (!existsSync(script)) {
    trace('arm failed', `restart.js 不存在 ${script}`)
    throw Object.assign(new Error('missing restart.js'), { code: 'NO_SCRIPT' })
  }
  const reconnectBrowser = from === 'browser' || browserRecentlySeen(lastBrowserSeen)
  try {
    const runtime = helperRuntime(process.execPath, process.platform)
    const parent = desktopParent()
    if (
      process.platform === 'darwin' &&
      process.execPath.endsWith('.app/Contents/MacOS/DeepSeek Harness') &&
      !parent
    )
      throw Error('Cannot verify desktop parent')
    if (!writeState(ctx)) throw Error('Cannot persist restart state')
    const child = spawn(runtime.exe, [script, from], {
      cwd: homedir(),
      detached: true,
      stdio: 'ignore',
      env: {
        ...runtime.env,
        ...(parent
          ? { DSH_QUICK_RESTART_APP_PID: String(parent), DSH_QUICK_RESTART_APP_EXE: process.execPath }
          : {}),
        DSH_QUICK_RESTART_TICKET: permit(op.id),
        DSH_QUICK_RESTART_PROFILE: profileName,
        HOME: process.env.HOME || homedir(),
        ...(process.platform === 'win32' ? { SystemRoot: process.env.SystemRoot || 'C:\\Windows' } : {}),
        DSH_QUICK_RESTART_FROM: from,
        DSH_QUICK_RESTART_RECONNECT: reconnectBrowser ? '1' : '0',
      },
    })
    child.once('error', failed)
    child.once('exit', failed)
    child.unref()
    trace(
      'restart armed',
      `from=${from} reconnectBrowser=${reconnectBrowser} lastBrowserSeen=${lastBrowserSeen || 'never'} script=${script} helper=${runtime.exe} parent=${parent} orphanPid=${child.pid} runId=${RUN_ID}`,
    )
  } catch (e) {
    trace('arm failed', String((e && e.message) || e))
    throw e
  }
}

export const name = 'dsh-quick-restart'
/* Cordis 宿主语义：声明后宿主保证 webServer 就绪才调用 apply（media-desk / summer-req-board 同款）。 */
export const inject = ['webServer', 'connection']

/* 当前 profile 的安装锁；profile 未知时沿用 1.1.0 的 desktop 检测。 */
export function installLockPath(profile = profileName) {
  const name = typeof profile === 'string' && profile !== 'unknown' && profile.length <= 64 ? profile : 'desktop'
  return join(homedir(), '.dsh', 'profiles', name, 'package.json.lock')
}

/* 可靠待生效计数：只数明确 restart 信号（unknown 不计入圆点/计数）。 */
export function countRestart(tracker) {
  return tracker.list().filter((r) => r.verdict === 'restart').length
}

/* 重启后核对（一次性）：逐项对比新宿主实际加载状态。核对失败标 unverified。 */
async function verifyAfterRestart(ctx, oldRun) {
  const records = changes.list()
  let results
  if (!pmService || typeof pmService.listBundles !== 'function') {
    results = records.map((r) => ({ ...r, verdict: 'unverified', found: null }))
  } else {
    const listBundle = async (name) => {
      const answer = await pmService.listBundles({ names: [name] })
      const hit = (Array.isArray(answer) ? answer : []).find((b) => b && b.name === name)
      return hit
        ? { version: typeof hit.version === 'string' ? hit.version : null, enabled: hit.enabled === true }
        : undefined
    }
    results = await verifyChanges(records, listBundle)
  }
  lastVerification = { at: Date.now(), oldRun: oldRun ?? null, results }
  const { settled } = splitVerification(results)
  for (const r of settled) changes.remove(r.target)
  /* 核对结果并入本次重启的历史条目（5 分钟内回执匹配），供浮窗历史详情展示。 */
  try {
    const r = read(receipt)
    if (r && Array.isArray(results) && results.length && Number.isFinite(r.finished) && Date.now() - r.finished < 300000) {
      upsertHistory(HISTORY_FILE, profileName, {
        id: r.id,
        profile: profileName,
        changesCheck: { at: Date.now(), results },
      })
    }
  } catch {
    /* 历史合并失败不影响核对结果。 */
  }
  writeState(ctx)
  trace(
    'changes verified',
    `total=${results.length} confirmed=${results.filter((r) => r.verdict === 'verified').length} stale=${results.filter((r) => r.verdict === 'stale').length}`,
  )
}

/* 自检（C 项）：助手文件、官方准入、任务状态、安装锁、最近回执。
 * 输出仅白名单字段：版本、平台、阶段、耗时、错误类别——无路径、无凭据、无会话内容。 */
export function selfCheck({ helperPresent, connectionAdmitted, taskKnown, installLocked, receiptSummary, platform }) {
  const checks = {
    helper: helperPresent ? 'ok' : 'missing',
    connection: connectionAdmitted ? 'admitted' : 'unknown',
    tasks: taskKnown === true ? 'known' : taskKnown === false ? 'unknown' : 'unknown',
    installLock: installLocked ? 'locked' : 'free',
  }
  let advice = ''
  if (checks.helper === 'missing')
    advice = t9n('安装包缺少 restart.js，请重新安装本插件。', 'restart.js is missing. Reinstall the plugin.')
  else if (checks.installLock === 'locked')
    advice = t9n('插件安装中，请稍后重试。', 'An installation is in progress. Try again shortly.')
  else if (!receiptSummary)
    advice = t9n('尚无重启回执，执行一次重启后可见。', 'No restart receipt yet. Restart once to see one.')
  else if (receiptSummary.phase === 'failed')
    advice = t9n('上次重启未完成，可查看历史各阶段耗时定位。', 'The last restart did not finish. Check the history stages.')
  else if (receiptSummary.phase === 'cancelled')
    advice = t9n('上次重启已撤销，无异常。', 'The last restart was cancelled. Nothing is wrong.')
  return {
    checks,
    receipt: receiptSummary || null,
    advice,
    versions: { plugin: PLUGIN_VERSION, dsh: runtimeVersion, platform },
  }
}
function t9n(cn, en) {
  /* 宿主无 locale 感知，双语并列（与 1.1.0 403 文案同款策略）。 */
  return `${cn} / ${en}`
}

export function apply(ctx) {
  const routes = ctx.connection?.fetch
  if (typeof routes?.register !== 'function') throw new Error('DSH Connection Fetch API required')
  let tasks
  try {
    ctx.inject(['agents', 'jobs'], (c) => {
      tasks = c
      c.effect?.(() => () => {
        if (tasks === c) tasks = undefined
      })
    })
  } catch {
    /* Older hosts cannot schedule without a trustworthy snapshot. */
  }
  /* ---------- 1.2.0：profile 与 pluginManager（可选服务，缺失即降级） ---------- */
  try {
    ctx.inject(['profileContext'], (c) => {
      const pc = c.profileContext
      if (pc && typeof pc === 'object') {
        if (typeof pc.name === 'string' && pc.name.length <= 64) profileName = pc.name
        runtimeVersion = typeof pc.runtimeVersion === 'string' ? pc.runtimeVersion : null
      }
    })
  } catch {
    /* 无 profileContext 的宿主按 unknown profile 隔离历史。 */
  }
  try {
    ctx.inject(['pluginManager'], (c) => {
      pmService = c.pluginManager
      c.effect?.(() => () => {
        if (pmService === c.pluginManager) pmService = null
      })
    })
  } catch {
    /* pluginManager 缺失：变更事件仍可用，核对降级为 unverified。 */
  }
  /* 公开事件 plugin-manager/operation（0.2.2-rc.3+，emit 无 thisArg 不受过滤）。
   * 白名单字段经 classifyOperation 过滤，不落配置内容。 */
  try {
    ctx.on('plugin-manager/operation', (op) => {
      const touched = changes.observe(op)
      if (touched) {
        trace('change observed', `target=${touched} verdict=${changes.get(touched)?.verdict ?? 'resolved'}`)
        writeState(ctx)
      }
    })
  } catch (e) {
    trace('operation listener failed', String((e && e.message) || e))
  }
  /* 重启后核对（A 项）：activate 时读旧宿主留下的待生效记录，逐项按新宿主
   * 实际加载状态核对；仅执行一次，未核对项如实标 unverified，不反复重启。 */
  const previousState = read(STATE_FILE)
  if (Array.isArray(previousState?.changes) && previousState.changes.length) {
    changes.restore(previousState.changes)
    const oldRun = previousState.runId
    verifyAfterRestart(ctx, oldRun)
  }
  const inspectNow = () => {
    const lock = installLockPath()
    const installing = existsSync(lock)
    return inspect(svcOf(tasks || ctx, 'agents'), svcOf(tasks || ctx, 'jobs'), installing)
  }
  const queue = coordinator({
    runId: RUN_ID,
    inspectNow,
    launch: (op, failed) => armRestart(ctx, op, failed),
    record: (op) => {
      /* 宿主侧终态（撤销/到期/失败）：助手路径由 supervise 自行落历史。 */
      upsertHistory(HISTORY_FILE, profileName, {
        id: op.id,
        profile: profileName,
        mode: op.mode,
        from: op.from,
        sessionId: op.sessionId || null,
        created: op.created,
        armedAt: op.armedAt ?? null,
        phase: op.phase,
        stage: null,
        reason: op.reason,
        finished: op.finished,
      })
    },
  })
  ctx.effect(() => {
    const timer = setInterval(() => queue.tick(), 1000)
    timer.unref?.()
    return () => {
      registered = false
      clearInterval(timer)
      queue.dispose()
    }
  })
  // Older browser hosts may offer the login entry through a global startup event.
  try {
    ctx.on(
      'webserver/entry-url',
      (baseUrl, entries) => {
        const url = selectEntryUrl(entries)
        let matches = false
        try {
          matches = !!url && new URL(url).origin === new URL(baseUrl).origin
        } catch {}
        if (matches && url !== entryUrl) {
          entryUrl = url
          trace('entry url captured', 'via broadcast')
          writeState(ctx)
        }
      },
      { global: true },
    )
    trace('broadcast listener registered', 'global:true')
  } catch (e) {
    trace('broadcast listener failed', String((e && e.message) || e))
  }
  // Both authenticated HTTP and desktop IPC are admitted by DSH's owner-only registry.
  async function handle(req) {
    const url = new URL(req.url)
    const path = url.pathname
    const method = req.method
    if (requestTrustCheck({ host: req.headers.get('host'), origin: req.headers.get('origin') })) {
      return json(403, { ok: false, reason: 'forbidden' })
    }
    try {
      if (method === 'GET' && path === `${PREFIX}/state`) {
        if (url.searchParams.get('client') === 'browser') {
          lastBrowserSeen = Date.now() /* 浏览器在场心跳（自报） */
        }
        const operation = queue.status()
        const brief = url.searchParams.has('brief') && !active(operation)
        return json(200, {
          ok: true,
          runId: RUN_ID,
          work: brief ? undefined : inspectNow(),
          operation,
          /* 待生效变更（A 项）：仅白名单字段；brief 模式下只给计数。 */
          changes: brief
            ? { count: countRestart(changes) }
            : { count: countRestart(changes), items: changes.list() },
          verification: lastVerification,
        })
      }
      /* 历史与自检按需读取（不进 3 秒轮询）。 */
      if (method === 'GET' && path === `${PREFIX}/history`) {
        const entries = readHistory(HISTORY_FILE, profileName)
        return json(200, { ok: true, profile: profileName, entries, summary: summarizeHistory(entries) })
      }
      if (method === 'POST' && path === `${PREFIX}/history-clear`) {
        const body = await readJsonBody(req).catch(() => null)
        const ok = clearHistory(HISTORY_FILE, profileName)
        return json(ok ? 200 : 500, { ok, profile: profileName, reason: ok ? null : 'history' })
      }
      if (method === 'GET' && path === `${PREFIX}/selfcheck`) {
        const r = read(receipt)
        const receiptSummary =
          r && Number.isFinite(r.finished)
            ? {
                phase: typeof r.phase === 'string' ? r.phase : null,
                stage: typeof r.reason === 'string' ? r.reason : null,
                finished: r.finished,
                elapsedMs: Number.isFinite(r.created) && r.finished >= r.created ? r.finished - r.created : null,
              }
            : null
        const work = inspectNow()
        const report = selfCheck({
          helperPresent: existsSync(script),
          connectionAdmitted: true /* 能进入本路由即通过官方 owner 准入 */,
          taskKnown: work.known === true,
          installLocked: existsSync(installLockPath()),
          receiptSummary,
          platform: process.platform,
        })
        return json(200, { ok: true, ...report })
      }
      if (method === 'POST' && path === `${PREFIX}/restart`) {
        const body = await readJsonBody(req)
        if (!body || typeof body !== 'object') return json(400, { ok: false, reason: 'invalid' })
        const from = body.client === 'desktop' ? 'desktop' : 'browser'
        const mode = body?.mode
        if (!['wait', 'now', 'idle'].includes(mode) || body.runId !== RUN_ID) {
          return json(409, { ok: false, reason: 'stale' })
        }
        const sessionId =
          typeof body.sessionId === 'string' && body.sessionId.length <= 180 ? body.sessionId : ''
        const operation = queue.start({ mode, from, sessionId })
        const ok = active(operation)
        return json(ok ? 200 : 409, { ok, runId: RUN_ID, operation, reason: operation.reason })
      }
      if (method === 'POST' && path === PREFIX + '/cancel') {
        const body = await readJsonBody(req)
        if (!body || typeof body !== 'object') return json(400, { ok: false, reason: 'invalid' })
        const ok = queue.cancel(body?.id)
        return json(ok ? 200 : 409, { ok, operation: queue.status(), reason: ok ? null : 'tooLate' })
      }
      return json(404, { ok: false, reason: 'not found' })
    } catch {
      return json(500, { ok: false, reason: 'internal' })
    }
  }
  for (const [suffix, method] of [
    ['state', 'GET'],
    ['restart', 'POST'],
    ['cancel', 'POST'],
    ['history', 'GET'],
    ['history-clear', 'POST'],
    ['selfcheck', 'GET'],
  ]) {
    routes.register({
      path: PREFIX + '/' + suffix,
      methods: [method],
      requestBody: 'buffered',
      fetch: handle,
    })
  }
  registered = true
  writeState(ctx)
  trace('register ok', 'connection.fetch ' + PREFIX)
}

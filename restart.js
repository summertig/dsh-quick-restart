#!/usr/bin/env node
/* dsh-quick-restart · 跨平台重启脚本（宿主半片以脱离进程组的孤儿进程拉起，也可手动执行）
 *
 * 流程：优雅退出 DSH → 轮询等进程完全消失 → 重新启动 → 等插件报平安（新 runId）
 *       → 把浏览器带回新地址（desktop 内嵌场景默认跳过回连，窗口由 Electron 自动恢复）。
 * 诊断：全过程写 ~/.dsh/dsh-quick-restart.log；状态文件 ~/.dsh/dsh-quick-restart-state.json。
 *
 * 平台支持（1.0.8 起，原 restart.sh 重写为 Node 跨平台版）：
 *   darwin ：osascript 退出 / ps ucomm 存活检测 / open -a 启动 / open 开浏览器
 *   win32  ：taskkill(不带/F,发WM_CLOSE) 优雅退出 / tasklist 存活检测 /
 *            状态文件 appPath 优先 + 候选路径兜底启动 / cmd start 开浏览器
 *   linux  ：pkill 退出 / ps 存活检测 / 候选路径启动 / xdg-open 开浏览器（尽力而为）
 * 命令一律绝对路径（System32 等），不依赖用户 PATH，防 PATH 污染。
 *
 * 用法：restart.js [browser|desktop]（env DSH_QUICK_RESTART_FROM 可兜底）
 */

import { spawn, spawnSync } from 'node:child_process'
import { existsSync, readFileSync, appendFileSync, mkdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'

const LOG_FILE = join(homedir(), '.dsh', 'dsh-quick-restart.log')
const STATE_FILE = join(homedir(), '.dsh', 'dsh-quick-restart-state.json')
const APP_NAME = 'DeepSeek Harness'
const WIN_EXE = 'DeepSeek Harness.exe'

const QUIT_TIMEOUT_MS = 90_000        /* 优雅退出宽限：覆盖用户处理任务确认弹窗 */
const QUIT_POLL_MS = 200
const READY_TIMEOUT_MS = 60_000       /* 新会话就绪等待：插件激活必写状态文件 */
const READY_POLL_MS = 200

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

/** run() 专用日志器：logFile 可注入（单测指向临时文件，不污染真实诊断日志）。 */
function logTo(file) {
  return (line) => {
    try {
      mkdirSync(dirname(file), { recursive: true })
      appendFileSync(file, `${new Date().toISOString()} ${line}\n`)
    } catch { /* 日志失败不影响流程 */ }
  }
}

/* ---------- 纯函数（导出供单测） ---------- */

/** 读状态文件字段；文件缺失/损坏返回 ''。纯 fs，无平台分支。 */
export function readField(file, field) {
  try {
    const d = JSON.parse(readFileSync(file, 'utf8'))
    const v = d?.[field]
    return v === null || v === undefined ? '' : String(v)
  } catch { return '' }
}

/** Windows System32 绝对路径（tasklist/taskkill/cmd 一律走它，不依赖 PATH）。 */
export function system32(file) {
  const root = process.env.SystemRoot || 'C:\\Windows'
  return join(root, 'System32', file)
}

/** 各平台「存活检测命令」构造：返回 {file, args} 供 spawnSync。
 *  macOS 的 ps 在 /bin/ps（/usr/bin/ps 不存在——1.0.8 首测踩过）；linux 普遍 /usr/bin/ps。 */
export function aliveCommand(platform) {
  if (platform === 'win32') return { file: system32('tasklist.exe'), args: ['/FI', `IMAGENAME eq ${WIN_EXE}`, '/FO', 'CSV', '/NH'] }
  if (platform === 'darwin') return { file: '/bin/ps', args: ['ax', '-o', 'ucomm='] }
  return { file: '/usr/bin/ps', args: ['ax', '-o', 'ucomm='] }
}

/** 各平台「优雅退出命令」构造。win32 用不带 /F 的 taskkill：向 GUI 发 WM_CLOSE，
 *  行为与 mac osascript quit 对齐——有任务确认弹窗时 App 不退出，脚本轮询超时后放弃。 */
export function quitCommand(platform) {
  if (platform === 'win32') return { file: system32('taskkill.exe'), args: ['/IM', WIN_EXE] }
  if (platform === 'darwin') {
    return { file: '/usr/bin/osascript', args: ['-e', `tell application "${APP_NAME}" to quit`] }
  }
  return { file: '/usr/bin/pkill', args: ['-f', APP_NAME] }
}

/** 各平台「打开浏览器命令」构造。cmd start 的首参是窗口标题占位。 */
export function openBrowserCommand(platform, url) {
  if (platform === 'win32') return { file: system32('cmd.exe'), args: ['/c', 'start', '', url] }
  if (platform === 'darwin') return { file: '/usr/bin/open', args: [url] }
  return { file: '/usr/bin/xdg-open', args: [url] }
}

/** Windows 启动候选路径（electron-builder perUser 安装惯例 + 本机 AppData 变体）。 */
export function winLaunchCandidates(env = process.env) {
  const local = env.LOCALAPPDATA || join(homedir(), 'AppData', 'Local')
  const progFiles = env.ProgramFiles || 'C:\\Program Files'
  return [
    join(local, 'Programs', APP_NAME, WIN_EXE),
    join(local, 'Programs', 'deepseek-harness', WIN_EXE),
    join(progFiles, APP_NAME, WIN_EXE),
  ]
}

/** 各平台「重新启动 App」解析：优先状态文件里的 appPath（宿主半片 activate 时写的
 *  process.execPath，最可靠——Windows 上 App 可能装在任意盘符），候选路径兜底。 */
export function resolveLaunchTarget(platform, stateFile, env = process.env) {
  if (platform === 'darwin') return { app: APP_NAME, kind: 'openApp' }
  const appPath = readField(stateFile, 'appPath')
  if (appPath && existsSync(appPath)) return { app: appPath, kind: 'exec' }
  if (platform === 'win32') {
    const hit = winLaunchCandidates(env).find((p) => existsSync(p))
    if (hit) return { app: hit, kind: 'exec' }
    return { app: null, kind: 'exec' }
  }
  const linuxCands = [
    join(homedir(), '.local', 'share', 'applications', 'deepseek-harness.desktop'),
    '/usr/local/bin/deepseek-harness',
    '/opt/deepseek-harness/deepseek-harness',
  ]
  const hit = linuxCands.find((p) => existsSync(p))
  return { app: hit || null, kind: 'exec' }
}

/** 通知：仅 mac 有轻量通道（osascript）；win/linux 降级为纯日志，不影响主流程。 */
export function notifyCommand(platform, message) {
  if (platform === 'darwin') {
    return { file: '/usr/bin/osascript', args: ['-e', `display notification "${message}" with title "DSH 快速重启"`] }
  }
  return null
}

/* ---------- 平台动作（可注入，单测/CI 冒烟用） ---------- */

function runQuiet(cmd, extraEnv) {
  try {
    return spawnSync(cmd.file, cmd.args, { encoding: 'utf8', env: { ...process.env, ...extraEnv } })
  } catch { return null }
}

export function platformActions(platform = process.platform) {
  return {
    dshAlive() {
      const r = runQuiet(aliveCommand(platform))
      if (!r || r.error) return false
      const out = String(r.stdout || '')
      if (platform === 'win32') return out.includes(WIN_EXE)
      /* darwin/linux：ps ucomm/comm 逐行精确比对；linux comm 截断 15 字符，前缀匹配兜底 */
      const lines = out.split('\n').map((l) => l.trim()).filter(Boolean)
      return lines.some((l) => l === APP_NAME || (platform === 'linux' && APP_NAME.startsWith(l)))
    },
    quitApp() {
      return runQuiet(quitCommand(platform))
    },
    relaunchApp(stateFile) {
      const target = resolveLaunchTarget(platform, stateFile)
      if (!target.app) return { ok: false }
      try {
        if (platform === 'darwin') {
          const r = runQuiet({ file: '/usr/bin/open', args: ['-a', target.app] })
          return { ok: !r?.error && r?.status === 0 }
        }
        /* 本脚本由宿主以 ELECTRON_RUN_AS_NODE=1 拉起；relaunch 出的 App 若继承该变量
         * 会被 Electron 当作纯 node 进程启动（无 GUI），必须剔除后再 spawn。 */
        const cleanEnv = { ...process.env }
        delete cleanEnv.ELECTRON_RUN_AS_NODE
        const child = spawn(target.app, [], { detached: true, stdio: 'ignore', env: cleanEnv })
        child.unref()
        return { ok: true }
      } catch { return { ok: false } }
    },
    openBrowser(url) {
      const r = runQuiet(openBrowserCommand(platform, url))
      return !r?.error && r?.status === 0
    },
    notify(message) {
      const cmd = notifyCommand(platform, message)
      if (cmd) runQuiet(cmd)
    },
  }
}

/* ---------- 主流程（动作可注入） ---------- */

export async function run(opts = {}) {
  const actions = opts.actions || platformActions()
  const log = logTo(opts.logFile || LOG_FILE)
  const stateFile = opts.stateFile || STATE_FILE
  const from = opts.from
    || process.argv[2]
    || process.env.DSH_QUICK_RESTART_FROM
    || 'browser'
  const reconnectEnv = process.env.DSH_QUICK_RESTART_RECONNECT
  const oldRun = readField(stateFile, 'runId')
  const quitTimeoutMs = opts.quitTimeoutMs ?? QUIT_TIMEOUT_MS
  const readyTimeoutMs = opts.readyTimeoutMs ?? READY_TIMEOUT_MS
  const now = () => opts.now?.() ?? Date.now()

  log(`=== restart begin (from=${from} oldRun=${oldRun || 'none'} platform=${process.platform}) ===`)

  /* 1) 优雅退出 */
  if (actions.dshAlive()) {
    const r = actions.quitApp()
    if (r && r.error) {
      log('quit send FAILED')
      actions.notify('退出请求发送失败，请手动退出 DSH 后重试')
      return { ok: false, stage: 'quit' }
    }
    log('quit sent')
  } else {
    log('DSH not running, skip quit (will just relaunch)')
  }

  /* 2) 等待完全退出 */
  const quitStart = now()
  while (actions.dshAlive()) {
    if (now() - quitStart > quitTimeoutMs) {
      log('timeout: still running after 90s (task-confirmation dialog pending?)')
      actions.notify('DSH 90 秒内未完成退出，已取消自动重启；请处理桌面上的确认弹窗后重试')
      return { ok: false, stage: 'quit-wait' }
    }
    await sleep(QUIT_POLL_MS)
  }
  log('fully quit')
  await sleep(1000)

  /* 3) 重新启动 */
  const relaunch = actions.relaunchApp(stateFile)
  if (!relaunch.ok) {
    log('relaunch FAILED (no appPath in state nor candidate path)')
    actions.notify('重新启动 DSH 失败，请手动打开 DSH')
    return { ok: false, stage: 'relaunch' }
  }
  log('relaunched')

  /* desktop 内嵌场景：窗口由 Electron 单实例自动恢复；仅当宿主半片告知浏览器
   * 近期在场（1.0.7 混合用户回连，DSH_QUICK_RESTART_RECONNECT 传递）才带回浏览器。 */
  if (from === 'desktop' && reconnectEnv !== '1') {
    log('=== restart end (desktop, no browser reopen) ===')
    return { ok: true, reconnected: false }
  }
  if (from === 'desktop') log('browser present recently, desktop restart also reconnects browser')

  /* 4) 等新会话就绪：重启后插件激活重写状态文件，runId 必变 */
  const readyStart = now()
  let newRun = ''
  let newPort = ''
  while (true) {
    newRun = readField(stateFile, 'runId')
    if (newRun && newRun !== oldRun) {
      newPort = readField(stateFile, 'port')
      break
    }
    if (now() - readyStart > readyTimeoutMs) {
      newRun = ''
      log('timeout: new session not reported after 60s (plugin missing or failed to load?)')
      break
    }
    await sleep(READY_POLL_MS)
  }

  /* 5) 浏览器回连新地址。三态（状态文件 tokenLogin 由宿主半片探测落盘）：
   *    ok          → entryUrl 带 token，弹开自动登录（0.2.x connection 通道）；
   *    unavailable → DSH 0.3.0+：裸地址必 401，弹开纯打扰——不弹，通知说明；
   *    legacy/空   → 老 DSH 无 token 鉴权，裸地址直接进——保留 1.0.7 行为。 */
  const entryUrl = readField(stateFile, 'entryUrl')
  const tokenLogin = readField(stateFile, 'tokenLogin')
  if (newRun && (newPort || entryUrl)) {
    const url = entryUrl || `http://127.0.0.1:${newPort}`
    if (entryUrl) {
      actions.openBrowser(url)
      log(`browser reopened at ${url.replace(/token=[^&]+/, 'token=***')}`)
      log('=== restart end ===')
      return { ok: true, reconnected: true, url }
    }
    if (tokenLogin === 'unavailable') {
      actions.notify('重启完成，桌面窗口已恢复；DSH 0.3.0 浏览器自动登录暂不可用，浏览器用户请从桌面窗口进入')
      log('browser NOT reopened (token login unavailable on this host; bare URL would 401)')
      log('=== restart end ===')
      return { ok: true, reconnected: false }
    }
    actions.openBrowser(url)
    log(`browser reopened at ${url}`)
    log('=== restart end ===')
    return { ok: true, reconnected: true, url }
  }
  actions.notify('重启完成，桌面窗口已恢复；浏览器新地址获取失败，请从桌面窗口进入')
  log('browser NOT reopened (no new runId/port)')
  log('=== restart end ===')
  return { ok: true, reconnected: false }
}

/* ---------- 入口：仅直接执行时跑主流程（被 import 时只暴露纯函数） ---------- */
let isMain = false
try {
  if (process.argv[1]) {
    const { pathToFileURL } = await import('node:url')
    const { realpathSync } = await import('node:fs')
    isMain = import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href
  }
} catch { /* 判定失败按非 main 处理 */ }
if (isMain) {
  run().then((r) => process.exit(r?.ok === false ? 1 : 0))
}

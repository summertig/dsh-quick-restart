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

import { consume, read, save, receipt } from './operations.js'
import { HISTORY_FILE } from './history.js'
import { spawn, spawnSync } from 'node:child_process'
import { existsSync, readFileSync, appendFileSync, mkdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'

const LOG_FILE = join(homedir(), '.dsh', 'dsh-quick-restart.log')
const STATE_FILE = join(homedir(), '.dsh', 'dsh-quick-restart-state.json')
const APP_NAME = 'DeepSeek Harness'
const WIN_EXE = 'DeepSeek Harness.exe'

const QUIT_TIMEOUT_MS = 90_000 /* 优雅退出宽限：覆盖用户处理任务确认弹窗 */
const QUIT_POLL_MS = 200
const READY_TIMEOUT_MS = 60_000 /* 新会话就绪等待：插件激活必写状态文件 */
const READY_POLL_MS = 200

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

/** run() 专用日志器：logFile 可注入（单测指向临时文件，不污染真实诊断日志）。 */
function logTo(file) {
  return (line) => {
    try {
      mkdirSync(dirname(file), { recursive: true })
      appendFileSync(file, `${new Date().toISOString()} ${line}\n`)
    } catch {
      /* 日志失败不影响流程 */
    }
  }
}

/* ---------- 纯函数（导出供单测） ---------- */

/** 读状态文件字段；文件缺失/损坏返回 ''。纯 fs，无平台分支。 */
export function readField(file, field) {
  try {
    const d = JSON.parse(readFileSync(file, 'utf8'))
    const v = d?.[field]
    return v === null || v === undefined ? '' : String(v)
  } catch {
    return ''
  }
}

/** Windows System32 绝对路径（tasklist/taskkill/cmd 一律走它，不依赖 PATH）。 */
export function system32(file) {
  const root = process.env.SystemRoot || 'C:\\Windows'
  return join(root, 'System32', file)
}

/** 各平台「存活检测命令」构造：返回 {file, args} 供 spawnSync。
 *  macOS 的 ps 在 /bin/ps（/usr/bin/ps 不存在——1.0.8 首测踩过）；linux 普遍 /usr/bin/ps。 */
export function aliveCommand(platform) {
  if (platform === 'win32')
    return { file: system32('tasklist.exe'), args: ['/FI', `IMAGENAME eq ${WIN_EXE}`, '/FO', 'CSV', '/NH'] }
  if (platform === 'darwin') return { file: '/bin/ps', args: ['ax', '-o', 'pid=,stat=,ucomm='] }
  return { file: '/usr/bin/ps', args: ['ax', '-o', 'pid=,stat=,ucomm='] }
}

/** 各平台「优雅退出命令」构造。win32 用不带 /F 的 taskkill：向 GUI 发 WM_CLOSE，
 *  行为与 mac osascript quit 对齐——有任务确认弹窗时 App 不退出，脚本轮询超时后放弃。 */
export function quitCommand(platform) {
  if (platform === 'win32')
    return { file: system32('taskkill.exe'), args: ['/FI', 'PID ne ' + process.pid, '/IM', WIN_EXE] }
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
    return {
      file: '/usr/bin/osascript',
      args: ['-e', `display notification "${message}" with title "DSH 快速重启"`],
    }
  }
  return null
}

/* ---------- 平台动作（可注入，单测/CI 冒烟用） ---------- */

function runQuiet(cmd, extraEnv) {
  try {
    return spawnSync(cmd.file, cmd.args, {
      timeout: 90000,
      encoding: 'utf8',
      env: { ...process.env, ...extraEnv },
    })
  } catch {
    return null
  }
}

// Do not wait on the detached helper itself, including the Electron fallback.
export function hasOtherApp(platform, output, self = process.pid) {
  return output.split(/\r?\n/).some((line) => {
    if (platform === 'win32') {
      const row = line.trim().match(/^"([^"]+)","(\d+)"/)
      return !!row && row[1] === WIN_EXE && Number(row[2]) !== self
    }
    const row = line.trim().match(/^(\d+)\s+(\S+)\s+(.+)$/)
    if (!row || Number(row[1]) === self || row[2].includes('Z')) return false
    return row[3] === APP_NAME || (platform === 'linux' && APP_NAME.startsWith(row[3]))
  })
}

export function macQuit(pid, exe) {
  if (
    !Number.isSafeInteger(pid) ||
    pid <= 1 ||
    pid === process.pid ||
    !exe?.endsWith('.app/Contents/MacOS/DeepSeek Harness')
  )
    throw Error('Invalid desktop identity')
  // NSRunningApplication.terminate sends a normal application quit. No window
  // close, accessibility permission, synthetic keypress or force termination.
  return {
    file: '/usr/bin/osascript',
    args: [
      '-l',
      'JavaScript',
      '-e',
      `
    ObjC.import('AppKit')
    const app = $.NSRunningApplication.runningApplicationWithProcessIdentifier(${pid})
    if (!app || app.executableURL.path.js !== ${JSON.stringify(exe)} || !app.terminate)
      throw Error('Desktop did not accept quit')
  `,
    ],
  }
}

export function platformActions(platform = process.platform) {
  const pid = Number(process.env.DSH_QUICK_RESTART_APP_PID)
  const exe = process.env.DSH_QUICK_RESTART_APP_EXE
  const targeted = platform === 'darwin' && Number.isInteger(pid) && pid > 1 && !!exe
  return {
    dshAlive() {
      if (targeted) {
        const check = runQuiet({ file: '/bin/ps', args: ['-p', String(pid), '-o', 'stat=,comm='] })
        if (!check || check.error || ![0, 1].includes(check.status)) throw Error('Desktop inspection failed')
        const row = check.stdout.trim().match(/^(\S+)\s+(.+)$/)
        return !!row && !row[1].includes('Z') && row[2] === exe
      }
      const r = runQuiet(aliveCommand(platform))
      if (!r || r.error || r.status !== 0) throw Error('Process inspection failed')
      return hasOtherApp(platform, r.stdout)
    },
    quitApp() {
      return runQuiet(targeted ? macQuit(pid, exe) : quitCommand(platform))
    },
    relaunchApp(stateFile) {
      const target = resolveLaunchTarget(platform, stateFile)
      if (!target.app) return { ok: false }
      try {
        if (platform === 'darwin') {
          const bundle = targeted ? dirname(dirname(dirname(exe))) : target.app
          const r = runQuiet({ file: '/usr/bin/open', args: ['-a', bundle] })
          return { ok: !r?.error && r?.status === 0 }
        }
        /* 本脚本由宿主以 ELECTRON_RUN_AS_NODE=1 拉起；relaunch 出的 App 若继承该变量
         * 会被 Electron 当作纯 node 进程启动（无 GUI），必须剔除后再 spawn。 */
        const cleanEnv = { ...process.env }
        delete cleanEnv.ELECTRON_RUN_AS_NODE
        delete cleanEnv.DSH_QUICK_RESTART_TICKET
        const child = spawn(target.app, [], { detached: true, stdio: 'ignore', env: cleanEnv })
        return new Promise((resolve) => {
          child.once('error', () => resolve({ ok: false }))
          child.once('spawn', () => {
            child.unref()
            resolve({ ok: true })
          })
        })
      } catch {
        return { ok: false }
      }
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
  const from = opts.from || process.argv[2] || process.env.DSH_QUICK_RESTART_FROM || 'browser'
  const reconnectEnv = process.env.DSH_QUICK_RESTART_RECONNECT
  const oldRun = readField(stateFile, 'runId')
  const quitTimeoutMs = opts.quitTimeoutMs ?? QUIT_TIMEOUT_MS
  const readyTimeoutMs = opts.readyTimeoutMs ?? READY_TIMEOUT_MS
  const now = () => opts.now?.() ?? Date.now()

  const pause = opts.sleep || sleep
  const ticket = opts.ticket || process.env.DSH_QUICK_RESTART_TICKET
  const op = ticket && read(ticket)
  const valid = () => !ticket || (op && existsSync(ticket) && op.runId === oldRun && now() < op.deadline)
  const stopped = () => ({ ok: false, stage: 'cancelled' })
  /* 阶段时间戳：供重启历史分阶段耗时（quit/launch/ready 各段）。 */
  const marks = opts.marks || {}
  log(`restart begin from=${from} run=${oldRun}`)
  if (!valid()) return stopped()
  if (actions.dshAlive()) {
    if (!valid()) return stopped()
    log('requesting graceful quit pid=' + (process.env.DSH_QUICK_RESTART_APP_PID || 'by-name'))
    const r = actions.quitApp()
    log('quit request status=' + (r?.status ?? 'unknown'))
    if (!valid()) return stopped()
    if (!r || r.error || r.status) {
      if (/(-128|user canceled)/i.test(r?.stderr || '')) return stopped()
      actions.notify('退出请求发送失败，请手动退出 DSH 后重试')
      return { ok: false, stage: 'quit' }
    }
  }
  const quitStart = now()
  while (actions.dshAlive()) {
    if (!valid()) return stopped()
    if (now() - quitStart > quitTimeoutMs) {
      actions.notify('未完成退出，已取消自动重启')
      return { ok: false, stage: 'quit-wait' }
    }
    await pause(QUIT_POLL_MS)
  }
  marks.quitDoneAt = now()
  log('desktop exited')
  await pause(300)
  // Atomic race with POST /cancel. A consumed permit can never be reused.
  if (!valid() || (ticket && (readField(stateFile, 'runId') !== oldRun || !consume(ticket)))) return stopped()
  log('requesting desktop launch')
  marks.launchAt = now()
  const relaunch = await actions.relaunchApp(stateFile)
  if (!relaunch.ok) {
    actions.notify('重新启动 DSH 失败，请手动打开 DSH')
    return { ok: false, stage: 'relaunch' }
  }
  const readyStart = now()
  let fresh
  while (true) {
    fresh = read(stateFile)
    if (fresh?.runId && fresh.runId !== oldRun && (fresh.ready ?? !!(fresh.port || fresh.entryUrl))) break
    if (now() - readyStart > readyTimeoutMs) {
      actions.notify('未收到新宿主就绪回执，请检查桌面窗口')
      return { ok: false, stage: 'ready' }
    }
    await pause(READY_POLL_MS)
  }
  marks.readyAt = now()
  log('new host ready ' + fresh.runId)
  if (from === 'desktop' && reconnectEnv !== '1') return { ok: true, reconnected: false }
  if (!fresh.entryUrl && fresh.tokenLogin === 'unavailable') {
    actions.notify('重启完成，DSH 0.3.0 浏览器自动登录暂不可用，请从桌面窗口进入')
    return { ok: true, reconnected: false }
  }
  const url = fresh.entryUrl || 'http://127.0.0.1:' + fresh.port
  let safe = false
  try {
    const u = new URL(url)
    safe =
      ['http:', 'https:'].includes(u.protocol) &&
      ['127.0.0.1', 'localhost', '[::1]'].includes(u.hostname) &&
      !u.username &&
      !u.password &&
      !!u.port
  } catch {}
  if (!safe || !actions.openBrowser(url)) {
    actions.notify('桌面已就绪，浏览器未打开')
    return { ok: true, reconnected: false, stage: 'browser' }
  }
  return { ok: true, reconnected: true, url }
}

export async function supervise(opts = {}) {
  const ticket = opts.ticket || process.env.DSH_QUICK_RESTART_TICKET
  if (!ticket) return run(opts)
  const op = read(ticket)
  if (!op) return { ok: false, stage: 'cancelled' }
  /* marks 由 supervise 创建并传入 run()，各阶段时间戳直接填充此对象。 */
  const marks = {}
  const markedOpts = { ...opts, marks }
  let result
  try {
    result = await run(markedOpts)
  } catch {
    result = { ok: false, stage: 'helper' }
  }
  logTo(opts.logFile || LOG_FILE)('helper finished: ' + (result.stage || 'ready'))
  consume(ticket)
  const fresh = read(opts.stateFile || STATE_FILE)
  const phase = result.ok ? 'ready' : result.stage === 'cancelled' ? 'cancelled' : 'failed'
  const record = {
    ...op,
    phase,
    reason: result.stage,
    finished: Date.now(),
    newRun: fresh?.runId,
    browserOpened: !!result.reconnected,
  }
  save(opts.resultFile || receipt, record)
  /* 重启历史（C 项）：阶段时间戳来自 run() 填充的 marks 与 op 自身 created/armedAt。
   * marks 中 undefined 的键不覆盖回执已带的值（避免 null 化未跑到的阶段）。 */
  try {
    const { upsert } = await import('./history.js')
    const patch = { ...record }
    for (const [k, v] of Object.entries(marks)) if (v !== undefined) patch[k] = v
    upsert(opts.historyFile || HISTORY_FILE, opts.profile || process.env.DSH_QUICK_RESTART_PROFILE || 'unknown', patch)
  } catch {
    /* 历史写失败不影响回执主流程 */
  }
  return result
}

/* ---------- 入口：仅直接执行时跑主流程（被 import 时只暴露纯函数） ---------- */
let isMain = false
try {
  if (process.argv[1]) {
    const { pathToFileURL } = await import('node:url')
    const { realpathSync } = await import('node:fs')
    isMain = import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href
  }
} catch {
  /* 判定失败按非 main 处理 */
}
if (isMain) {
  supervise().then((r) => process.exit(r?.ok === false ? 1 : 0))
}

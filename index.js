/* dsh-quick-restart · 宿主半片
 *
 * 职责：
 *   1. activate 时把本次会话的 runId / Web 端口写进 ~/.dsh/dsh-quick-restart-state.json，
 *      供重启脚本在 DSH 完全重启后辨认“新会话已就绪”并拿到新端口（端口每次启动随机）。
 *   2. HTTP 路由 /dsh-quick-restart/*：
 *      GET  state            返回当前会话信息（并自愈式补写状态文件）
 *      POST restart          拉起包内 restart.sh 作为脱离进程组的孤儿进程（detached + unref），
 *                            脚本负责“优雅退出 → 等完全退出 → 重新打开 → 浏览器回连新地址”。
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

/* 写状态文件：runId 必写；port 尽力而为（webServer 未监听时为空，GET state 会自愈补写） */
function writeState(ctx) {
  const ws = svcOf(ctx, 'webServer')
  const port = Number.isSafeInteger(ws?.port) ? ws.port : ''
  const record = {
    app: APP_NAME,
    runId: RUN_ID,
    pid: process.pid,
    port: port === '' ? null : port,
    protocol: ws?.protocol || 'http',
    startedAt: new Date().toISOString(),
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

/* 包内 restart.sh 的定位：import.meta.url 在 ESM 下通常已是真实路径；再兜底 profile
 * 安装位置（pnpm link 目标），与 summer-req-board 的目录兜底策略一致。 */
function scriptCandidates() {
  const here = dirname(fileURLToPath(import.meta.url))
  return [
    join(here, 'restart.sh'),
    join(homedir(), '.dsh', 'profiles', 'desktop', 'node_modules', '@summertig', 'dsh-quick-restart', 'restart.sh'),
  ]
}

function armRestart(ctx, from) {
  const script = scriptCandidates().find((p) => existsSync(p))
  if (!script) {
    trace('arm failed', `restart.sh 不存在，候选=${scriptCandidates().join(';')}`)
    return { ok: false, reason: `重启脚本缺失（已尝试 ${scriptCandidates().length} 个候选路径）` }
  }
  try {
    const child = spawn('/bin/zsh', [script, from], {
      cwd: homedir(),
      detached: true,
      stdio: 'ignore',
      env: {
        HOME: process.env.HOME || homedir(),
        USER: process.env.USER || '',
        PATH: '/usr/bin:/bin:/usr/sbin:/sbin',
        DSH_QUICK_RESTART_FROM: from,
      },
    })
    child.unref()
    trace('restart armed', `from=${from} script=${script} orphanPid=${child.pid} runId=${RUN_ID}`)
    return { ok: true, from, script, runId: RUN_ID }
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
    ctx.effect(() => ctx.webServer.register({
      kind: 'prefix',
      path: PREFIX,
      async handler(req, res) {
        const url = new URL(req.url || '/', 'http://dsh.invalid')
        const path = url.pathname
        const method = req.method || 'GET'
        trace('request', `${method} ${path}`)
        try {
          if (method === 'GET' && path === `${PREFIX}/state`) {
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

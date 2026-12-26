/* dsh-quick-restart 单元测试：node --test test/
 *
 * 覆盖：三平台命令构造、状态文件读写、relaunch 目标解析、run() 全流程
 * （fake actions 注入 + 可注入时钟，毫秒级跑完各超时分支）、访问校验纯函数。 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import {
  run, readField, system32, aliveCommand, quitCommand, openBrowserCommand,
  winLaunchCandidates, resolveLaunchTarget, notifyCommand, platformActions,
} from '../restart.js'
import { requestTrustCheck, browserRecentlySeen } from '../index.js'

const tmp = mkdtempSync(join(tmpdir(), 'dqr-test-'))
const stateFile = join(tmp, 'state.json')
function setState(d) { writeFileSync(stateFile, JSON.stringify(d, null, 2)) }
test.after(() => rmSync(tmp, { recursive: true, force: true }))

/* ---------- 平台命令构造 ---------- */

test('aliveCommand: win32 走 tasklist 过滤 exe，darwin 走 /bin/ps，linux 走 /usr/bin/ps', () => {
  const w = aliveCommand('win32')
  assert.equal(w.file, system32('tasklist.exe'))
  assert.deepEqual(w.args, ['/FI', 'IMAGENAME eq DeepSeek Harness.exe', '/FO', 'CSV', '/NH'])
  const m = aliveCommand('darwin')
  assert.equal(m.file, '/bin/ps', 'macOS 的 ps 在 /bin/ps（/usr/bin/ps 不存在）')
  assert.deepEqual(m.args, ['ax', '-o', 'pid=,stat=,ucomm='])
  const l = aliveCommand('linux')
  assert.equal(l.file, '/usr/bin/ps')
})

test('quitCommand: win32 taskkill 不带 /F（发 WM_CLOSE 优雅退出）', () => {
  const w = quitCommand('win32')
  assert.equal(w.file, system32('taskkill.exe'))
  assert.deepEqual(w.args, ['/FI', 'PID ne '+process.pid, '/IM', 'DeepSeek Harness.exe'])
  assert.ok(!w.args.includes('/F'), '带 /F 即强杀，违背任务保护设计')
  const m = quitCommand('darwin')
  assert.equal(m.file, '/usr/bin/osascript')
  assert.match(m.args[1], /tell application "DeepSeek Harness" to quit/)
  const l = quitCommand('linux')
  assert.equal(l.file, '/usr/bin/pkill')
})

test('openBrowserCommand: win32 cmd start 首参为窗口标题占位', () => {
  const w = openBrowserCommand('win32', 'http://127.0.0.1:5275')
  assert.equal(w.file, system32('cmd.exe'))
  assert.deepEqual(w.args, ['/c', 'start', '', 'http://127.0.0.1:5275'])
  assert.deepEqual(openBrowserCommand('darwin', 'u'), { file: '/usr/bin/open', args: ['u'] })
  assert.deepEqual(openBrowserCommand('linux', 'u'), { file: '/usr/bin/xdg-open', args: ['u'] })
})

test('notifyCommand: 仅 darwin 产出命令，win/linux 降级为 null（纯日志）', () => {
  assert.notEqual(notifyCommand('darwin', 'x'), null)
  assert.equal(notifyCommand('win32', 'x'), null)
  assert.equal(notifyCommand('linux', 'x'), null)
})

/* ---------- 状态文件 ---------- */

test('readField: 正常取值 / 缺字段 / 文件不存在 / 损坏 JSON 均不抛', () => {
  setState({ runId: 'r1', port: 5200, appPath: null })
  assert.equal(readField(stateFile, 'runId'), 'r1')
  assert.equal(readField(stateFile, 'appPath'), '')
  assert.equal(readField(join(tmp, 'nope.json'), 'runId'), '')
  writeFileSync(stateFile, '{broken')
  assert.equal(readField(stateFile, 'runId'), '')
})

/* ---------- relaunch 目标解析 ---------- */

test('resolveLaunchTarget: 状态文件 appPath 优先且必须真实存在', () => {
  const fakeExe = join(tmp, 'FakeApp.exe')
  writeFileSync(fakeExe, 'x')
  setState({ runId: 'r1', appPath: fakeExe })
  assert.deepEqual(resolveLaunchTarget('win32', stateFile), { app: fakeExe, kind: 'exec' })
  setState({ runId: 'r1', appPath: join(tmp, 'gone.exe') })
  assert.equal(resolveLaunchTarget('win32', stateFile).app, null)
})

test('resolveLaunchTarget: win32 候选路径兜底（LOCALAPPDATA 可注入）', () => {
  setState({ runId: 'r1' })
  const local = join(tmp, 'fake-local')
  const appDir = join(local, 'Programs', 'DeepSeek Harness')
  mkdirSync(appDir, { recursive: true })
  writeFileSync(join(appDir, 'DeepSeek Harness.exe'), 'x')
  const env = { LOCALAPPDATA: local, ProgramFiles: join(tmp, 'no-pf') }
  assert.equal(resolveLaunchTarget('win32', stateFile, env).app, join(appDir, 'DeepSeek Harness.exe'))
})

test('resolveLaunchTarget: darwin 恒走 LaunchServices openApp，不受状态文件影响', () => {
  setState({ runId: 'r1', appPath: '/tmp/anything' })
  assert.deepEqual(resolveLaunchTarget('darwin', stateFile), { app: 'DeepSeek Harness', kind: 'openApp' })
})

test('winLaunchCandidates: 返回 electron-builder 惯例三条', () => {
  const c = winLaunchCandidates({ LOCALAPPDATA: 'C:\\U\\L', ProgramFiles: 'C:\\PF' })
  assert.equal(c.length, 3)
  assert.equal(c[0], join('C:\\U\\L', 'Programs', 'DeepSeek Harness', 'DeepSeek Harness.exe'))
})

/* ---------- run() 全流程（fake actions + 注入时钟） ---------- */

function fakeActions(over = {}) {
  const calls = { quits: 0, relaunch: 0, opens: [], notify: [] }
  let alive = true
  let newRunSeq = 0
  return {
    calls,
    setAlive(v) { alive = v },
    dshAlive: () => alive,
    quitApp() { calls.quits += 1; over.quitError ? (alive = true) : (alive = false); return over.quitError ? { error: true } : { status: 0 } },
    /* 仿真闭环：relaunch 成功后新宿主激活、插件写新状态文件（runId 必变、带新端口） */
    relaunchApp(file) {
      calls.relaunch += 1
      if (over.relaunchFail) return { ok: false }
      if (!over.relaunchDead) setState({ runId: `new-${++newRunSeq}`, port: 63000 + newRunSeq, appPath: '/fake/app' })
      return { ok: true }
    },
    openBrowser(url) { calls.opens.push(url); return true },
    notify(msg) { calls.notify.push(msg) },
  }
}

const tick = () => ({ now: (() => { let t = 0; return () => (t += 100) })() })
/* 单测日志一律注入临时文件，绝不污染真实诊断日志 ~/.dsh/dsh-quick-restart.log */
const logFile = join(tmp, 'test-restart.log')
const opts = () => ({ stateFile, logFile, sleep: async () => {}, ...tick() })

test('run: browser 主线——退出→重启→新 runId→回连新端口', async () => {
  const a = fakeActions()
  setState({ runId: 'old', port: 5275 })
  const r = await run({ ...opts(), actions: a, stateFile, from: 'browser', ...tick() })
  assert.equal(r.ok, true)
  assert.equal(r.reconnected, true)
  assert.match(r.url, /^http:\/\/127\.0\.0\.1:63\d{3}$/)
  assert.equal(a.calls.opens.length, 1)
  assert.equal(a.calls.opens[0], r.url)
  assert.equal(a.calls.quits, 1)
  assert.equal(a.calls.relaunch, 1)
})

test('run: desktop 且未嘱托回连——relaunch 后不开浏览器', async () => {
  const a = fakeActions()
  setState({ runId: 'old', port: 5275 })
  const r = await run({ ...opts(), actions: a, stateFile, from: 'desktop', ...tick() })
  assert.deepEqual(r, { ok: true, reconnected: false })
  assert.equal(a.calls.opens.length, 0)
  assert.equal(a.calls.relaunch, 1)
})

test('run: desktop 且 RECONNECT=1——混合用户桌面触发也回连', async () => {
  const a = fakeActions()
  setState({ runId: 'old', port: 5275 })
  const prev = process.env.DSH_QUICK_RESTART_RECONNECT
  process.env.DSH_QUICK_RESTART_RECONNECT = '1'
  try {
    const r = await run({ ...opts(), actions: a, stateFile, from: 'desktop', ...tick() })
    assert.equal(r.reconnected, true)
    assert.equal(a.calls.opens.length, 1)
  } finally { prev === undefined ? delete process.env.DSH_QUICK_RESTART_RECONNECT : (process.env.DSH_QUICK_RESTART_RECONNECT = prev) }
})

test('run: 退出失败——stage=quit 并通知', async () => {
  const a = fakeActions({ quitError: true })
  setState({ runId: 'x' })
  const r = await run({ ...opts(), actions: a, stateFile, from: 'browser', ...tick() })
  assert.deepEqual(r, { ok: false, stage: 'quit' })
  assert.ok(a.calls.notify.some((m) => m.includes('退出请求发送失败')))
})

test('run: 90 秒仍存活——stage=quit-wait（任务确认弹窗场景）', async () => {
  const a = fakeActions()
  a.setAlive(true)
  a.quitApp = () => { a.calls.quits += 1; return { status: 0 } } /* 退出请求已发但 App 不退 */
  setState({ runId: 'x' })
  const r = await run({ ...opts(), actions: a, stateFile, from: 'browser', quitTimeoutMs: 0, ...tick() })
  assert.deepEqual(r, { ok: false, stage: 'quit-wait' })
})

test('run: relaunch 失败——stage=relaunch 并通知', async () => {
  const a = fakeActions({ relaunchFail: true })
  setState({ runId: 'x' })
  const r = await run({ ...opts(), actions: a, stateFile, from: 'browser', ...tick() })
  assert.deepEqual(r, { ok: false, stage: 'relaunch' })
  assert.ok(a.calls.notify.some((m) => m.includes('重新启动 DSH 失败')))
})

test('run: 新会话超时未上报——未就绪不能报告成功', async () => {
  const a = fakeActions({ relaunchDead: true }) /* relaunch 成功但宿主没起来报状态 */
  setState({ runId: 'old', port: 5275 })
  const r = await run({ ...opts(), actions: a, from: 'browser', readyTimeoutMs: 0 })
  assert.deepEqual(r, { ok: false, stage: 'ready' })
  assert.equal(a.calls.opens.length, 0)
  assert.ok(a.calls.notify.some((m) => m.includes('未收到新宿主')))
})

test('run: 状态文件带 entryUrl 时回连用它（DSH 0.3.0 token 鉴权场景）', async () => {
  const a = fakeActions()
  a.relaunchApp = (file) => {
    a.calls.relaunch += 1
    setState({ runId: `run-${a.calls.relaunch}`, port: 63929, entryUrl: 'http://127.0.0.1:63929/?token=abc123' })
    return { ok: true }
  }
  setState({ runId: 'old', port: 5275 })
  const r = await run({ ...opts(), actions: a, from: 'browser' })
  assert.equal(r.reconnected, true)
  assert.equal(a.calls.opens[0], 'http://127.0.0.1:63929/?token=abc123')
  assert.equal(r.url, 'http://127.0.0.1:63929/?token=abc123')
})

test('run: entryUrl 缺失时退回裸端口 URL（老 DSH 兼容，行为同 1.0.7）', async () => {
  const a = fakeActions() /* relaunch 默认写 port 不写 entryUrl */
  setState({ runId: 'old', port: 5275 })
  const r = await run({ ...opts(), actions: a, from: 'browser' })
  assert.equal(r.reconnected, true)
  assert.equal(a.calls.opens[0], `http://127.0.0.1:${readField(stateFile, 'port')}`)
})

test('run: tokenLogin=unavailable（DSH 0.3.0+）不弹浏览器——裸地址必 401，弹开纯打扰', async () => {
  const a = fakeActions()
  a.relaunchApp = (file) => {
    a.calls.relaunch += 1
    setState({ runId: `run-${a.calls.relaunch}`, port: 63929, tokenLogin: 'unavailable' })
    return { ok: true }
  }
  setState({ runId: 'old', port: 5275 })
  const r = await run({ ...opts(), actions: a, from: 'browser' })
  assert.deepEqual(r, { ok: true, reconnected: false })
  assert.equal(a.calls.opens.length, 0, '0.3.0 拿不到 token 时不得弹浏览器')
  assert.ok(a.calls.notify.some((m) => m.includes('0.3.0')))
})

test('run: DSH 本来就没跑——跳过退出直接重启', async () => {
  const a = fakeActions()
  a.setAlive(false)
  setState({ runId: 'old', port: 5275 })
  const r = await run({ ...opts(), actions: a, stateFile, from: 'browser', ...tick() })
  assert.equal(r.ok, true)
  assert.equal(a.calls.quits, 0)
  assert.equal(a.calls.relaunch, 1)
})

/* ---------- 真实平台动作冒烟（只读安全操作） ---------- */

test('platformActions.dshAlive: 进程不在时安全返回 false（本平台真实调用）', () => {
  const a = platformActions()
  assert.equal(typeof a.dshAlive(), 'boolean')
})

test('防回归：本平台存活检测命令文件必须真实存在且可执行', () => {
  const cmd = aliveCommand(process.platform)
  const r = spawnSync(cmd.file, cmd.args, { encoding: 'utf8' })
  assert.ok(!r.error, `${cmd.file} 不可执行：${r.error?.message || ''}——命令路径改错会让 dshAlive 永远 false（1.0.8 首测教训）`)
})

/* ---------- index.js 纯函数 ---------- */

test('requestTrustCheck: 回环 Host/白名单 Origin 放行，跨源与公网 Host 拒绝', () => {
  assert.equal(requestTrustCheck({ host: '127.0.0.1:5275' }), null)
  assert.equal(requestTrustCheck({ host: 'localhost:5275' }), null)
  assert.equal(requestTrustCheck({ host: '[::1]:5275' }), null)
  assert.equal(requestTrustCheck({ host: 'evil.com:5275' }).includes('host'), true)
  assert.equal(requestTrustCheck({ origin: 'dsh-app://app' }), null)
  assert.equal(requestTrustCheck({ origin: 'http://127.0.0.1:9999', host: '127.0.0.1:5275' }), null)
  assert.ok(requestTrustCheck({ origin: 'https://evil.com', host: '127.0.0.1:5275' }).includes('origin'))
})

test('browserRecentlySeen: 5 分钟窗口边界（真实量级时间戳）', () => {
  const now = 1_700_000_000_000
  assert.equal(browserRecentlySeen(0, now), false)
  assert.equal(browserRecentlySeen(now - 1, now), true)
  assert.equal(browserRecentlySeen(now - 300_000 + 1, now), true)   /* 差 1ms 在窗内 */
  assert.equal(browserRecentlySeen(now - 300_000, now), false)      /* 恰满 5 分钟在窗外 */
  assert.equal(browserRecentlySeen(now + 5000, now), false)        /* 未来时钟跳变防护 */
  assert.equal(browserRecentlySeen(NaN, now), false)
})

/* ---------- entryUrl 选择纯函数（0.3.0 token 鉴权适配） ---------- */

test('selectEntryUrl: 选带 token 的 entry，无 token/空数组/异常输入返回空串', async () => {
  const { selectEntryUrl } = await import('../index.js')
  assert.equal(selectEntryUrl([{ label: 'dsh web', url: 'http://127.0.0.1:6001/?token=abc', open: true }]), 'http://127.0.0.1:6001/?token=abc')
  assert.equal(selectEntryUrl([{ label: 'x', url: 'http://127.0.0.1:6001/' }]), '')
  assert.equal(selectEntryUrl([]), '')
  assert.equal(selectEntryUrl(null), '')
  assert.equal(selectEntryUrl([{ url: null }]), '')
  /* 多 entry 时选含 token 的那条 */
  assert.equal(selectEntryUrl([{ url: 'http://a/' }, { url: 'http://localhost:5600/?token=t1' }]), 'http://localhost:5600/?token=t1')
})

test('helper and zombies cannot keep the desktop alive on macOS',async()=>{
  const {hasOtherApp}=await import('../restart.js')
  const list='  42 S DeepSeek Harness  \n 99 Z DeepSeek Harness\n5 S Other\n'
  assert.equal(hasOtherApp('darwin',list,42),false)
  assert.equal(hasOtherApp('darwin',list+' 55 S DeepSeek Harness\n',42),true)
})
test('helper on Windows is excluded by PID even when using the same executable',async()=>{
  const {hasOtherApp}=await import('../restart.js')
  const line='"DeepSeek Harness.exe","42","Console","1","123 K"'
  assert.equal(hasOtherApp('win32',line,42),false)
  assert.equal(hasOtherApp('win32',line,99),true)
})
test('macOS standalone node is selected instead of the GUI or wrapper script', async()=>{
  const {helperRuntime}=await import('../index.js')
  const app=join('DSH.app','Contents','MacOS','DeepSeek Harness')
  const node=join('DSH.app','Contents','Resources','runtime','primary-runtime','dependencies','node','bin','node')
  assert.deepEqual(helperRuntime(app,'darwin',file=>file===node),{exe:node,env:{}})
  assert.equal(helperRuntime(app,'darwin',()=>false).env.ELECTRON_RUN_AS_NODE,'1')
})
test('macOS quit requires a matching application PID and executable and uses normal termination',async()=>{
  const {macQuit}=await import('../restart.js')
  const exe='/Applications/DeepSeek Harness.app/Contents/MacOS/DeepSeek Harness'
  const script=macQuit(process.pid+1,exe).args.at(-1)
  assert.match(script,/runningApplicationWithProcessIdentifier/)
  assert.match(script,/app.terminate/)
  assert.doesNotMatch(script,/forceTerminate|window.close/)
  assert.throws(()=>macQuit(process.pid,exe))
  assert.throws(()=>macQuit(1,exe))
})

// Runs only in the temporary npm installation. An isolated child exercises the
// actual installed supervisor. No OS quit, launch or browser command may run.
import assert from 'node:assert/strict'
import child from 'node:child_process'
import { syncBuiltinESMExports } from 'node:module'
import { readFileSync, realpathSync, renameSync, unlinkSync, existsSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { EventEmitter } from 'node:events'

assert.equal(realpathSync(homedir()), realpathSync(process.cwd()))
const pkg = '@summertig/dsh-quick-restart'
const root = join(process.cwd(), 'node_modules', pkg)
const script = join(root, 'restart.js')
const stateFile = join(homedir(), '.dsh', 'dsh-quick-restart-state.json')
const read = (name) => readFileSync(join(root, name), 'utf8')
assert.equal(realpathSync(fileURLToPath(import.meta.resolve(pkg + '/restart.js'))), realpathSync(script))
assert(read('client.js').includes("id: '" + pkg + "'"))
assert(read('cordis.patch.yml').includes("name: '" + pkg + "'"))
assert(!read('index.js').includes('restart.sh'))
assert(read('package.json').includes('"./changes"'))
assert(read('package.json').includes('"./history"'))
const calls = []
const exec = child.execFileSync
child.spawn = (...args) => {
  calls.push(args)
  return Object.assign(new EventEmitter(), {
    pid: 12345,
    unref() {
      calls.push('unref')
    },
  })
}
syncBuiltinESMExports()
const { apply, helperRuntime } = await import(pkg)
const { hasOtherApp } = await import(pkg + '/restart.js')
assert.equal(hasOtherApp('darwin', process.pid + ' S DeepSeek Harness', process.pid), false)
assert.equal(hasOtherApp('darwin', '153 S DeepSeek Harness', 154), true)
const chosen = helperRuntime(join('Test.app', 'Contents', 'MacOS', 'DeepSeek Harness'), 'darwin', () => true)
assert(chosen.exe.endsWith(join('dependencies', 'node', 'bin', 'node')))
assert(!chosen.env.ELECTRON_RUN_AS_NODE)
const routes = new Map()
let busy = true
const cleanups = []
const eventListeners = {}
const ctx = {
  connection: {
    fetch: {
      register(route) {
        assert(!routes.has(route.path))
        routes.set(route.path, route)
        cleanups.push(() => routes.delete(route.path))
      },
    },
  },
  agents: { list: () => (busy ? [{ id: 'a', status: 'running' }] : []) },
  jobs: { list: () => [] },
  webServer: {
    port: 12345,
    register() {
      assert.fail('registered a raw HTTP route')
    },
    getOrigin: () => 'http://127.0.0.1:12345',
  },
  effect(f) {
    const cleanup = f()
    if (typeof cleanup === 'function') cleanups.push(cleanup)
  },
  inject(_, f) {
    f(ctx)
  },
  on(name, listener) {
    ;(eventListeners[name] ??= []).push(listener)
    return () => {
      eventListeners[name] = (eventListeners[name] || []).filter((l) => l !== listener)
    }
  },
  emit() {},
}
assert.throws(() => apply({ ...ctx, connection: {} }), /Connection Fetch API required/)
apply(ctx)
const prefix = '/api/dsh-quick-restart/'
assert.deepEqual(
  [...routes.values()].map((r) => [r.path, r.methods, r.requestBody]),
  ['state', 'restart', 'cancel', 'history', 'history-clear', 'selfcheck'].map((s) => [
    prefix + s,
    [s === 'state' || s === 'history' || s === 'selfcheck' ? 'GET' : 'POST'],
    'buffered',
  ]),
)
async function request(path, data, origin = 'dsh-app://app') {
  const route = routes.get(prefix + path)
  const req = new Request('http://127.0.0.1' + route.path, {
    method: data ? 'POST' : 'GET',
    headers: { host: '127.0.0.1', origin },
    body: data ? JSON.stringify(data) : undefined,
  })
  const response = await route.fetch(req)
  assert.equal(response.headers.get('cache-control'), 'no-store')
  return response.json()
}
for (const path of ['state', 'restart', 'cancel']) {
  assert.deepEqual(await request(path, path === 'state' ? null : {}, 'https://example.org'), {
    ok: false,
    reason: 'forbidden',
  })
}
assert.equal((await request('restart', { mode: 'now', sessionId: 'a'.repeat(20001) })).reason, 'invalid')
assert.equal(calls.length, 0)
const advance = (ms) => {
  const old = Date.now()
  Date.now = () => old + ms
}
const state = await request('state')
assert.deepEqual(state.work.ids, ['a'])
assert(!('entryUrl' in state || 'appPath' in state))
/* 1.2.0：待生效变更经公开事件进入 state 白名单字段。 */
assert.deepEqual(state.changes, { count: 0, items: [] })
const emitOperation = (event) => {
  for (const listener of eventListeners['plugin-manager/operation'] || []) listener(event)
}
emitOperation({ phase: 'settled', application: 'restart-required', target: '@x/demo', version: '2.0.0', stage: 'install', changed: true })
const withChange = await request('state')
assert.equal(withChange.changes.count, 1)
assert.deepEqual(
  Object.keys(withChange.changes.items[0]).sort(),
  ['at', 'from', 'kind', 'restartReason', 'stage', 'target', 'to', 'verdict'],
)
emitOperation({ phase: 'settled', application: 'applied', target: '@x/demo' })
assert.equal((await request('state')).changes.count, 0)
/* 历史与自检按需路由；输出白名单字段。 */
assert.deepEqual(await request('history'), { ok: true, profile: 'unknown', entries: [], summary: { samples: 0, averageMs: null } })
const check = await request('selfcheck')
const checkText = JSON.stringify(check)
assert.equal(check.checks.helper, 'ok')
assert.match(checkText, /"admitted"/)
assert.doesNotMatch(checkText, /appPath|execPath|entryUrl|token|homedir|\/Users\//)
assert.deepEqual(await request('history-clear', {}), { ok: true, profile: 'unknown', reason: null })
const post = (mode) =>
  request('restart', { client: 'desktop', sessionId: 'original', mode, runId: state.runId })
assert.equal((await post('idle')).reason, 'changed')
advance(2000)
const waiting = await post('wait')
assert.equal(waiting.operation.phase, 'waiting')
assert.equal((await post('now')).operation.id, waiting.operation.id)
assert.equal(calls.length, 0)
assert((await request('cancel', { id: waiting.operation.id })).ok)
advance(2000)
busy = false
const [res, duplicate] = await Promise.all([post('idle'), post('idle')])
assert(res.ok)
assert.equal(res.operation.id, duplicate.operation.id)
assert.equal(calls.length, 2)
const [[exe, args, options], unref] = calls
assert.equal(exe, process.execPath)
assert.equal(realpathSync(args[0]), realpathSync(script))
assert.equal(args[1], 'desktop')
assert.equal(options.env.ELECTRON_RUN_AS_NODE, '1')
assert.equal(options.env.DSH_QUICK_RESTART_RECONNECT, '0')
assert.equal(options.detached, true)
assert.equal(unref, 'unref')
assert((await request('cancel', { id: res.operation.id })).ok)
assert(!existsSync(options.env.DSH_QUICK_RESTART_TICKET))
advance(2000)
const code = `
import { supervise } from '@summertig/dsh-quick-restart/restart.js'
import { writeFileSync } from 'node:fs'
let alive=true
const result=await supervise({from:'desktop', historyFile: process.env.DQR_HISTORY_FILE, profile: 'unknown', actions:{
  dshAlive:()=>alive,
  quitApp(){alive=false;return {status:0}},
  relaunchApp(file){writeFileSync(file,JSON.stringify({runId:'fresh',port:23456}));return {ok:true}},
}})
console.log(JSON.stringify(result))
`
writeFileSync('helper.mjs', code)
function simulate(opts) {
  return JSON.parse(
    exec(process.execPath, ['helper.mjs'], {
      env: {
        ...process.env,
        ...opts.env,
        USERPROFILE: homedir(),
        DQR_HISTORY_FILE: join(homedir(), '.dsh', 'dsh-quick-restart-history.json'),
      },
      encoding: 'utf8',
      timeout: 8000,
    }),
  )
}
assert.equal(simulate(options).stage, 'cancelled')
assert((await post('now')).ok)
assert(simulate(calls[2][2]).ok)
assert.equal(JSON.parse(readFileSync(stateFile)).runId, 'fresh')
const result = JSON.parse(readFileSync(join(homedir(), '.dsh', 'dsh-quick-restart-receipt.json')))
assert.equal(result.phase, 'ready')
assert.equal(result.sessionId, 'original')
/* 1.2.0：助手路径同时写重启历史（隔离 HOME 下按 profile 落盘）。 */
const historyFile = join(homedir(), '.dsh', 'dsh-quick-restart-history.json')
const historyEntry = JSON.parse(readFileSync(historyFile))
const readyEntry = historyEntry.unknown.find((e) => e.phase === 'ready')
assert(readyEntry, 'ready history entry')
assert.ok(readyEntry.quitDoneAt >= 0 && readyEntry.readyAt >= readyEntry.launchAt)
assert.ok(historyEntry.unknown.every((e) => ['ready', 'cancelled', 'failed', 'expired'].includes(e.phase)))
for (const f of cleanups.splice(0)) f()
assert.equal(routes.size, 0)
apply(ctx)
unlinkSync(script)
const missing = await post('now')
assert.equal(missing.reason, 'missing')
assert.equal(calls.length, 4)
for (const f of cleanups.splice(0)) f()
assert.equal(routes.size, 0)
/* T12：新增依赖文件缺失时导入明确失败（拒绝静默半加载）。 */
const historyModule = join(root, 'history.js')
const historyBackup = historyModule + '.bak'
renameSync(historyModule, historyBackup)
let importFailed = false
try {
  await import('file://' + historyModule)
} catch {
  importFailed = true
}
assert(importFailed, 'missing history.js must fail the import')
renameSync(historyBackup, historyModule)
console.log(
  'Installed bundle passed: state, busy/idle, schedule, duplicate, cancel, child supervisor, ready receipt, history, changes events, selfcheck whitelist, missing script and module',
)

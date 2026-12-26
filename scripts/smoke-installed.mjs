// Runs only in the temporary npm installation. An isolated child exercises the
// actual installed supervisor. No OS quit, launch or browser command may run.
import assert from 'node:assert/strict'
import child from 'node:child_process'
import { syncBuiltinESMExports } from 'node:module'
import { readFileSync, realpathSync, unlinkSync, existsSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { Readable } from 'node:stream'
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
let route,
  busy = true
const cleanups = []
const ctx = {
  agents: { list: () => (busy ? [{ id: 'a', status: 'running' }] : []) },
  jobs: { list: () => [] },
  webServer: {
    port: 12345,
    register(r) {
      route = r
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
  on() {},
  emit() {},
}
apply(ctx)
assert.equal(route.path, '/dsh-quick-restart')
async function request(path, data) {
  const req = Object.assign(Readable.from(data ? [Buffer.from(JSON.stringify(data))] : []), {
    url: route.path + '/' + path,
    method: data ? 'POST' : 'GET',
    headers: { host: '127.0.0.1' },
  })
  const res = {
    setHeader() {},
    end(data) {
      this.body = JSON.parse(data)
    },
  }
  await route.handler(req, res)
  return res.body
}
const advance = (ms) => {
  const old = Date.now()
  Date.now = () => old + ms
}
const state = await request('state')
assert.deepEqual(state.work.ids, ['a'])
assert(!('entryUrl' in state || 'appPath' in state))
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
const result=await supervise({from:'desktop', actions:{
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
      env: { ...process.env, ...opts.env, USERPROFILE: homedir() },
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
for (const f of cleanups) f()
apply(ctx)
unlinkSync(script)
const missing = await post('now')
assert.equal(missing.reason, 'missing')
assert.equal(calls.length, 4)
for (const f of cleanups) f()
console.log(
  'Installed bundle passed: state, busy/idle, schedule, duplicate, cancel, child supervisor, ready receipt, missing script',
)

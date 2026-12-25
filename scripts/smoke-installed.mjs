// Copied into a fresh npm project. Never invoke the user's desktop application.
import assert from 'node:assert/strict'
import child from 'node:child_process'
import { syncBuiltinESMExports } from 'node:module'
import { readFileSync, realpathSync, unlinkSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { fileURLToPath } from 'node:url'

assert.equal(realpathSync(homedir()), realpathSync(process.cwd()))
const pkg = '@summertig/dsh-quick-restart'
const root = join(process.cwd(), 'node_modules', pkg)
const script = join(root, 'restart.js')
const read = name => readFileSync(join(root, name), 'utf8')
assert.equal(realpathSync(fileURLToPath(import.meta.resolve(pkg + '/restart.js'))), realpathSync(script))
assert(read('client.js').includes("id: '" + pkg + "'"))
assert(read('cordis.patch.yml').includes("name: '" + pkg + "'"))
assert(!read('index.js').includes('restart.sh'))
const calls = []
child.spawn = (...args) => {
  calls.push(args)
  return { pid: 12345, unref() { calls.push('unref') } }
}
syncBuiltinESMExports()
const { apply } = await import(pkg)
let route
apply({
  webServer: { register(r) { route = r }, getOrigin: () => 'http://127.0.0.1:12345' },
  effect: f => f(), inject() {}, on() {}, emit() {},
})
assert.equal(route.path, '/dsh-quick-restart')
async function post() {
  const req = Object.assign(Readable.from([Buffer.from('{"client":"desktop"}')]), {
    url: '/dsh-quick-restart/restart', method: 'POST', headers: { host: '127.0.0.1' },
  })
  const res = { setHeader() {}, end(data) { this.body = JSON.parse(data) } }
  await route.handler(req, res)
  return res
}
const res = await post()
assert.equal(res.statusCode, 200)
assert.equal(res.body.ok, true)
const [[exe, args, options], unref] = calls
assert.equal(exe, process.execPath)
assert.equal(realpathSync(args[0]), realpathSync(script))
assert.equal(args[1], 'desktop')
assert.equal(options.env.ELECTRON_RUN_AS_NODE, '1')
assert.equal(options.env.DSH_QUICK_RESTART_RECONNECT, '0')
assert.equal(options.detached, true)
assert.equal(unref, 'unref')
const { run } = await import(pkg + '/restart.js')
let alive = true
const events = []
const result = await run({ from: 'desktop', actions: {
  dshAlive: () => alive,
  quitApp() { alive = false; events.push('quit') },
  relaunchApp() { events.push('launch'); return { ok: true } },
} })
assert(result.ok)
assert.deepEqual(events, ['quit', 'launch'])
unlinkSync(script)
const missing = await post()
assert.equal(missing.statusCode, 500)
assert.match(missing.body.reason, /重启脚本缺失/)
assert.equal(calls.length, 2)
console.log('Installed POST /restart, spawn contract, simulated quit/relaunch and missing-script handling passed')

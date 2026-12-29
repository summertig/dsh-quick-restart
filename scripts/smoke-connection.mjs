// Only run in the isolated install created by check-connection.mjs.
// The credential provider uses fixture identities. Admission, routing and owner checks are DSH's.
import assert from 'node:assert/strict'
import { realpathSync } from 'node:fs'
import { homedir } from 'node:os'
import { createRequire } from 'node:module'
import { Context } from '@deepseek-ai/cordis'
import * as DSH from '@deepseek-ai/dsh-client-connection'
import { apply, inject } from '@summertig/dsh-quick-restart'
const version = process.argv[2]
assert.equal(realpathSync(homedir()), realpathSync(process.cwd()))
assert.equal(
  createRequire(import.meta.url)('@deepseek-ai/dsh-client-connection/package.json').version,
  version,
)
assert(inject.includes('connection'))
const ctx = new Context()
const modern = version.startsWith('0.3.')
const auth = modern ? new DSH.ConnectionAuthentication(ctx) : null
const signedIn = (req) => req.headers.cookie === 'session=fixture'
const service = new DSH.HostConnectionService(ctx, [], {
  isAuthenticated: signedIn,
  authenticateApi: () => undefined,
})
const owner = service.createPeer({ principal: { kind: 'owner' } })
auth?.register({ authenticate: (req) => (signedIn(req) ? owner : undefined) })
const api = service.createSharedFetchHandler(DSH.API_PATH)
const prefix = '/api/dsh-quick-restart/'
const origin = 'http://127.0.0.1:3210'
let inspections = 0
const cleanup = []
const plugin = {
  connection: ctx.connection,
  webServer: {
    port: 3210,
    getOrigin: () => origin,
    register() {
      assert.fail('raw route')
    },
  },
  agents: {
    list() {
      inspections++
      return [{ id: 'fixture', status: 'running' }]
    },
  },
  jobs: { list: () => [] },
  inject(names, f) {
    f(plugin)
  },
  effect(f) {
    cleanup.push(f())
  },
  on() {},
}
const req = (name, body) =>
  new Request(origin + prefix + name, body ? { method: 'POST', body: JSON.stringify(body) } : {})
const browser = (name, body, cookie) => {
  const headers = { host: '127.0.0.1:3210', origin, cookie }
  const admission = service.admit({ headers })
  if ('rejection' in admission) return new Response(null, { status: admission.rejection })
  return api.fetch(new Request(req(name, body), { headers }), admission.peer)
}
try {
  apply(plugin)
  for (const [name, body] of [
    ['state', null],
    ['restart', { mode: 'wait' }],
    ['cancel', { id: 'fixture' }],
    ['history', null],
    ['history-clear', {}],
    ['selfcheck', null],
  ]) {
    assert.equal((await browser(name, body, '')).status, 401)
    assert.equal((await api.fetch(req(name, body), { principal: { kind: 'guest' } })).status, 403)
  }
  assert.equal(inspections, 0)
  assert.equal((await api.fetch(new Request(origin + '/dsh-quick-restart/state'), owner)).status, 404)
  assert.equal((await api.fetch(req('restart'), owner)).status, 404)
  const state = await (await api.fetch(req('state'), owner)).json()
  assert.deepEqual(state.work.ids, ['fixture'])
  assert.deepEqual(state.changes, { count: 0, items: [] })
  /* 新路由按需读取且同样受所有者准入保护；诊断输出白名单字段。 */
  const history = await (await api.fetch(req('history'), owner)).json()
  assert.equal(history.ok, true)
  assert.ok(Array.isArray(history.entries))
  const check = await (await api.fetch(req('selfcheck'), owner)).json()
  const checkText = JSON.stringify(check)
  assert.match(checkText, /"admitted"/)
  assert.doesNotMatch(checkText, /appPath|execPath|entryUrl|token|homedir|\/Users\//)
  const cookie = 'session=fixture'
  const wait = await (await browser('restart', { mode: 'wait', runId: state.runId }, cookie)).json()
  assert.equal(wait.operation.phase, 'waiting')
  const data = { id: wait.operation.id }
  assert.equal((await browser('cancel', data, '')).status, 401)
  const current = await (await browser('state?brief=1', null, cookie)).json()
  assert.equal(current.operation.phase, 'waiting')
  assert.equal((await (await api.fetch(req('cancel', data), owner)).json()).operation.phase, 'cancelled')
  console.log(
    'PASS DSH ' +
      version +
      ' Connection: authenticated browser and in-process owner, denied requests, schedule and cancel',
  )
} finally {
  for (const fn of cleanup) await fn?.()
  await owner.dispose()
  await ctx.fiber.dispose()
}

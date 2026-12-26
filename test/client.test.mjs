import test from 'node:test'
import assert from 'node:assert/strict'
import vm from 'node:vm'
import { readFileSync } from 'node:fs'
const source = readFileSync(
  new URL(
    process.env.DQR_INSTALLED ? './node_modules/@summertig/dsh-quick-restart/client.js' : '../client.js',
    import.meta.url,
  ),
  'utf8',
)
const flush = () => new Promise((resolve) => setImmediate(resolve))
async function ui(busy = true) {
  const calls = [],
    timers = [],
    opened = []
  const env = { calls, opened, fail: '', work: { known: true, ids: busy ? ['a'] : [], background: 0 } }
  const hooks = []
  let cursor = 0
  const react = {
    createElement: (type, props, ...children) => ({ type, props, children }),
    useEffect() {},
    useRef() {
      return (hooks[cursor++] ??= {})
    },
    useState(initial) {
      const i = cursor++
      if (!(i in hooks)) hooks[i] = initial
      return [
        hooks[i],
        (value) => {
          hooks[i] = value
        },
      ]
    },
  }
  let factory, mount
  const listeners = {}
  env.input = () => listeners.keydown({ isTrusted: true })
  vm.runInNewContext(source, {
    window: {
      innerWidth: 600,
      innerHeight: 400,
      addEventListener(k, f) {
        listeners[k] = f
      },
      __ModuleLoader__: {
        load(m) {
          factory = m.factory
        },
      },
    },
    Date: { now: () => env.now || 0 },
    navigator: { language: 'zh' },
    location: { protocol: 'dsh-app:' },
    URLSearchParams,
    setTimeout: (f, ms) => setTimeout(f, ms).unref(),
    clearTimeout,
    AbortController,
    setInterval(f) {
      timers.push(f)
    },
    clearInterval() {},
    async fetch(url, options) {
      const body = JSON.parse(options.body || '{}')
      calls.push([url, body])
      if (env.denied && url.endsWith('/restart')) return { ok: false, status: env.denied }
      if (url.split('?')[0].endsWith(env.fail || 'none')) throw Error('offline')
      if (url.endsWith('/restart'))
        env.op = { id: 'one', mode: body.mode, phase: body.mode === 'wait' ? 'waiting' : 'quitting' }
      if (url.endsWith('/cancel'))
        env.op = { id: 'one', mode: env.op.mode, phase: 'cancelled', reason: 'cancelled' }
      return { ok: true, json: async () => ({ ok: true, work: env.work, runId: 'host', operation: env.op }) }
    },
  })
  factory((n) => (n === 'react' ? react : {})).apply({
    slots: {
      inject(_, f) {
        f()
      },
      register(_, f) {
        mount = f
      },
    },
    sessions: {
      list: {
        getSnapshot: () => ({
          phase: 'ready',
          ids: ['a', 'b'],
          byId: { a: { displayTitle: '构建任务' }, b: { retainedBy: { mainView: 1 } } },
        }),
      },
    },
    effect(f) {
      f()
    },
    inject(_, f) {
      f({ uiWorkspace: { openSession: (id) => opened.push(id) } })
    },
  })
  await flush()
  const render = () => {
    cursor = 0
    const el = mount()
    return el.type(el.props)
  }
  function walk(el) {
    return !el || typeof el !== 'object' ? [] : [el, ...(el.children || []).flat(Infinity).flatMap(walk)]
  }
  env.button = (label) => {
    const b = walk(render()).find(
      (x) =>
        x.type === 'button' &&
        (x.props.title === label || x.props['aria-label'] === label || x.children.includes(label)),
    )
    assert(b, label)
    return b.props
  }
  env.click = (label) => {
    const b = env.button(label)
    assert(!b.disabled)
    return b.onClick()
  }
  env.text = () => JSON.stringify(render())
  env.poll = timers[0]
  env.posts = () => calls.filter((c) => c[0].endsWith('/restart'))
  return env
}
test('busy choices, current session, background reservation and actual cancel POST', async () => {
  const u = await ui()
  await u.click('重启 DSH')
  assert.match(u.text(), /构建任务/)
  assert.match(u.text(), /到期只取消预约，不会强制重启/)
  assert.equal(u.posts().length, 0)
  await u.click('任务结束后重启')
  assert.equal(u.posts()[0][1].sessionId, 'b')
  assert.equal(u.posts()[0][1].mode, 'wait')
  assert.match(u.text(), /qr-badge/)
  assert.doesNotMatch(u.text(), /qr-status|qr-mask/)
  await u.poll()
  const before = u.calls.length
  await u.click('撤销预约')
  assert.equal(u.calls.length, before + 1)
  assert.doesNotMatch(u.text(), /qr-status|qr-badge|qr-mask/)
  assert.equal(u.calls.at(-1)[1].id, 'one')
  assert.doesNotMatch(u.text(), /qr-mask/)
})
test('fast double click sends only one request and manual revoke closes status', async () => {
  const u = await ui(false)
  const click = u.button('重启 DSH').onClick
  const first = click()
  click()
  assert.match(u.text(), /"disabled":true/)
  await first
  assert.equal(u.posts().length, 1)
  assert.equal(u.posts()[0][1].mode, 'idle')
  await u.click('撤销自动重开')
  assert.doesNotMatch(u.text(), /qr-status|qr-badge/)
  assert.equal(u.calls.at(-1)[1].id, 'one')
})
test('POST failure and transient GET failure never trap UI or replay POST', async () => {
  const u = await ui(false)
  u.fail = '/restart'
  await u.click('重启 DSH')
  assert.match(u.text(), /查看状态/)
  u.fail = '/state'
  await u.poll()
  assert.match(u.text(), /返回会话/)
  u.fail = ''
  await u.click('查看状态')
  assert.equal(u.posts().length, 1)
  assert.doesNotMatch(u.text(), /qr-overlay/)
})
test('ready receipt restores existing session once without submitting new work', async () => {
  const u = await ui(false)
  u.op = { id: 'op', phase: 'ready', from: 'desktop', sessionId: 'a' }
  await u.poll()
  await u.poll()
  assert.deepEqual(u.opened, ['a'])
  assert.doesNotMatch(u.text(), /qr-status/)
  assert.equal(u.posts().length, 0)
})

test('desktop input revokes pending relaunch, but typing while scheduled does not', async () => {
  const u = await ui()
  await u.click('重启 DSH')
  await u.click('任务结束后重启')
  u.input()
  await flush()
  assert.equal(u.calls.at(-1)[1].mode, 'wait')
  u.op.phase = 'quitting'
  await u.poll()
  u.input()
  await flush()
  assert.equal(u.calls.at(-1)[0], '/api/dsh-quick-restart/cancel')
})
test('unknown tasks and active installation cannot silently trigger a restart', async () => {
  const u = await ui(false)
  u.work.known = false
  await u.click('重启 DSH')
  assert(u.button('任务结束后重启').disabled)
  assert.equal(u.posts().length, 0)
  u.work.installing = true
  await u.poll()
  assert(u.button('立即重启').disabled)
})
test('explicit now from busy menu goes to the host exactly once', async () => {
  const u = await ui()
  await u.click('重启 DSH')
  await u.click('立即重启')
  assert.equal(u.posts().length, 1)
  assert.equal(u.posts()[0][1].mode, 'now')
  assert.doesNotMatch(u.text(), /qr-mask|qr-status/)
  assert.equal(u.button('撤销自动重开').className, 'qr-head-btn')
  await u.click('撤销自动重开')
  assert.equal(u.calls.at(-1)[0], '/api/dsh-quick-restart/cancel')
  assert.equal(u.posts().length, 1)
  assert.doesNotMatch(u.text(), /qr-badge|qr-status/)
})

test('failed revoke and quit timeout stay visible after a quiet restart request', async () => {
  const u = await ui(false)
  await u.click('重启 DSH')
  assert.doesNotMatch(u.text(), /qr-status/)
  u.fail = '/cancel'
  await u.click('撤销自动重开')
  assert.match(u.text(), /qr-status.*查看状态/)
  u.op = { id: 'one', phase: 'expired', reason: 'quit-wait' }
  await u.poll()
  assert.match(u.text(), /qr-status.*未检测到退出/)
  assert.doesNotMatch(u.text(), /qr-badge/)
  u.op = { id: 'two', phase: 'ready', reason: 'browser' }
  await u.poll()
  assert.match(u.text(), /qr-status.*浏览器未打开/)
})

test('other windows see only the badge, stale cancellation never starts another restart', async () => {
  const u = await ui(false)
  u.op = { id: 'foreign', mode: 'wait', phase: 'waiting' }
  await u.poll()
  assert.match(u.text(), /qr-badge/)
  assert.doesNotMatch(u.text(), /qr-status/)
  u.fail = '/cancel'
  await u.click('撤销预约')
  assert.equal(u.calls.at(-1)[1].id, 'foreign')
  assert.match(u.text(), /查看状态/)
  assert.equal(u.posts().length, 0)
})

test('scheduled hover tracks live rows, hides stale data and keeps one-click cancellation', async () => {
  const u = await ui()
  await u.click('重启 DSH')
  await u.click('任务结束后重启')
  const anchor = { currentTarget: { getBoundingClientRect: () => ({ right: 580, bottom: 35 }) } }
  assert.doesNotMatch(u.text(), /tooltip/)
  const before = u.calls.length
  u.button('撤销预约').onMouseEnter(anchor)
  assert.equal(u.calls.length, before)
  assert.match(u.text(), /tooltip.*构建任务.*运行中/)
  u.work = {
    known: true,
    ids: ['a'],
    queued: ['a'],
    background: 1,
    backgroundJobs: [{ owner: 'a', status: 'stopping' }],
  }
  await u.poll()
  assert.match(u.text(), /2 项.*构建任务.*排队中.*后台作业 1 · 构建任务.*正在停止/)
  u.fail = '/state'
  await u.poll()
  assert.doesNotMatch(u.text(), /构建任务/)
  u.fail = ''
  u.work = { known: true, ids: [], background: 0 }
  await u.poll()
  assert.match(u.text(), /连续空闲 5 秒后重启/)
  u.button('撤销预约').onBlur()
  assert.doesNotMatch(u.text(), /tooltip/)
  u.button('撤销预约').onFocus(anchor)
  assert.match(u.text(), /tooltip/)
  await u.click('撤销预约')
  assert.doesNotMatch(u.text(), /tooltip|qr-badge|qr-status/)
})

test('hover uses host time, separates expiry from idle recheck and never dispatches', async () => {
  const u = await ui()
  u.op = { id: 'clock', phase: 'waiting', serverNow: 9000000, deadline: 10800000, idleCheckAt: null }
  await u.poll()
  u.button('撤销预约').onMouseEnter({
    currentTarget: { getBoundingClientRect: () => ({ right: 580, bottom: 35 }) },
  })
  assert.match(u.text(), /预约剩余 30:00 · 到期只取消预约，不会强制重启/)
  u.now = 1000
  assert.match(u.text(), /预约剩余 29:59/)
  u.work.ids = []
  u.op.serverNow += 1000
  u.op.idleCheckAt = u.op.serverNow + 4000
  await u.poll()
  assert.match(u.text(), /距重启约 4 秒 · 有新任务就继续等待/)
  u.work.ids = ['a']
  await u.poll()
  assert.doesNotMatch(u.text(), /距重启约/)
  u.now = 1800000
  assert.match(u.text(), /预约时间已到，正在确认结果/)
  u.op = { ...u.op, phase: 'expired', reason: 'timeout' }
  await u.poll()
  assert.match(u.text(), /预约已到期，已自动取消。DSH 未重启，运行中的任务不受影响/)
  assert.doesNotMatch(u.text(), /qr-badge|tooltip/)
  assert.equal(u.posts().length, 0)
})

test('admission errors never fall back to raw routes or retry a restart', async () => {
  for (const status of [401, 403]) {
    const u = await ui(false)
    u.denied = status
    await u.click('重启 DSH')
    assert.match(u.text(), status === 401 ? /重新登录/ : /所有者会话/)
    await u.poll()
    assert.ok(u.calls.every(([url]) => url.startsWith('/api/dsh-quick-restart/')))
    assert.equal(u.posts().length, 1)
  }
})

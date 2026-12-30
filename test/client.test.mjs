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
  env.changes = null
  env.history = null
  env.selfcheck = null
  env.cleanups = []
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
    Date: (() => {
      const Real = Date
      function Fake(...args) {
        return args.length ? new Real(...args) : new Real(env.now || 0)
      }
      Fake.now = () => env.now || 0
      Fake.prototype = Real.prototype
      return Fake
    })(),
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
      if (url.endsWith('/history'))
        return { ok: true, json: async () => ({ ok: true, profile: 'desktop', entries: env.history || [], summary: { samples: 0, averageMs: null } }) }
      if (url.endsWith('/history-clear')) return { ok: true, json: async () => ({ ok: true }) }
      if (url.endsWith('/selfcheck'))
        return {
          ok: true,
          json: async () =>
            env.selfcheck || {
              ok: true,
              checks: { helper: 'ok', connection: 'admitted', tasks: 'known', installLock: 'free' },
              receipt: null,
              advice: '',
              versions: { plugin: '1.2.0', dsh: '0.4.0-rc.1', platform: 'darwin' },
            },
        }
      return {
        ok: true,
        json: async () => ({
          ok: true,
          work: env.work,
          runId: 'host',
          operation: env.op,
          changes: env.changes || { count: 0, items: [] },
        }),
      }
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
      const cleanup = f()
      if (typeof cleanup === 'function') env.cleanups.push(cleanup)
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
  env.render = render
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
  env.anchor = { currentTarget: { getBoundingClientRect: () => ({ right: 580, bottom: 35 }) } }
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
  assert.doesNotMatch(u.text(), /qr-work/)
  const before = u.calls.length
  u.button('撤销预约').onMouseEnter(anchor)
  /* 1.2.0：悬停打开即读一次（免预约查看任务清单的新语义）。 */
  assert.equal(u.calls.length, before + 1)
  await flush()
  assert.match(u.text(), /qr-work.*构建任务.*运行中/)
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
  assert.doesNotMatch(u.text(), /qr-work/)
  u.button('撤销预约').onFocus(anchor)
  assert.match(u.text(), /qr-work/)
  await u.click('撤销预约')
  assert.doesNotMatch(u.text(), /qr-work|qr-badge|qr-status/)
})

test('hover uses host time, separates expiry from idle recheck and never dispatches', async () => {
  const u = await ui()
  u.op = { id: 'clock', phase: 'waiting', serverNow: 9000000, deadline: 10800000, idleCheckAt: null }
  await u.poll()
  u.button('撤销预约').onMouseEnter({
    currentTarget: { getBoundingClientRect: () => ({ right: 580, bottom: 35 }) },
  })
  /* 悬停触发的即时读取完成后，后续 poll 才能真正执行（mock 环境时序）。 */
  await flush()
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

test('T04 idle hover shows an empty-state tooltip without any restart request', async () => {
  const u = await ui(false)
  u.button('重启 DSH').onMouseEnter(u.anchor)
  await flush()
  assert.match(u.text(), /当前没有任务 · 点击重启 DSH/)
  assert.match(u.text(), /重启记录/)
  assert.doesNotMatch(u.text(), /qr-dot|qr-badge|项变更/)
  assert.equal(u.posts().length, 0)
  u.button('重启 DSH').onBlur()
  assert.doesNotMatch(u.text(), /qr-work/)
  /* Tab 聚焦同样打开且零请求副作用。 */
  u.button('重启 DSH').onFocus(u.anchor)
  assert.match(u.text(), /当前没有任务/)
  u.button('重启 DSH').onBlur()
})

test('T01/B pending changes render as their own line with a dot, never as tasks', async () => {
  const u = await ui(false)
  u.changes = {
    count: 2,
    items: [
      { target: '@x/plugin-a', kind: 'update', verdict: 'restart', from: '1.0.0', to: '1.1.0', stage: 'install', at: 1 },
      { target: '@x/plugin-b', kind: 'install', verdict: 'restart', from: null, to: '0.3.0', stage: 'install', at: 2 },
      { target: '@x/plugin-c', kind: 'toggle', verdict: 'unknown', stage: 'enable', at: 3 },
    ],
  }
  await u.poll()
  assert.match(u.text(), /qr-dot/)
  assert.doesNotMatch(u.text(), /qr-badge/)
  u.button('重启 DSH').onMouseEnter(u.anchor)
  await flush()
  assert.match(u.text(), /2 项变更需要重启/)
  assert.match(u.text(), /@x\/plugin-a/)
  assert.match(u.text(), /1\.0\.0 → 1\.1\.0/)
  assert.match(u.text(), /升级/)
  assert.match(u.text(), /安装/)
  assert.match(u.text(), /另有 1 项变更暂时无法确认/)
  /* 变更与任务分行：空闲时变更行出现，不冒充任务。 */
  assert.match(u.text(), /当前没有任务/)
  assert.equal(u.posts().length, 0)
})

test('T05 unreachable tasks never render as idle; quick hover churn stays bounded', async () => {
  const u = await ui(false)
  u.work.known = false
  await u.poll()
  u.button('重启 DSH').onMouseEnter(u.anchor)
  await flush()
  assert.match(u.text(), /暂时无法读取任务 · 请稍后重查/)
  assert.doesNotMatch(u.text(), /当前没有任务/)
  assert.doesNotMatch(u.text(), /qr-dot/)
  assert.equal(u.posts().length, 0)
  /* 快速移入移出：在途请求共享，请求数不随次数线性增长。 */
  u.work.known = true
  const before = u.calls.length
  for (let i = 0; i < 5; i++) {
    u.button('重启 DSH').onMouseEnter(u.anchor)
    u.button('重启 DSH').onMouseLeave()
  }
  await flush()
  assert.ok(u.calls.length - before <= 2, `expected bounded requests, got ${u.calls.length - before}`)
  u.button('重启 DSH').onBlur()
})

test('B task rows jump to sessions on click without triggering a restart', async () => {
  const u = await ui(true)
  u.button('重启 DSH').onMouseEnter(u.anchor)
  await flush()
  const row = (() => {
    function walk(el) {
      return !el || typeof el !== 'object' ? [] : [el, ...(el.children || []).flat(Infinity).flatMap(walk)]
    }
    return walk(u.render()).find((x) => x.type === 'button' && x.props.className === 'qr-row-link')
  })()
  assert(row, 'qr-row-link')
  row.props.onClick()
  assert.deepEqual(u.opened, ['a'])
  assert.equal(u.posts().length, 0)
})

test('C history panel: load on demand, stage timings, average, back, clear', async () => {
  const u = await ui(false)
  u.history = [
    {
      id: 'op9',
      phase: 'ready',
      reason: 'ready',
      created: 1000,
      armedAt: 3000,
      quitDoneAt: 8000,
      launchAt: 8100,
      readyAt: 12000,
      finished: 12100,
      newRun: 'n-1',
      changesCheck: { at: 1, results: [{ target: '@x/p', kind: 'update', verdict: 'verified', expected: '2.0.0', found: { version: '2.0.0' } }] },
    },
    { id: 'op8', phase: 'failed', reason: 'relaunch', created: 100, finished: 600 },
  ]
  u.button('重启 DSH').onMouseEnter(u.anchor)
  await flush()
  const before = u.calls.length
  function findLink(label) {
    function walk(el) {
      return !el || typeof el !== 'object' ? [] : [el, ...(el.children || []).flat(Infinity).flatMap(walk)]
    }
    return walk(u.render()).find((x) => x.type === 'button' && (x.children || []).flat().includes(label))
  }
  findLink('重启记录').props.onClick()
  await flush()
  await flush()
  assert.ok(u.calls.length > before, 'history request issued')
  assert.ok(u.calls.some(([url]) => url.endsWith('/history')))
  assert.match(u.text(), /已就绪/)
  assert.match(u.text(), /预约等待 2 秒/)
  assert.match(u.text(), /退出 5 秒/)
  assert.match(u.text(), /启动就绪 3\.9 秒/)
  assert.match(u.text(), /总耗时 11\.1 秒/)
  assert.match(u.text(), /已收到新宿主回执/)
  assert.match(u.text(), /@x\/p 已生效/)
  assert.match(u.text(), /拉起失败/)
  assert.match(u.text(), /未测得/)
  assert.equal(u.posts().length, 0)
  assert.match(u.text(), /返回任务/)
  findLink('返回任务').props.onClick()
  assert.match(u.text(), /当前没有任务/)
  assert.doesNotMatch(u.text(), /已就绪/)
  /* 再次进入并清空。 */
  findLink('重启记录').props.onClick()
  await flush()
  const postsBefore = u.posts().length
  findLink('清空历史').props.onClick()
  await flush()
  await flush()
  assert.ok(u.calls.some(([url]) => url.endsWith('/history-clear')))
  assert.ok(u.posts().length >= postsBefore)
})

test('C copy diagnostics fetches selfcheck and renders whitelisted fields only', async () => {
  const u = await ui(false)
  u.button('重启 DSH').onMouseEnter(u.anchor)
  await flush()
  function findBtn(label) {
    function walk(el) {
      return !el || typeof el !== 'object' ? [] : [el, ...(el.children || []).flat(Infinity).flatMap(walk)]
    }
    return walk(u.render()).find((x) => x.type === 'button' && (x.children || []).flat().includes(label))
  }
  findBtn('重启记录').props.onClick()
  await flush()
  findBtn('复制诊断').props.onClick()
  await flush()
  assert.ok(u.calls.some(([url]) => url.endsWith('/selfcheck')))
  assert.match(u.text(), /1\.2\.0/)
  assert.match(u.text(), /darwin/)
  assert.match(u.text(), /dshQuickRestart/)
  assert.doesNotMatch(u.text(), /appPath|execPath|entryUrl|token|sessionId|displayTitle/)
  assert.equal(u.posts().length, 0)
})

test('T11 60s polling: collapsed stays brief, expanded goes full, dispose stops everything', async () => {
  const u = await ui(false)
  await u.poll()
  /* 收起态 60 秒（20 个 3 秒 tick）全部走 brief 轻量查询，与 1.1.0 同频次。 */
  for (let i = 0; i < 20; i++) await u.poll()
  const briefCollapsed = u.calls.filter(([url]) => url.includes('brief=1')).length
  const fullCollapsed = u.calls.filter(
    ([url]) => url.startsWith('/api/dsh-quick-restart/state') && !url.includes('brief=1'),
  ).length
  /* 首查全量建立状态（1.1.0 同款），其后收起态全部 brief。 */
  assert.equal(briefCollapsed, 21)
  assert.equal(fullCollapsed, 1)
  /* 展开态同样 3 秒一拍，但为全量请求；历史/自检不进轮询。 */
  u.button('重启 DSH').onMouseEnter(u.anchor)
  await flush()
  /* before 已含悬停立即读的 1 次；其后 3 秒一拍共 20 次，频次与 1.1.0 收起态一致。 */
  const before = u.calls.length
  for (let i = 0; i < 20; i++) await u.poll()
  const fullExpanded = u.calls
    .slice(before)
    .filter(([url]) => url.startsWith('/api/dsh-quick-restart/state') && !url.includes('brief=1')).length
  assert.equal(fullExpanded, 20)
  assert.ok(!u.calls.slice(before).some(([url]) => url.endsWith('/history') || url.endsWith('/selfcheck')))
  u.button('重启 DSH').onBlur()
  await u.poll()
  assert.ok(u.calls.at(-1)[0].includes('brief=1'))
  /* 卸载后零新增。 */
  for (const cleanup of u.cleanups.splice(0)) cleanup()
  const total = u.calls.length
  for (let i = 0; i < 5; i++) await u.poll()
  u.button('重启 DSH') /* 卸载后按钮组件仍可渲染（无副作用断言不崩溃） */
  assert.equal(u.calls.length, total)
})

test('mini 回归：点击重启记录后视图切换+指针悬空，浮窗不立即消失', async () => {
  const u = await ui(false)
  u.button('重启 DSH').onMouseEnter(u.anchor)
  await flush()
  function find(label) {
    function walk(el) {
      return !el || typeof el !== 'object' ? [] : [el, ...(el.children || []).flat(Infinity).flatMap(walk)]
    }
    return walk(u.render()).find((x) => x.type === 'button' && (x.children || []).flat().includes(label))
  }
  function panelProps() {
    function walk(el) {
      return !el || typeof el !== 'object' ? [] : [el, ...(el.children || []).flat(Infinity).flatMap(walk)]
    }
    return walk(u.render()).find((x) => x.type === 'div' && x.props.id === 'qr-work')?.props
  }
  find('重启记录').props.onClick()
  await flush()
  assert.match(u.text(), /返回任务/)
  /* 模拟点击后内容重排、指针落在浮窗外：触发 onMouseLeave。
   * 旧版 160ms 即收起；300ms 宽限内（250ms 时）浮窗必须仍在。 */
  panelProps().onMouseLeave()
  await new Promise((r) => setTimeout(r, 250))
  assert.match(u.text(), /返回任务/, 'panel survives the reflow gap')
  /* 移回浮窗彻底救回（清除定时器），长期保留。 */
  panelProps().onMouseEnter()
  await new Promise((r) => setTimeout(r, 400))
  assert.match(u.text(), /返回任务/)
  u.button('重启 DSH').onBlur()
  assert.doesNotMatch(u.text(), /qr-work/)
})

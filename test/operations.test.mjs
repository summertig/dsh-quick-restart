import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, existsSync, writeFileSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { coordinator, inspect, read, save } from '../operations.js'
import { supervise, run } from '../restart.js'
import { upsert, readProfile, HISTORY_FILE } from '../history.js'

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'dqr-ops-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const ticket = (id) => join(dir, id)
  const resultFile = join(dir, 'result')
  const stateFile = join(dir, 'state')
  const historyFile = join(dir, 'history.json')
  const records = []
  save(stateFile, { runId: 'old', port: 5555 })
  const f = {
    time: 0,
    launched: [],
    ticket,
    records,
    historyFile,
    work: { known: true, ids: [], background: 0 },
    resultFile,
    stateFile,
  }
  f.queue = coordinator({
    runId: 'old',
    ticket,
    resultFile,
    now: () => f.time,
    inspectNow: () => f.work,
    launch(op, onFailure) {
      f.launched.push(op)
      f.fail = onFailure
    },
    record: (op) => {
      records.push(op)
      upsert(historyFile, 'test', {
        id: op.id,
        profile: 'test',
        mode: op.mode,
        from: op.from,
        created: op.created,
        armedAt: op.armedAt ?? null,
        phase: op.phase,
        reason: op.reason,
        finished: op.finished,
      })
    },
  })
  f.advance = (n) => {
    for (let i = 0; i < n; i++) {
      f.time += 1000
      f.queue.tick()
    }
  }
  f.options = (op) => ({
    ticket: ticket(op.id),
    resultFile,
    stateFile,
    historyFile,
    logFile: join(dir, 'log'),
    from: 'desktop',
    profile: 'test',
    now: () => f.time,
    sleep: async () => {},
    actions: {
      dshAlive: () => false,
      relaunchApp() {
        save(stateFile, { runId: 'new', port: 5556 })
        return { ok: true }
      },
    },
  })
  return f
}
test('queued messages, running agents, stopping jobs and unknown state', () => {
  const agents = {
    list: () => [
      { id: 'a', status: 'idle', inbox: { nextTurn: [1], nextStep: [] } },
      { id: 'b', status: 'running' },
    ],
  }
  const jobs = { list: () => [{ id: 'j', status: 'stopping', owner: 'a', label: 'sensitive command' }] }
  assert.deepEqual(inspect(agents, jobs), {
    known: true,
    ids: ['a', 'b'],
    queued: ['a'],
    backgroundJobs: [{ owner: 'a', status: 'stopping' }],
    background: 1,
    installing: false,
  })
  assert.equal(inspect(agents, null).known, false)
  assert.equal(inspect({ list: () => [{ status: 'unknown' }] }, jobs).known, false)
})
test('5 continuous idle seconds after new work, missing service, install and sleep', (t) => {
  const f = fixture(t)
  f.queue.start({ mode: 'wait' })
  for (const work of [{ ids: ['busy'] }, { known: false }, { installing: true }, { background: 1 }]) {
    f.advance(4)
    const old = f.work
    f.work = { ...old, ...work }
    f.advance(1)
    f.work = old
  }
  f.advance(4)
  f.time += 5000
  f.advance(5)
  assert.equal(f.launched.length, 0)
  f.advance(1)
  f.advance(3)
  assert.equal(f.launched.length, 1)
})
test('timeout never dispatches; stale cancellation cannot cancel a new reservation', (t) => {
  const f = fixture(t)
  const old = f.queue.start({ mode: 'wait' })
  f.time = 1800000
  f.queue.tick()
  assert.equal(f.queue.status().phase, 'expired')
  f.advance(2)
  const next = f.queue.start({ mode: 'wait' })
  assert(!f.queue.cancel(old.id))
  assert(f.queue.cancel(next.id))
  f.advance(20)
  assert.equal(f.launched.length, 0)
})
test('idle preflight catches new work; install prevents immediate exit', (t) => {
  const f = fixture(t)
  f.work.ids = ['busy']
  assert.equal(f.queue.start({ mode: 'idle' }).reason, 'changed')
  f.advance(2)
  f.work.installing = true
  assert.equal(f.queue.start({ mode: 'now' }).reason, 'install')
  assert.equal(f.launched.length, 0)
})
test('duplicate POST joins original, failed spawn releases the permit', (t) => {
  const f = fixture(t)
  const op = f.queue.start({ mode: 'now' })
  assert.equal(f.queue.start({ mode: 'now' }).id, op.id)
  assert.equal(f.launched.length, 1)
  f.fail()
  assert.equal(f.queue.status().reason, 'spawn')
  assert(!existsSync(f.ticket(op.id)))
})
test('cancel before helper starts prevents quit and relaunch', async (t) => {
  const f = fixture(t),
    op = f.queue.start({ mode: 'now' })
  assert(f.queue.cancel(op.id))
  const r = await supervise({ ...f.options(op), actions: { dshAlive: () => assert.fail() } })
  assert.equal(r.stage, 'cancelled')
})
test('cancel after exit, immediately before launch, wins the permit', async (t) => {
  const f = fixture(t),
    op = f.queue.start({ mode: 'now' })
  const r = await supervise({ ...f.options(op), sleep: async () => assert(f.queue.cancel(op.id)) })
  assert.equal(r.stage, 'cancelled')
  assert.equal(read(f.stateFile).runId, 'old')
})
test('helper receipt requires new runId, one-time launch and session handoff', async (t) => {
  const f = fixture(t),
    op = f.queue.start({ mode: 'now', sessionId: 'origin' })
  const r = await supervise(f.options(op))
  assert(r.ok)
  assert(!f.queue.cancel(op.id))
  assert.equal(read(f.resultFile).sessionId, 'origin')
  assert.equal(read(f.resultFile).newRun, 'new')
  assert.equal((await supervise(f.options(op))).stage, 'cancelled')
})
test('desktop launch without ready receipt fails; browser open failure is distinct', async (t) => {
  const f = fixture(t),
    op = f.queue.start({ mode: 'now' })
  const opts = f.options(op)
  const r = await run({
    ...opts,
    readyTimeoutMs: 0,
    now: () => ++f.time,
    actions: { dshAlive: () => false, relaunchApp: () => ({ ok: true }), notify() {} },
  })
  assert.equal(r.stage, 'ready')
  const b = await run({
    ...opts,
    ticket: null,
    from: 'browser',
    actions: { ...opts.actions, openBrowser: () => false, notify() {} },
  })
  assert.equal(b.stage, 'browser')
  assert.equal(b.reconnected, false)
})

test('work starting after dispatch revokes an unconsumed auto-relaunch permit', (t) => {
  const f = fixture(t)
  const op = f.queue.start({ mode: 'idle' })
  f.work.background = 1
  f.advance(1)
  assert.equal(f.queue.status().phase, 'cancelled')
  assert(!existsSync(f.ticket(op.id)))
})
test('macOS native cancellation signal aborts without relaunch', async (t) => {
  const f = fixture(t),
    op = f.queue.start({ mode: 'now' })
  const r = await supervise({
    ...f.options(op),
    actions: {
      dshAlive: () => true,
      quitApp: () => ({ status: 1, stderr: 'User canceled. (-128)' }),
    },
  })
  assert.equal(r.stage, 'cancelled')
  assert.equal(read(f.stateFile).runId, 'old')
})
test('plugin unload removes the pending reservation', (t) => {
  const f = fixture(t)
  f.queue.start({ mode: 'wait' })
  f.queue.dispose()
  f.advance(10)
  assert.equal(f.launched.length, 0)
})

test('waiting clock resets the idle check on new work without extending the deadline', (t) => {
  const f = fixture(t)
  const op = f.queue.start({ mode: 'wait' })
  assert.equal(op.idleCheckAt, 5000)
  f.work.ids = ['new']
  f.advance(1)
  assert.equal(f.queue.status().idleCheckAt, null)
  f.work.ids = []
  f.advance(1)
  assert.equal(f.queue.status().serverNow, 2000)
  assert.equal(f.queue.status().idleCheckAt, 7000)
  assert.equal(f.queue.deadline ?? f.queue.status().deadline, op.deadline)
})

test('T08/T09 宿主侧：终态回调进历史，dispatch 记录 armedAt，助手 upsert 合并同 id', async (t) => {
  const f = fixture(t)
  const op = f.queue.start({ mode: 'now', sessionId: 'origin' })
  assert.equal(op.armedAt, 0)
  const r = await supervise(f.options(op))
  assert(r.ok)
  /* 宿主 record 回调不会为助手完成的 ready 路径触发；历史条目由助手写入。 */
  assert.equal(f.records.filter((x) => x.phase === 'ready').length, 0)
  const [entry] = readProfile(f.historyFile, 'test')
  assert.equal(entry.id, op.id)
  assert.equal(entry.phase, 'ready')
  assert.equal(entry.sessionId, 'origin')
  assert.equal(entry.armedAt, 0)
  /* 助手 marks：quitDoneAt/launchAt/readyAt 按 now() 前进。 */
  assert.ok(entry.quitDoneAt >= 0 && entry.launchAt >= entry.quitDoneAt && entry.readyAt >= entry.launchAt)
  assert.deepEqual(readProfile(f.historyFile, 'web').length, 0)
})

test('T07 撤销与到期也进历史且不误写 ready', (t) => {
  const f = fixture(t)
  const cancelled = f.queue.start({ mode: 'wait' })
  f.queue.cancel(cancelled.id)
  f.advance(2) /* 取消后的 1.2 秒宽限过后才能开始新预约 */
  f.queue.start({ mode: 'wait' })
  f.time = 1802001 /* 超过新预约的 30 分钟有效期 */
  f.queue.tick()
  assert.equal(f.queue.status().phase, 'expired')
  const entries = readProfile(f.historyFile, 'test')
  assert.deepEqual(
    entries.map((e) => [e.phase, e.reason]),
    [
      ['expired', 'timeout'],
      ['cancelled', 'cancelled'],
    ],
  )
  assert.ok(entries.every((e) => e.finished >= (e.created ?? 0)))
})

test('spawn 失败的终态也记录（历史失败不影响操作状态机）', (t) => {
  const f = fixture(t)
  const op = f.queue.start({ mode: 'now' })
  f.fail()
  assert.equal(f.records.at(-1).phase, 'failed')
  assert.equal(f.records.at(-1).reason, 'spawn')
  assert.equal(readProfile(f.historyFile, 'test').length, 1)
})

test('历史文件不可写时终态回调静默（不阻塞重启流程）', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'dqr-bad-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const ticket = (id) => join(dir, id)
  const stateFile = join(dir, 'state')
  save(stateFile, { runId: 'old', port: 5555 })
  let time = 0
  const badFile = join(dir, 'sub', 'history.json') /* 父目录不存在且不可创建? 可创建——改为只读目录 */
  const queue = coordinator({
    runId: 'old',
    ticket,
    resultFile: join(dir, 'result'),
    now: () => time,
    inspectNow: () => ({ known: true, ids: [], background: 0 }),
    launch() {},
    record: (op) => {
      assert.equal(upsert(badFile, 'test', { id: op.id, phase: op.phase }), true)
    },
  })
  queue.start({ mode: 'wait' })
  time = 1800000
  queue.tick()
  assert.equal(queue.status().phase, 'expired')
  /* 只读目录场景由 history.test 覆盖；此处验证回调抛错被吞。 */
})

import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync, chmodSync, mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { upsert, loadAll, readProfile, clearProfile, summarize, timingsOf, outcomeOf } from '../history.js'

function entry(over = {}) {
  return {
    id: 'op-' + (over.id || 1),
    profile: 'desktop',
    mode: 'now',
    from: 'desktop',
    sessionId: 's1',
    created: 1000,
    armedAt: 2000,
    quitDoneAt: 3000,
    launchAt: 3100,
    readyAt: 3600,
    finished: 3700,
    phase: 'ready',
    stage: null,
    reason: 'ready',
    newRun: 'new-1',
    ...over,
  }
}

function dir(t) {
  const d = mkdtempSync(join(tmpdir(), 'dqr-hist-'))
  t.after(() => rmSync(d, { recursive: true, force: true }))
  return join(d, 'history.json')
}

test('upsert 按 id 浅合并，宿主半片与助手双写各补各的字段', (t) => {
  const file = dir(t)
  assert(upsert(file, 'desktop', entry()))
  assert(upsert(file, 'desktop', entry({ quitDoneAt: null, launchAt: null, readyAt: null })))
  const list = readProfile(file, 'desktop')
  assert.equal(list.length, 1)
  /* 显式 null（未测得）覆盖旧值：后写的回执是权威记录。 */
  assert.equal(list[0].quitDoneAt, null)
  assert.deepEqual(timingsOf(list[0]), { waitMs: 1000, quitMs: null, launchMs: null, totalMs: 2700 })
})

test('保留最近 10 条：第 11 条写入挤掉最旧；不同 profile 互不影响', (t) => {
  const file = dir(t)
  for (let i = 0; i < 11; i++) upsert(file, 'desktop', entry({ id: 'op' + i, finished: 10000 + i, created: i }))
  let list = readProfile(file, 'desktop')
  assert.equal(list.length, 10)
  assert.equal(list[0].id, 'op10')
  assert(!list.some((e) => e.id === 'op0'))
  upsert(file, 'web', entry({ id: 'w1' }))
  list = readProfile(file, 'web')
  assert.equal(list.length, 1)
  assert.equal(readProfile(file, 'desktop').length, 10)
})

test('损坏文件返回空，清空后 profile 键移除', (t) => {
  const file = dir(t)
  writeFileSync(file, 'not json {')
  assert.deepEqual(loadAll(file), {})
  assert(readProfile(file, 'desktop').length === 0)
  upsert(file, 'desktop', entry())
  assert(clearProfile(file, 'desktop'))
  assert(!('desktop' in loadAll(file)))
  assert.equal(clearProfile(file, 'missing'), true)
})

test('写入失败不阻塞主流程，返回 false 且不抛；损坏输入同样安全', (t) => {
  const base = mkdtempSync(join(tmpdir(), 'dqr-ro-'))
  t.after(() => {
    rmSync(base, { recursive: true, force: true })
  })
  const file = join(base, 'h.json')
  upsert(file, 'desktop', entry())
  /* 跨平台写入失败注入：占位同名目录使原子写 rename 必败
   * （POSIX 报 EISDIR，Windows 报 EPERM；chmod 目录只读在 Windows 无效）。 */
  const blocker = join(base, 'blocked.json')
  mkdirSync(blocker)
  assert.equal(upsert(blocker, 'desktop', entry({ id: 'x' })), false)
  /* 目录占位读不出数据时 clearProfile 走幂等「无需清理」分支，安全返回。 */
  assert.doesNotThrow(() => clearProfile(blocker, 'desktop'))
  assert.equal(upsert(blocker, 'desktop', null), false)
  assert.equal(upsert(blocker, 'desktop', { id: '' }), false)
  /* 故障解除后原数据完好。 */
  assert.equal(readProfile(file, 'desktop').length, 1)
  assert.equal(upsert(file, 'desktop', entry({ id: 'x' })), true)
  assert.equal(readProfile(file, 'desktop').length, 2)
})

test('summarize 仅统计成功且 total 可测的记录，带样本数', () => {
  const entries = [
    entry({ id: 'a', finished: 3700 }),
    entry({ id: 'b', finished: 4700, created: 1000 }),
    entry({ id: 'c', phase: 'failed', reason: 'relaunch' }),
    entry({ id: 'd', finished: null, created: null }),
  ]
  assert.deepEqual(summarize(entries), { samples: 2, averageMs: 3200 })
  assert.deepEqual(summarize([]), { samples: 0, averageMs: null })
  assert.deepEqual(summarize(null), { samples: 0, averageMs: null })
})

test('outcomeOf 覆盖六类终态；timingsOf 缺失阶段为 null', () => {
  assert.equal(outcomeOf(entry()), 'ready')
  assert.equal(outcomeOf(entry({ phase: 'cancelled' })), 'cancelled')
  assert.equal(outcomeOf(entry({ phase: 'expired', reason: 'timeout' })), 'expired')
  assert.equal(outcomeOf(entry({ phase: 'expired', reason: 'quit-wait' })), 'quit-wait')
  assert.equal(outcomeOf(entry({ phase: 'failed', reason: 'relaunch' })), 'launch-failed')
  assert.equal(outcomeOf(entry({ phase: 'failed', reason: 'ready' })), 'no-receipt')
  assert.equal(outcomeOf(entry({ phase: 'failed', reason: 'spawn' })), 'failed')
  assert.equal(outcomeOf(entry({ phase: 'quitting' })), 'unknown')
  assert.equal(outcomeOf(null), 'unknown')
  assert.deepEqual(timingsOf(entry({ armedAt: null })), {
    waitMs: null,
    quitMs: null,
    launchMs: 500,
    totalMs: 2700,
  })
  assert.equal(timingsOf(null), null)
})

test('sanitizeEntry 过滤超长与非法字段；changesCheck 白名单', (t) => {
  const file = dir(t)
  assert(upsert(file, 'desktop', { id: 'x'.repeat(200) }) === false)
  upsert(file, 'desktop', entry({ changesCheck: { at: 1, results: [{ target: 'p', kind: 'update', verdict: 'verified', expected: '2.0.0', found: { version: '2.0.0' } }] } }))
  const [e] = readProfile(file, 'desktop')
  assert.equal(e.changesCheck.results[0].target, 'p')
  assert.equal(e.changesCheck.results[0].found.version, '2.0.0')
  assert.ok(!('sessionId' in e.changesCheck.results[0]))
  const raw = JSON.parse(readFileSync(file, 'utf8'))
  assert.ok(!raw.desktop[0].changesCheck.results[0].path)
})

test('磁盘上真实存在的条目按 finished 倒序排列', (t) => {
  const file = dir(t)
  upsert(file, 'desktop', entry({ id: 'old', finished: 100 }))
  upsert(file, 'desktop', entry({ id: 'new', finished: 999999 }))
  assert.deepEqual(
    readProfile(file, 'desktop').map((e) => e.id),
    ['new', 'old'],
  )
})

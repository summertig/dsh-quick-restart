import test from 'node:test'
import assert from 'node:assert/strict'
import {
  classifyOperation,
  createChangesTracker,
  verifyChanges,
  splitVerification,
} from '../changes.js'

test('classifyOperation: settled restart-required 记待重启，applied/overridden/failed/cancelled 视为解除', () => {
  assert.deepEqual(
    classifyOperation({
      phase: 'settled',
      application: 'restart-required',
      target: '@x/y',
      version: '1.1.0',
      stage: 'install',
      changed: true,
      restartReason: 'no-hmr',
    }),
    { verdict: 'restart', target: '@x/y', version: '1.1.0', stage: 'install', changed: true },
  )
  for (const application of ['applied', 'overridden', 'failed', 'cancelled']) {
    assert.deepEqual(
      classifyOperation({ phase: 'settled', application, target: '@x/y' }),
      { verdict: 'resolved', target: '@x/y', stage: null, application },
    )
  }
  assert.deepEqual(classifyOperation({ phase: 'unknown', target: '@x/y', stage: 'enable' }), {
    verdict: 'unknown',
    target: '@x/y',
    version: null,
    stage: 'enable',
  })
  assert.equal(classifyOperation({ phase: 'started', target: '@x/y' }), null)
  assert.equal(classifyOperation(null), null)
  assert.equal(classifyOperation({ phase: 'settled', application: 'restart-required' }), null)
  assert.equal(
    classifyOperation({ phase: 'settled', application: 'restart-required', target: 'x'.repeat(321) }),
    null,
  )
})

test('tracker: 同 target 事件合并去重，applied 解除；畸形输入安全', () => {
  const t = createChangesTracker({ now: () => 1000 })
  const event = (over) => ({
    phase: 'settled',
    application: 'restart-required',
    target: '@x/y',
    version: '1.1.0',
    stage: 'enable',
    ...over,
  })
  t.observe(event())
  t.observe(event({ version: '1.2.0' }))
  assert.equal(t.list().length, 1)
  assert.equal(t.get('@x/y').to, '1.2.0')
  t.observe(event({ application: 'applied' }))
  assert.equal(t.list().length, 0)
  assert.equal(t.observe({ phase: 'settled', application: 'applied', target: 'zzz' }), null)
  assert.equal(t.observe(undefined), null)
})

test('tracker: install 依据运行基线区分 install 与 update；基线缺失时如实无 from', () => {
  const baseline = (name) => (name === '@x/y' ? '1.0.0' : null)
  const t = createChangesTracker({ baseline })
  t.observe({ phase: 'settled', application: 'restart-required', target: '@x/y', version: '1.1.0', stage: 'install' })
  t.observe({ phase: 'settled', application: 'restart-required', target: '@a/b', version: '0.1.0', stage: 'install' })
  assert.equal(t.get('@x/y').kind, 'update')
  assert.equal(t.get('@x/y').from, '1.0.0')
  assert.equal(t.get('@a/b').kind, 'install')
  assert.equal(t.get('@a/b').from, null)
})

test('tracker: restore 过滤畸形记录，verdict 只保留 restart/unknown', () => {
  const t = createChangesTracker()
  t.restore([
    { target: 'ok', kind: 'update', verdict: 'restart', from: '1', to: '2', stage: 'install', at: 5 },
    { target: 'u', kind: 'toggle', verdict: 'unknown', at: 6 },
    { target: 'x'.repeat(321), kind: 'install' },
    'junk',
    { target: 'bad', kind: 'weird', verdict: 'weird' },
  ])
  assert.equal(t.list().length, 3)
  assert.equal(t.get('bad').verdict, 'restart')
  assert.equal(t.get('bad').kind, 'toggle')
  t.restore(null)
  t.restore('junk')
  assert.equal(t.list().length, 3)
})

test('verifyChanges: version 匹配/不匹配、已移除、查询失败三态', async () => {
  const records = [
    { target: 'kept', kind: 'update', to: '2.0.0' },
    { target: 'stale', kind: 'update', to: '2.0.0' },
    { target: 'gone', kind: 'remove' },
    { target: 'oops', kind: 'remove' },
    { target: 'noversion', kind: 'toggle' },
  ]
  const listBundle = (name) => {
    if (name === 'kept') return { version: '2.0.0', enabled: true }
    if (name === 'stale') return { version: '1.0.0', enabled: true }
    if (name === 'oops') throw Error('down')
    if (name === 'noversion') return { enabled: true }
    return undefined /* gone：不在列表 */
  }
  const results = await verifyChanges(records, listBundle, () => 7)
  assert.deepEqual(
    results.map((r) => r.verdict),
    ['verified', 'stale', 'verified', 'unverified', 'verified'],
  )
  assert.equal(results[0].found.version, '2.0.0')
  assert.equal(results[1].found.version, '1.0.0')
  assert.equal(results[2].found, null)
  const { still, settled } = splitVerification(results)
  assert.deepEqual(still.map((r) => r.target), ['stale'])
  assert.equal(settled.length, 4)
  assert.deepEqual(await verifyChanges(null, listBundle), [])
})

test('countRestart: 仅明确的 restart 计数，unknown 不计', async () => {
  const { countRestart } = await import('../index.js')
  const t = createChangesTracker()
  t.observe({ phase: 'settled', application: 'restart-required', target: 'a', stage: 'install' })
  t.observe({ phase: 'unknown', target: 'b', stage: 'enable' })
  assert.equal(countRestart(t), 1)
})

test('自检输出不含可执行路径与凭据字段', async () => {
  const { selfCheck } = await import('../index.js')
  const report = selfCheck({
    helperPresent: true,
    connectionAdmitted: true,
    taskKnown: false,
    installLocked: true,
    receiptSummary: { phase: 'failed', stage: 'relaunch', finished: 1, elapsedMs: 5000 },
    platform: 'darwin',
  })
  const text = JSON.stringify(report)
  assert.doesNotMatch(text, /appPath|execPath|entryUrl|token|HOME|homedir|\/Users\//i)
  assert.equal(report.checks.installLock, 'locked')
  assert.equal(report.checks.helper, 'ok')
  assert.ok(report.advice)
  assert.equal(report.versions.platform, 'darwin')
  assert.equal(typeof report.versions.plugin, 'string')
})

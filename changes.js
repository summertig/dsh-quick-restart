/* 待生效变更追踪（宿主侧半片）。
 *
 * 数据源：DSH 公开事件 plugin-manager/operation（0.2.2-rc.3 起三版本语义一致），
 * 仅取白名单字段，不读取配置内容、不递归扫描用户目录。
 * 分类口径（任务书 A）：
 *   - settled + restart-required → 需要重启（唯一确定的待生效信号）
 *   - settled + applied          → 已热生效，清除记录不提示
 *   - settled + overridden       → 被更高优先层覆盖，视为已处理，不提示
 *   - settled + failed/cancelled → 无实质变更，不提示
 *   - phase unknown              → 暂时无法确认（如实标注，不冒充成功）
 * 重启后核对：activate 时读状态文件里的旧记录，经 pluginManager.listBundles
 * 按新宿主实际加载状态逐项复核；核对失败的项目标 unverified，不反复核对。
 */

/* 事件 → 记录的纯映射。返回 null 表示该事件不产生/不影响提示。 */
export function classifyOperation(op) {
  if (!op || typeof op !== 'object') return null
  const target = typeof op.target === 'string' ? op.target : ''
  if (!target || target.length > 320) return null
  const version = typeof op.version === 'string' && op.version.length <= 64 ? op.version : null
  const stage = ['install', 'enable', 'remove'].includes(op.stage) ? op.stage : null
  const changed = op.changed === true
  switch (op.phase) {
    case 'settled': {
      const application = op.application
      if (application === 'restart-required')
        return { verdict: 'restart', target, version, stage, changed }
      /* applied/overridden/failed/cancelled：变更已热生效、被覆盖或未发生，均视为解除。 */
      return { verdict: 'resolved', target, stage, application }
    }
    case 'unknown':
      return { verdict: 'unknown', target, version, stage }
    default:
      return null
  }
}

export function createChangesTracker({ now = () => Date.now(), baseline = () => null } = {}) {
  /* target → 记录。只保留白名单字段，供 /state 与状态文件复用。 */
  const pending = new Map()

  const fromVersion = (target, previous) => {
    if (previous) return previous.from || previous.to || baseline(target)
    return baseline(target)
  }

  return {
    /* 观察一次 operation 事件；返回受影响 target（供测试断言）。 */
    observe(op) {
      const classified = classifyOperation(op)
      if (!classified) return null
      const { verdict, target } = classified
      if (verdict === 'resolved') {
        if (pending.delete(target)) return target
        return null
      }
      const previous = pending.get(target)
      const from = fromVersion(target, previous)
      const kind =
        classified.stage === 'install'
          ? from
            ? 'update'
            : 'install'
          : classified.stage === 'remove'
            ? 'remove'
            : 'toggle'
      pending.set(target, {
        target,
        kind,
        verdict,
        /* 前版本尽力取运行基线快照（事件本身只带目标版本）；不可核实则 null，如实展示。 */
        from: kind === 'install' ? null : from,
        to: classified.version ?? (previous && previous.to) ?? null,
        stage: classified.stage,
        restartReason: typeof op.restartReason === 'string' ? op.restartReason : null,
        at: now(),
      })
      return target
    },
    list() {
      return [...pending.values()]
    },
    get(target) {
      return pending.get(target) || null
    },
    remove(target) {
      return pending.delete(target)
    },
    clear() {
      pending.clear()
    },
    /* 供测试与重启后核对注入既有记录。 */
    restore(records) {
      if (!Array.isArray(records)) return
      for (const r of records) {
        if (!r || typeof r.target !== 'string' || !r.target) continue
        if (r.target.length > 320) continue
        pending.set(r.target, {
          target: r.target,
          kind: ['install', 'update', 'remove', 'toggle'].includes(r.kind) ? r.kind : 'toggle',
          verdict: r.verdict === 'unknown' ? 'unknown' : 'restart',
          from: typeof r.from === 'string' && r.from.length <= 64 ? r.from : null,
          to: typeof r.to === 'string' && r.to.length <= 64 ? r.to : null,
          stage: ['install', 'enable', 'remove'].includes(r.stage) ? r.stage : null,
          restartReason: typeof r.restartReason === 'string' ? r.restartReason : null,
          at: Number.isFinite(r.at) ? r.at : now(),
        })
      }
    },
  }
}

/* 重启后逐项核对。listBundle(name) 返回 BundleInfo 摘要 { version, enabled }、
 * undefined（确认不在列表，如已移除）或抛错/返回 null（无法核对）。
 * 返回 [{ target, kind, from, to, verdict, expected, found }]，
 * verdict: 'verified' | 'stale' | 'unverified'。 */
export async function verifyChanges(records, listBundle, now = () => Date.now()) {
  const results = []
  for (const r of Array.isArray(records) ? records : []) {
    if (!r || typeof r.target !== 'string' || !r.target) continue
    const expected = r.kind === 'remove' ? 'removed' : r.to || 'unknown'
    let found = null
    try {
      found = await listBundle(r.target)
    } catch {
      found = null
    }
    let verdict = 'unverified'
    if (found === undefined) verdict = r.kind === 'remove' ? 'verified' : 'stale'
    else if (found && typeof found === 'object') {
      if (r.kind === 'remove') verdict = 'stale'
      else if (r.to && found.version) verdict = found.version === r.to ? 'verified' : 'stale'
      else verdict = 'verified'
    }
    results.push({
      target: r.target,
      kind: r.kind,
      from: r.from || null,
      to: r.to || null,
      verdict,
      expected,
      found: found && typeof found === 'object' ? { version: found.version || null, enabled: found.enabled === true } : null,
      at: now(),
    })
  }
  return results
}

/* 核对结果中仍未生效的项（继续提示）与其余项的拆分。 */
export function splitVerification(results) {
  const still = []
  const settled = []
  for (const r of Array.isArray(results) ? results : []) {
    if (!r || typeof r.target !== 'string') continue
    if (r.verdict === 'stale') still.push(r)
    else settled.push(r)
  }
  return { still, settled }
}

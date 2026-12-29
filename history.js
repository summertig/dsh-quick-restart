/* 重启历史（C 项）。按 profile 隔离，保留最近 10 条，按操作 ID 合并。
 * 宿主半片（arm/dispatch）与分离助手（supervise 回执）跨进程双写：
 * 均经 operations.save 原子写；读-改-写窗口内双方各写各的字段，以 id upsert 合并。
 * 历史文件损坏、只读、空间不足均静默失败，不阻塞重启主流程。
 */
import { save, read } from './operations.js'
import { homedir } from 'node:os'
import { join } from 'node:path'

export const HISTORY_FILE = join(homedir(), '.dsh', 'dsh-quick-restart-history.json')
export const HISTORY_LIMIT = 10

/* 白名单字段。写入前逐字段过滤，畸形值丢弃为 null。 */
const saneString = (v, max) => (typeof v === 'string' && v.length <= max ? v : null)
const saneTime = (v) => (Number.isFinite(v) && v >= 0 ? v : null)

export function sanitizeEntry(entry) {
  if (!entry || typeof entry !== 'object') return null
  const id = saneString(entry.id, 96)
  if (!id) return null
  return {
    id,
    profile: saneString(entry.profile, 64) || 'unknown',
    mode: ['wait', 'now', 'idle'].includes(entry.mode) ? entry.mode : null,
    from: entry.from === 'desktop' || entry.from === 'browser' ? entry.from : null,
    sessionId: saneString(entry.sessionId, 180),
    created: saneTime(entry.created),
    armedAt: saneTime(entry.armedAt),
    quitDoneAt: saneTime(entry.quitDoneAt),
    launchAt: saneTime(entry.launchAt),
    readyAt: saneTime(entry.readyAt),
    finished: saneTime(entry.finished),
    phase: saneString(entry.phase, 24),
    stage: saneString(entry.stage, 24),
    reason: saneString(entry.reason, 24),
    newRun: saneString(entry.newRun, 96),
    browserOpened: entry.browserOpened === true || null,
    changesCheck: sanitizeCheck(entry.changesCheck),
  }
}

function sanitizeCheck(check) {
  if (!check || typeof check !== 'object' || !Array.isArray(check.results)) return null
  const results = check.results
    .filter((r) => r && typeof r.target === 'string' && r.target.length <= 320)
    .slice(0, 40)
    .map((r) => ({
      target: r.target,
      kind: ['install', 'update', 'remove', 'toggle'].includes(r.kind) ? r.kind : 'toggle',
      verdict: ['verified', 'stale', 'unverified'].includes(r.verdict) ? r.verdict : 'unverified',
      expected: saneString(r.expected, 64),
      found: r.found && typeof r.found === 'object' ? { version: saneString(r.found.version, 64) } : null,
    }))
  if (!results.length) return null
  return { at: saneTime(check.at) || Date.now(), results }
}

/* 阶段耗时。缺失阶段返回 null（UI 显示“未测得”）；预约等待不计入重启耗时。 */
export function timingsOf(entry) {
  if (!entry) return null
  const span = (a, b) => (a != null && b != null && b >= a ? b - a : null)
  return {
    waitMs: span(entry.created, entry.armedAt),
    quitMs: span(entry.armedAt, entry.quitDoneAt),
    launchMs: span(entry.launchAt, entry.readyAt),
    totalMs: span(entry.created, entry.finished),
  }
}

/* 读取全部 profile 的历史。损坏返回空对象。 */
export function loadAll(file = HISTORY_FILE) {
  const data = read(file)
  if (!data || typeof data !== 'object' || Array.isArray(data)) return {}
  const out = {}
  for (const [profile, entries] of Object.entries(data)) {
    if (typeof profile !== 'string' || !Array.isArray(entries)) continue
    out[profile] = entries.map(sanitizeEntry).filter(Boolean)
  }
  return out
}

/* 按 id 合并写入一条（浅合并：新字段覆盖，旧字段保留）。失败静默返回 false。 */
export function upsert(file, profile, patch, { limit = HISTORY_LIMIT } = {}) {
  try {
    const all = loadAll(file)
    const name = typeof profile === 'string' && profile.length <= 64 ? profile : 'unknown'
    const entries = all[name] || []
    const clean = sanitizeEntry(patch)
    if (!clean) return false
    const index = entries.findIndex((e) => e.id === clean.id)
    if (index >= 0) entries[index] = { ...entries[index], ...clean }
    else entries.unshift(clean)
    entries.sort((a, b) => (b.finished ?? b.created ?? 0) - (a.finished ?? a.created ?? 0))
    all[name] = entries.slice(0, limit)
    save(file, all)
    return true
  } catch {
    return false
  }
}

export function readProfile(file, profile) {
  const name = typeof profile === 'string' && profile.length <= 64 ? profile : 'unknown'
  return loadAll(file)[name] || []
}

export function clearProfile(file, profile) {
  try {
    const all = loadAll(file)
    const name = typeof profile === 'string' && profile.length <= 64 ? profile : 'unknown'
    if (!all[name]) return true
    delete all[name]
    save(file, all)
    return true
  } catch {
    return false
  }
}

/* 汇总：仅统计可比的成功记录（phase ready 且 totalMs 可测）。 */
export function summarize(entries) {
  const list = (Array.isArray(entries) ? entries : []).filter(
    (e) => e && e.phase === 'ready' && timingsOf(e)?.totalMs != null,
  )
  if (!list.length) return { samples: 0, averageMs: null }
  const total = list.reduce((sum, e) => sum + timingsOf(e).totalMs, 0)
  return { samples: list.length, averageMs: Math.round(total / list.length) }
}

/* 结果分类（任务书 C）：已就绪、已确认撤销、预约到期、退出超时、拉起失败、未收到回执。 */
export function outcomeOf(entry) {
  if (!entry) return 'unknown'
  if (entry.phase === 'ready') return 'ready'
  if (entry.phase === 'cancelled') return 'cancelled'
  if (entry.phase === 'expired') return entry.reason === 'timeout' ? 'expired' : 'quit-wait'
  if (entry.phase === 'failed') {
    if (entry.reason === 'relaunch') return 'launch-failed'
    if (entry.reason === 'ready') return 'no-receipt'
    return 'failed'
  }
  return 'unknown'
}

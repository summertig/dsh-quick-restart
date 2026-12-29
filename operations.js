// Shared between the host and detached helper. A permit can be consumed exactly
// once, either by cancellation or by the helper immediately before relaunch.
import { readFileSync, writeFileSync, mkdirSync, renameSync, unlinkSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { homedir } from 'node:os'

const base = join(homedir(), '.dsh', 'dsh-quick-restart')
export const receipt = base + '-receipt.json'
export const permit = (id) => base + '-' + id + '.permit'
export const read = (file) => {
  try {
    return JSON.parse(readFileSync(file, 'utf8'))
  } catch {
    return null
  }
}
export function save(file, data) {
  mkdirSync(dirname(file), { recursive: true })
  const tmp = file + '.' + randomUUID()
  writeFileSync(tmp, JSON.stringify(data), { mode: 0o600, flag: 'wx' })
  renameSync(tmp, file)
}
export function consume(file) {
  try {
    unlinkSync(file)
    return true
  } catch {
    return false
  }
}

export function inspect(agents, jobs, installing = false) {
  const ids = new Set()
  const queued = [],
    backgroundJobs = []
  try {
    const roster = agents.list()
    if (!Array.isArray(roster)) throw Error()
    for (const a of roster) {
      if (!a.id || !['running', 'idle'].includes(a.status)) throw Error()
      if (a.status === 'running') ids.add(a.id)
      else if (a.inbox.nextTurn.length || a.inbox.nextStep.length) {
        ids.add(a.id)
        queued.push(a.id)
      }
    }
    const seen = new Set()
    for (const a of [undefined, ...roster]) {
      for (const job of jobs.list(a?.id)) {
        if (!['running', 'stopping', 'completed', 'failed', 'killed'].includes(job.status)) throw Error()
        if (job.status !== 'running' && job.status !== 'stopping') continue
        if (seen.has(job.id ?? job)) continue
        seen.add(job.id ?? job)
        backgroundJobs.push({ owner: typeof job.owner === 'string' ? job.owner : null, status: job.status })
      }
    }
    return {
      known: true,
      ids: [...ids],
      queued,
      backgroundJobs,
      background: backgroundJobs.length,
      installing,
    }
  } catch {
    return { known: false, ids: [], background: 0, installing }
  }
}

export const active = (op) => ['waiting', 'quitting', 'launching'].includes(op?.phase)
export function coordinator({
  runId,
  inspectNow,
  launch,
  now = () => Date.now(),
  idleMs = 5000,
  waitMs = 1800000,
  resultFile = receipt,
  ticket = permit,
  /* 终态回调（可选）：宿主侧据此写重启历史。仅传白名单字段。 */
  record,
}) {
  let op = null,
    idleSince = null,
    previousSample = 0
  const terminal = (phase, reason) => {
    op = { ...op, phase, reason, finished: now() }
    try {
      record?.({ ...op })
    } catch {
      /* 历史失败不影响操作状态机 */
    }
    return op
  }
  function cancel(id, reason = 'cancelled') {
    if (!op || id !== op.id || !active(op)) return false
    if (op.phase !== 'waiting' && !consume(ticket(id))) return false
    terminal('cancelled', reason)
    return true
  }
  function dispatch() {
    const id = op.id
    op = { ...op, phase: 'quitting', deadline: now() + 90000, armedAt: now() }
    try {
      save(ticket(id), op)
      launch(op, () => {
        if (op?.id === id && consume(ticket(id))) terminal('failed', 'spawn')
      })
    } catch (e) {
      consume(ticket(id))
      terminal('failed', e.code === 'NO_SCRIPT' ? 'missing' : 'spawn')
    }
  }
  function tick() {
    if (!active(op)) return
    const t = now()
    if (op.phase === 'waiting') {
      if (t >= op.deadline) return terminal('expired', 'timeout')
      const work = inspectNow()
      if (!work.known || work.installing || work.ids.length || work.background) idleSince = null
      else {
        if (idleSince === null || t - previousSample > 2500 || t < previousSample) idleSince = t
        if (t - idleSince >= idleMs) {
          const check = inspectNow()
          if (check.known && !check.installing && !check.ids.length && !check.background) dispatch()
          else idleSince = null
        }
      }
      previousSample = t
      return
    }
    const result = read(resultFile)
    if (result?.id === op.id && result.phase !== 'quitting') {
      op = result
      return
    }
    if (op.mode !== 'now' && t < op.deadline) {
      const work = inspectNow()
      if (!work.known || work.installing || work.ids.length || work.background) {
        cancel(op.id, 'changed')
      }
    }
    if (t >= op.deadline) {
      consume(ticket(op.id))
      terminal('expired', 'quit-wait')
    }
  }
  function start({ mode, from, sessionId }) {
    if (active(op)) return op
    if (op?.phase === 'cancelled' && now() - op.finished < 1200) return op
    const work = inspectNow()
    idleSince = null
    op = {
      id: randomUUID(),
      runId,
      from,
      sessionId,
      phase: 'waiting',
      mode,
      deadline: now() + waitMs,
      created: now(),
    }
    if (!['idle', 'wait', 'now'].includes(mode)) return terminal('failed', 'invalid')
    if (mode === 'idle' && (!work.known || work.ids.length || work.background || work.installing)) {
      return terminal('failed', 'changed')
    }
    if (mode !== 'wait') {
      if (work.installing) return terminal('failed', 'install')
      dispatch()
    } else tick()
    return status()
  }
  function status() {
    if (op?.phase === 'waiting') {
      const serverNow = now()
      const idleCheckAt = idleSince !== null && serverNow - previousSample <= 2500 ? idleSince + idleMs : null
      return { ...op, serverNow, idleCheckAt }
    }
    const r = read(resultFile)
    if (!op && r && now() - r.finished < 300000 && r.newRun === runId) return r
    return op
  }
  return {
    start,
    tick,
    cancel,
    status,
    dispose() {
      if (op?.phase === 'waiting') cancel(op.id)
    },
  }
}

/* DSH quick restart · host-owned scheduling; never replay a failed POST. */
window.__ModuleLoader__.load({
  id: '@summertig/dsh-quick-restart',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useState, useEffect } = React
    let createPortal = null
    try {
      createPortal = require('react-dom').createPortal
    } catch (e) {
      createPortal = null
    }

    const API = '/dsh-quick-restart'

    const svcOf = (ctx, n) => {
      try {
        if (ctx[n] && typeof ctx[n] === 'object') return ctx[n]
      } catch (e) {
        /* ignore */
      }
      try {
        return typeof ctx.get === 'function' ? ctx.get(n) : undefined
      } catch (e) {
        return undefined
      }
    }

    /* Lucide refresh-cw 线性图标（stroke 风格对齐 DSW），hover 时旋转一圈 */
    const iconRestart = {
      paths: [
        'M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8',
        'M21 3v5h-5',
        'M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16',
        'M8 16H3v5',
      ],
    }
    const Icon = ({ paths, size }) =>
      h(
        'svg',
        {
          width: size,
          height: size,
          viewBox: '0 0 24 24',
          fill: 'none',
          stroke: 'currentColor',
          strokeWidth: 2,
          strokeLinecap: 'round',
          strokeLinejoin: 'round',
          'aria-hidden': 'true',
        },
        paths.map((d, i) => h('path', { key: i, d })),
      )

    const CSS = `
.qr-head-btn{display:inline-flex;align-items:center;justify-content:center;box-sizing:border-box;width:28px;height:28px;padding:0;border:0;border-radius:var(--dsw-radius-sm,8px);background:transparent;color:var(--dsw-alias-label-primary,#1c1f26);cursor:pointer;transition:background .15s ease}
.qr-head-btn:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(15,17,21,.08))}
.qr-head-btn:focus-visible{outline:2px solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary,#4675dc));outline-offset:-2px}
.qr-head-btn svg{transform-origin:50% 50%;transition:transform .55s cubic-bezier(.45,0,.25,1)}
.qr-head-btn:hover svg,.qr-head-btn:focus-visible svg{transform:rotate(360deg)}
@media (prefers-reduced-motion: reduce){.qr-head-btn svg{transition:none}}
.qr-mask{position:fixed;inset:0;z-index:99990;display:flex;align-items:center;justify-content:center;background:rgba(0,0,0,.45)}
.qr-card{box-sizing:border-box;width:min(320px,calc(100vw - 48px));padding:18px 18px 16px;border:1px solid var(--dsw-alias-border-l2,#d0d4dc);border-radius:14px;background:var(--dsw-alias-bg-layer-1,#fff);color:var(--dsw-alias-label-primary,#1c1f26);box-shadow:0 12px 36px rgba(0,0,0,.22)}
.qr-card-title{margin:0 0 6px;font-size:13.5px;font-weight:600}
.qr-card-body{margin:0 0 16px;font-size:12.5px;line-height:1.6;color:var(--dsw-alias-label-secondary,#6b7280)}
.qr-card-body.is-error{color:#dc2626}
.qr-card-actions{display:flex;justify-content:flex-end;gap:8px}
.qr-btn{box-sizing:border-box;height:30px;padding:0 14px;border-radius:var(--dsw-radius-sm,8px);font-size:12.5px;cursor:pointer}
.qr-btn-ghost{border:1px solid var(--dsw-alias-border-l2,#d0d4dc);background:transparent;color:var(--dsw-alias-label-primary,#1c1f26)}
.qr-btn-ghost:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(15,17,21,.08))}
.qr-btn-primary{border:1px solid transparent;background:var(--dsw-alias-button-primary-fill,#0f1115);color:var(--dsw-alias-label-primary-foreground,#fff)}
.qr-btn-primary:hover{background:var(--dsw-alias-button-primary-hover,#43454a)}
.qr-btn:focus-visible{outline:2px solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary,#4675dc));outline-offset:1px}
.qr-head-btn{position:relative}
.qr-badge{position:absolute;right:-6px;top:-5px;font-size:11px;background:#166752;color:white;padding:1px 4px;border-radius:8px}
.qr-card{width:min(438px,calc(100vw - 32px))}
.qr-card-title{font-size:16px}
.qr-card-actions{flex-wrap:wrap}
.qr-btn:disabled{opacity:.5;cursor:default}
.qr-list{max-height:30vh;overflow:auto;padding-left:20px;font-size:13px;line-height:1.8;overflow-wrap:anywhere}
.qr-status{position:fixed;bottom:24px;right:20px;z-index:99991;max-width:min(430px,calc(100vw - 64px));display:flex;align-items:center;flex-wrap:wrap;gap:8px;padding:12px 16px;border:1px solid var(--dsw-alias-border-l2,#d0d4dc);background:var(--dsw-alias-bg-layer-1,#fff);color:var(--dsw-alias-label-primary,#1c1f26);border-radius:12px;box-shadow:0 4px 20px #0002;font-size:13px}
.qr-tasks{position:fixed;z-index:99991;width:min(330px,calc(100vw - 16px));padding:12px 14px;overflow:auto;font:13px/1.5 system-ui;box-shadow:0 6px 22px #0002;-webkit-app-region:no-drag}
.qr-tasks ul{list-style:none;margin:8px 0 0;padding:5px 0;border-block:1px solid var(--dsw-alias-border-l2,#e5e7eb);max-height:36vh;overflow:auto;overscroll-behavior:contain}
.qr-tasks li{display:flex;gap:12px;justify-content:space-between;padding:4px 0;overflow-wrap:anywhere}
.qr-tasks small{flex:none;color:var(--dsw-alias-label-secondary,#636b78);font-size:12px}
.qr-tasks>small{display:block;margin-top:8px}
.qr-status span{flex:1 1 170px}
`
    const zh = (navigator.language || 'en').toLowerCase().startsWith('zh')
    const t = (cn, en) => (zh ? cn : en)
    const desktop = location.protocol === 'dsh-app:'
    const title = t('重启 DSH', 'Restart DSH')
    const waiting = t('任务结束后重启', 'Restart when idle')
    const close = t('返回会话', 'Back to session')
    const active = (op) => ['waiting', 'quitting'].includes(op?.phase)
    const unavailable = t(
      '暂时无法确认状态。可继续工作，稍后重查。',
      'Status unknown. Keep working and check again.',
    )
    const errors = {
      changed: t('任务状态已变化，请重新检查。', 'Work changed. Check again.'),
      missing: t('安装包缺少 restart.js，请重新安装。', 'Missing restart.js. Reinstall the plugin.'),
      install: t('插件安装中，请稍后重试。', 'Plugin installation in progress.'),
      tooLate: t('未能确认撤销，请查看最新状态。', 'Cancellation not confirmed. Check status.'),
      timeout: t(
        '预约已到期，已自动取消。DSH 未重启，运行中的任务不受影响。',
        'Schedule expired. DSH did not restart. Running tasks are unaffected.',
      ),
      'quit-wait': t('未检测到退出，已停止自动重开。', 'Quit timed out. Automatic relaunch stopped.'),
      ready: t('未收到新宿主回执，请检查桌面窗口。', 'No new host reported ready. Check the desktop.'),
      cancelled: t('已撤销自动重启', 'Automatic restart cancelled'),
    }
    function summary(s) {
      const ids = new Set(s.work.ids)
      const snap = snapshot()
      for (const id of snap?.ids || []) if (snap.byId[id]?.running) ids.add(id)
      const name = (id) => snap?.byId?.[id]?.displayTitle || snap?.byId?.[id]?.title
      const queued = new Set(s.work.queued)
      const running = t('运行中', 'Running')
      const rows = [...ids].map((id) => ({
        label: name(id) || t('后台会话', 'Session'),
        status: queued.has(id) && !snap?.byId?.[id]?.running ? t('排队中', 'Queued') : running,
      }))
      const labels = rows.map((row) => row.label)
      for (let i = 0; i < s.work.background; i++) {
        const job = s.work.backgroundJobs?.[i]
        const owner = job?.owner && name(job.owner)
        rows.push({
          label: t('后台作业 ', 'Job ') + (i + 1) + (owner ? ' · ' + owner : ''),
          status: job?.status === 'stopping' ? t('正在停止', 'Stopping') : running,
        })
      }
      return { count: rows.length, labels, rows }
    }
    let ctx,
      workspace,
      disposed = false,
      busy = false,
      revision = 0,
      polling = false
    let state,
      notice = '',
      dialog = false,
      hidden = false,
      fault = false,
      lastResult = ''
    const observers = new Set()
    const refresh = () => {
      if (!disposed) for (const f of observers) f((v) => v + 1)
    }
    function snapshot() {
      try {
        return ctx.sessions.list.getSnapshot()
      } catch {
        return null
      }
    }
    function selected() {
      const snap = snapshot()
      return snap?.ids?.find((id) => snap.byId[id]?.retainedBy?.mainView) || ''
    }
    async function request(path, data) {
      const controller = new AbortController()
      const timer = setTimeout(() => controller.abort(), 5000)
      try {
        const response = await fetch(API + path, {
          cache: 'no-store',
          signal: controller.signal,
          ...(data && {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(data),
          }),
        })
        const result = await response.json()
        if (!result.ok || !response.ok) throw new Error(result.reason || 'network')
        return result
      } finally {
        clearTimeout(timer)
      }
    }
    let clockOffset = 0
    function accept(next) {
      if (Number.isFinite(next.operation?.serverNow)) clockOffset = next.operation.serverNow - Date.now()
      if (fault && !active(next.operation))
        notice = t('连接已恢复，请查看重启状态。', 'Connection restored. Check status.')
      if (next.work) state = next
      else state = { ...state, ...next }
      fault = false
      const op = state.operation
      if (active(op)) {
        dialog = false
        if (lastResult !== op.id) hidden = false
        lastResult = op.id
        notice = ''
      } else if (op && lastResult !== op.id + op.phase) {
        lastResult = op.id + op.phase
        hidden = false
        if (op.phase === 'cancelled' && op.mode === 'wait' && op.reason === 'cancelled') {
          notice = ''
        } else if (op.phase === 'ready') {
          notice = t('DSH 已重启', 'DSH is ready')
          if (op.reason === 'browser' || (op.from === 'browser' && !op.browserOpened))
            notice += t(' · 浏览器未打开', ' · Browser not opened')
          if (op.sessionId && op.from === (desktop ? 'desktop' : 'browser')) restore(op)
          const receiptId = op.id
          setTimeout(() => {
            if (!disposed && state?.operation?.id === receiptId && !fault) {
              notice = ''
              refresh()
            }
          }, 3200)
        } else
          notice =
            errors[op.reason] || t('重启未完成，请检查宿主状态。', 'Restart incomplete. Check the app.')
      }
      refresh()
    }
    function restore(op) {
      const key = 'dqr.seen.' + op.id
      try {
        if (sessionStorage.getItem(key)) {
          hidden = true
          return
        }
        sessionStorage.setItem(key, '1')
      } catch {}
      const since = Date.now()
      const attempt = () => {
        if (disposed || Date.now() - since > 12000 || state.operation?.id !== op.id) return
        const snap = snapshot()
        if (!workspace || !snap || snap.phase === 'pending') return setTimeout(attempt, 400)
        if (snap.ids.includes(op.sessionId) && selected() !== op.sessionId) {
          try {
            workspace.openSession(op.sessionId)
          } catch {}
        }
      }
      attempt()
    }
    async function poll() {
      if (disposed || busy || polling) return
      polling = true
      const id = revision
      try {
        const query = new URLSearchParams()
        if (!desktop) query.set('client', 'browser')
        if (!dialog && state && !active(state.operation)) query.set('brief', '1')
        const next = await request('/state' + (query.size ? '?' + query : ''))
        if (id === revision && !disposed) accept(next)
      } catch {
        if (id === revision && !disposed) {
          fault = true
          refresh()
        }
      } finally {
        polling = false
      }
    }
    async function act(action) {
      if (busy || disposed) return
      busy = true
      revision++
      notice = ''
      hidden = false
      refresh()
      try {
        if (action === 'open-status') {
          const next = await request('/state')
          accept(next)
          if (!next.operation) notice = t('当前没有重启操作', 'No restart pending')
          return
        }
        // The badge is itself the undo action. Use the displayed ID, not a
        // refreshed operation that might belong to another window.
        if (action === 'open') {
          const next = await request('/state')
          if (disposed) return
          accept(next)
          if (active(next.operation)) return
          if (!next.work.known || next.work.installing || summary(next).count) {
            dialog = true
            return
          }
          action = 'idle'
        }
        if (disposed) return
        dialog = false
        const result =
          action === 'cancel'
            ? await request('/cancel', { id: state.operation.id })
            : await request('/restart', {
                mode: action,
                client: desktop ? 'desktop' : 'browser',
                runId: state.runId,
                sessionId: selected(),
              })
        if (!disposed) {
          accept(result)
          if (action === 'cancel' && result.operation?.mode !== 'wait') {
            const cancelled = result.operation?.id
            setTimeout(() => {
              if (!disposed && state?.operation?.id === cancelled && !dialog) {
                hidden = true
                refresh()
              }
            }, 2600)
          }
        }
      } catch (e) {
        notice = errors[e.message] || unavailable
        fault = !errors[e.message] || e.message === 'tooLate'
      } finally {
        busy = false
        refresh()
      }
    }
    const btn = (label, fn, primary, disabled = false) =>
      h(
        'button',
        {
          type: 'button',
          className: 'qr-btn qr-btn-' + (primary ? 'primary' : 'ghost'),
          disabled: busy || disabled,
          onClick: fn,
        },
        label,
      )
    function countdown(op, idle) {
      if (!Number.isFinite(op.deadline)) return null
      const now = Date.now() + clockOffset
      const left = Math.ceil((op.deadline - now) / 1000)
      if (left <= 0) return t('预约时间已到，正在确认结果', 'Time limit reached. Checking status')
      const mmss = [Math.floor(left / 60), left % 60].map((n) => String(n).padStart(2, '0')).join(':')
      if (!idle || !Number.isFinite(op.idleCheckAt) || op.idleCheckAt >= op.deadline)
        return (
          t('预约剩余 ', 'Schedule expires in ') +
          mmss +
          t(' · 到期只取消预约，不会强制重启', ' · Expiry cancels the schedule without forcing a restart')
        )
      const seconds = Math.ceil((op.idleCheckAt - now) / 1000)
      return seconds > 0
        ? t(
            '距重启约 ' + seconds + ' 秒 · 有新任务就继续等待',
            'Restart in about ' + seconds + 's if still idle',
          )
        : t('正在复查空闲', 'Rechecking idle')
    }
    function HeaderButton() {
      const [, update] = useState(0)
      const [tip, setTip] = useState(null)
      const timer = React.useRef()
      const hold = () => clearTimeout(timer.current)
      const hide = () => {
        hold()
        setTip(null)
      }
      const leave = () => {
        hold()
        timer.current = setTimeout(hide, 160)
      }
      const show = (e) => {
        hold()
        const rect = e.currentTarget.getBoundingClientRect()
        const below = rect.bottom < window.innerHeight / 2
        const offset = (below ? rect.bottom : window.innerHeight - rect.top) + 8
        setTip({
          id: op.id,
          style: {
            right: Math.max(8, Math.min(window.innerWidth - 338, window.innerWidth - rect.right)),
            [below ? 'top' : 'bottom']: offset,
            maxHeight: window.innerHeight - offset - 8,
          },
        })
      }
      useEffect(() => {
        observers.add(update)
        window.addEventListener('resize', hide)
        const escape = (e) => {
          if (e.key === 'Escape') hide()
          if (e.key === 'Escape' && dialog) {
            dialog = false
            refresh()
          }
        }
        window.addEventListener('keydown', escape)
        return () => {
          hold()
          window.removeEventListener('resize', hide)
          observers.delete(update)
          window.removeEventListener('keydown', escape)
        }
      }, [])
      const op = state?.operation
      const pending = active(op)
      const scheduled = op?.phase === 'waiting'
      const visible = scheduled && tip?.id === op.id
      useEffect(() => {
        if (!visible || fault) return
        const interval = setInterval(() => update((v) => v + 1), 1000)
        return () => clearInterval(interval)
      }, [visible, fault])
      const { count, labels, rows = [] } = state?.work ? summary(state) : { count: 0, labels: [] }
      const work = state?.work
      const heading = work?.installing
        ? errors.install
        : !work?.known
          ? t('无法可靠读取任务状态', 'Task status unavailable')
          : count
            ? t('还有 ' + count + ' 项工作未结束', count + ' active or queued')
            : t('正在确认空闲状态', 'Checking for idle')
      const dismiss = () => {
        dialog = false
        hidden = true
        refresh()
      }
      const portal = (v) => (createPortal ? createPortal(v, document.body) : v)
      const progress = scheduled
        ? t('已预约 · ', 'Scheduled · ') +
          (count || !work?.known || work.installing
            ? heading
            : t('连续空闲 5 秒后重启', 'Restart after 5 idle seconds'))
        : t(
            '正在重启。若已在系统弹窗取消，请撤销自动重开。',
            'Waiting for quit. If you cancelled in DSH, stop relaunch below.',
          )
      return h(
        React.Fragment,
        null,
        h(
          'button',
          {
            type: 'button',
            className: 'qr-head-btn',
            title: scheduled ? undefined : pending ? progress : title,
            onMouseEnter: scheduled ? show : undefined,
            onMouseLeave: scheduled ? leave : undefined,
            onFocus: scheduled ? show : undefined,
            onBlur: hide,
            'aria-describedby': visible ? 'qr-work' : undefined,
            'aria-label': scheduled ? t('撤销预约', 'Cancel schedule') : pending ? progress : title,
            disabled: busy,
            onClick: () => {
              hide()
              return act(scheduled ? 'cancel' : 'open')
            },
          },
          h(Icon, { paths: iconRestart.paths, size: 17 }),
          pending
            ? h('span', { className: 'qr-badge' }, scheduled ? (!fault && work?.known && count) || '…' : '•')
            : null,
        ),
        visible
          ? portal(
              h(
                'div',
                {
                  id: 'qr-work',
                  role: 'tooltip',
                  className: 'qr-card qr-tasks',
                  style: tip.style,
                  onMouseEnter: hold,
                  onMouseLeave: leave,
                },
                h('strong', null, fault ? unavailable : progress),
                !fault && Number.isFinite(op.deadline)
                  ? h(
                      'small',
                      { style: { fontVariantNumeric: 'tabular-nums' } },
                      countdown(op, work?.known && !work.installing && !count),
                    )
                  : null,
                !fault && work?.known && rows.length
                  ? h(
                      'ul',
                      null,
                      rows.map(({ label, status }, i) =>
                        h('li', { key: i }, h('span', null, label), h('small', null, status)),
                      ),
                    )
                  : null,
                h('small', null, t('点击重启按钮可撤销预约', 'Click the restart button to cancel')),
              ),
            )
          : null,
        dialog
          ? portal(
              h(
                'div',
                { className: 'qr-mask', onClick: dismiss },
                h(
                  'div',
                  {
                    className: 'qr-card',
                    role: 'dialog',
                    'aria-modal': true,
                    'aria-label': title,
                    onClick: (e) => e.stopPropagation(),
                  },
                  h('p', { className: 'qr-card-title' }, heading),
                  h(
                    'ul',
                    { className: 'qr-list' },
                    labels.map((label, i) => h('li', { key: i }, label)),
                    work.background
                      ? h('li', null, t('后台作业', 'Background jobs') + ' × ' + work.background)
                      : null,
                  ),
                  h(
                    'p',
                    { className: 'qr-card-body' },
                    t(
                      '预约后，所有任务结束且连续空闲 5 秒才会重启。预约有效期为 30 分钟。到期只取消预约，不会强制重启。',
                      'A scheduled restart requires 5 idle seconds after all tasks finish. After 30 minutes the schedule expires without forcing a restart.',
                    ),
                    h('br'),
                    t(
                      '选择“立即重启”可能中断任务，DSH 会按需确认。',
                      'Restarting now may interrupt tasks. DSH may ask for confirmation.',
                    ),
                  ),
                  h(
                    'div',
                    { className: 'qr-card-actions' },
                    btn(t('取消', 'Cancel'), dismiss),
                    btn(t('立即重启', 'Restart now'), () => act('now'), false, work.installing),
                    btn(waiting, () => act('wait'), true, !work.known),
                  ),
                ),
              ),
            )
          : null,
        !dialog && !hidden && (notice || (pending && !scheduled) || (scheduled && fault))
          ? portal(
              h(
                'div',
                { className: 'qr-status', role: 'status' },
                h('span', null, notice || (fault ? unavailable : progress)),
                fault ? btn(t('查看状态', 'Check status'), () => act('open-status')) : null,
                pending && !scheduled ? btn(t('撤销自动重开', 'Stop relaunch'), () => act('cancel')) : null,
                btn(close, dismiss),
              ),
            )
          : null,
      )
    }

    return {
      inject: ['slots', 'sessions'],
      apply(context) {
        ctx = context
        workspace = svcOf(ctx, 'uiWorkspace')
        try {
          ctx.inject(['uiWorkspace'], (c) => {
            workspace = c.uiWorkspace
          })
        } catch {}
        ctx.effect(() => {
          disposed = false
          poll()
          const timer = setInterval(poll, 3000)
          // The native cancel button has no public event. Continuing to type or
          // click in the desktop workspace after a quit request revokes relaunch.
          const resume = (e) => {
            if (
              desktop &&
              state?.operation?.phase === 'quitting' &&
              e.isTrusted &&
              !e.target?.closest?.('.qr-status,.qr-head-btn,.qr-mask')
            )
              act('cancel')
          }
          if (desktop) {
            window.addEventListener?.('pointerdown', resume, true)
            window.addEventListener?.('keydown', resume, true)
          }
          return () => {
            disposed = true
            clearInterval(timer)
            window.removeEventListener?.('pointerdown', resume, true)
            window.removeEventListener?.('keydown', resume, true)
          }
        })
        const slots = svcOf(ctx, 'slots')
        let styleEl = null
        try {
          styleEl = document.createElement('style')
          styleEl.setAttribute('data-plugin', 'dsh-quick-restart')
          styleEl.textContent = CSS
          document.head.appendChild(styleEl)
        } catch (e) {
          /* ignore */
        }
        try {
          /* conversation.session.header.utilities：会话头右侧工具区（list 槽位，owner props 为 marker-only）；
           * better-sidebar 同款用法；scope 为 session，仅在打开会话时渲染 */
          slots.inject('conversation.session.header.utilities', function () {
            return slots.register(
              {
                name: 'conversation.session.header.utilities',
                id: 'dsh-quick-restart',
                order: -20,
                label: function () {
                  return title
                },
              },
              () => h(HeaderButton, {}),
            )
          })
        } catch (e) {
          try {
            console.error('[dsh-quick-restart] 按钮注册失败', e)
          } catch (e2) {
            /* ignore */
          }
        }
        try {
          if (ctx.effect)
            ctx.effect(function () {
              return () => {
                try {
                  if (styleEl && styleEl.parentNode) styleEl.parentNode.removeChild(styleEl)
                } catch (e) {
                  /* ignore */
                }
              }
            }, 'dsh-quick-restart: styles')
        } catch (e) {
          /* ignore */
        }
      },
    }
  },
})

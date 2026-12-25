/* dsh-quick-restart · 客户端半片（Web 平台）
 *
 * 会话头右上角 utilities 区（conversation.session.header.utilities）「重启 DSH」图标按钮：
 *   点击 → 确认弹层（portal 到 body，避开 header 区 overflow 裁剪）→ POST /dsh-quick-restart/restart
 *   → 全屏「正在重启」覆盖层。宿主半片拉起孤儿脚本完成：完全退出 → 自动重开 → 把浏览器带回新地址。
 *   桌面内嵌窗口（dsh-app: 协议）不回连浏览器，窗口由 Electron 自动恢复。
 *   注意：该槽位 scope 为 session，仅在打开会话时渲染（宿主契约，同 better-sidebar 用法）。
 * 样式只用 --dsw-alias-* token（带浅色回退），明暗主题均可读。 */
window.__ModuleLoader__.load({
  id: '@summertig/dsh-quick-restart',
  factory(require) {
    const React = require('react');
    const h = React.createElement;
    const { useState, useEffect, useCallback, useRef } = React;
    let createPortal = null;
    try { createPortal = require('react-dom').createPortal } catch (e) { createPortal = null }

    const API = '/dsh-quick-restart';

    /* ---------- i18n：按浏览器语言自动中英切换（zh* → 中文，其余 → English） ---------- */
    const TEXT = {
      zh: {
        btnTitle: '完全重启 DSH（退出后自动重开）',
        btnAria: '完全重启 DSH',
        slotLabel: '重启 DSH',
        confirmTitle: '完全重启 DSH',
        confirmBody: '将完全退出 DSH，再自动重新打开；正在运行的会话任务会被中断。',
        confirmCancel: '取消',
        confirmGo: '重启',
        overlayTitle: 'DSH 正在重启…',
        overlaySub: '完全退出后会自动重新打开，完成后将自动弹出 DSH 新窗口。',
        overlayTip: '若在任务中断弹窗上点了取消，点下方按钮立即返回（95 秒后也会自动恢复）。',
        overlayBack: '已在弹窗点了取消，返回',
        errNotJson: '响应不是有效 JSON',
        errArmFail: '重启脚本拉起失败',
        errTimeout: '95 秒内未检测到 DSH 退出：若你在任务中断确认框上点了取消，本次重启已自动中止；也可重试。',
        errCancelled: '已中止等待重启：若你在任务中断弹窗上点了取消，DSH 未退出，可重试或继续使用。',
      },
      en: {
        btnTitle: 'Fully restart DSH (quit and relaunch)',
        btnAria: 'Fully restart DSH',
        slotLabel: 'Restart DSH',
        confirmTitle: 'Fully restart DSH',
        confirmBody: 'DSH will quit completely and relaunch automatically; running session tasks will be interrupted.',
        confirmCancel: 'Cancel',
        confirmGo: 'Restart',
        overlayTitle: 'Restarting DSH…',
        overlaySub: 'DSH will relaunch automatically after quitting; the browser is brought back to the new port when ready.',
        overlayTip: 'If you cancelled on the task-interruption dialog, click below to return now (auto-recovers after 95s).',
        overlayBack: 'Cancelled on the dialog, go back',
        errNotJson: 'Response is not valid JSON',
        errArmFail: 'Failed to launch the restart script',
        errTimeout: 'DSH did not quit within 95s: if you cancelled on the task-interruption dialog, this restart was aborted; you can retry.',
        errCancelled: 'Stopped waiting for restart: if you cancelled on the task-interruption dialog, DSH is still running; retry or continue working.',
      },
    };
    const L = ((() => { try { return navigator.language || 'en' } catch (e) { return 'en' } })().toLowerCase().startsWith('zh') ? TEXT.zh : TEXT.en);

    const svcOf = (ctx, n) => {
      try { if (ctx[n] && typeof ctx[n] === 'object') return ctx[n] } catch (e) { /* ignore */ }
      try { return typeof ctx.get === 'function' ? ctx.get(n) : undefined } catch (e) { return undefined }
    };

    /* Lucide refresh-cw 线性图标（stroke 风格对齐 DSW），hover 时旋转一圈 */
    const iconRestart = {
      paths: [
        'M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8',
        'M21 3v5h-5',
        'M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16',
        'M8 16H3v5',
      ],
    };
    const Icon = ({ paths, size }) =>
      h('svg', { width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 2, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': 'true' },
        paths.map((d, i) => h('path', { key: i, d })));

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
.qr-overlay{position:fixed;inset:0;z-index:99999;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:12px;background:var(--dsw-alias-bg-layer-1,#fff);color:var(--dsw-alias-label-primary,#1c1f26)}
.qr-spinner{width:30px;height:30px;border-radius:50%;border:2.5px solid var(--dsw-alias-border-l2,#d0d4dc);border-top-color:var(--dsw-alias-label-primary,#1c1f26);animation:qr-spin .8s linear infinite}
@keyframes qr-spin{to{transform:rotate(360deg)}}
@media (prefers-reduced-motion: reduce){.qr-spinner{animation:none}}
.qr-overlay-title{margin:0;font-size:14px;font-weight:600}
.qr-overlay-sub{margin:0;max-width:420px;text-align:center;font-size:12.5px;line-height:1.7;color:var(--dsw-alias-label-secondary,#6b7280)}
.qr-overlay-tip{margin:0;max-width:420px;text-align:center;font-size:12px;line-height:1.7;color:var(--dsw-alias-label-caption,#9aa0ab)}
.qr-overlay-cancel{margin-top:10px}
`;

    /* ---------- 确认弹层 ---------- */
    const ConfirmLayer = ({ onConfirm, onCancel, error }) =>
      h('div', { className: 'qr-mask', onClick: onCancel },
        h('div', { className: 'qr-card', onClick: (e) => { try { e.stopPropagation() } catch (e2) { /* ignore */ } }, role: 'dialog', 'aria-modal': 'true', 'aria-label': L.confirmTitle },
          h('p', { className: 'qr-card-title' }, L.confirmTitle),
          error
            ? h('p', { className: 'qr-card-body is-error' }, error)
            : h('p', { className: 'qr-card-body' }, L.confirmBody),
          h('div', { className: 'qr-card-actions' },
            h('button', { type: 'button', className: 'qr-btn qr-btn-ghost', onClick: onCancel }, L.confirmCancel),
            h('button', { type: 'button', className: 'qr-btn qr-btn-primary', onClick: onConfirm, autoFocus: true }, L.confirmGo),
          ),
        ),
      );

    /* ---------- 重启中覆盖层（宿主退出后页面断连，此层由已渲染 DOM 保持） ---------- */
    const RestartOverlay = ({ onCancelWaiting }) =>
      h('div', { className: 'qr-overlay' },
        h('div', { className: 'qr-spinner' }),
        h('p', { className: 'qr-overlay-title' }, L.overlayTitle),
        h('p', { className: 'qr-overlay-sub' }, L.overlaySub),
        h('p', { className: 'qr-overlay-tip' }, L.overlayTip),
        onCancelWaiting
          ? h('button', { type: 'button', className: 'qr-btn qr-btn-ghost qr-overlay-cancel', onClick: onCancelWaiting }, L.overlayBack)
          : null,
      );

    /* ---------- 会话头右上角按钮 ---------- */
    const HeaderButton = ({ hasRunning }) => {
      const [confirming, setConfirming] = useState(false);
      const [restarting, setRestarting] = useState(false);
      const [error, setError] = useState('');
      const pollTimer = useRef(null);
      const onCancel = useCallback(() => { setConfirming(false); setError('') }, []);

      const stopPoll = useCallback(() => {
        if (pollTimer.current) { try { clearInterval(pollTimer.current) } catch (e) { /* ignore */ } pollTimer.current = null }
      }, []);

      useEffect(() => stopPoll, [stopPoll]);

      useEffect(() => {
        if (!confirming) return undefined;
        const onKey = (e) => { try { if (e.key === 'Escape') onCancel() } catch (e2) { /* ignore */ } };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
      }, [confirming, onCancel]);

      const doRestart = useCallback(async () => {
        setConfirming(false);
        setRestarting(true);
        /* 桌面内嵌窗口（dsh-app: 协议）不回连浏览器；外部浏览器场景脚本会带新地址回来 */
        const client = (() => { try { return location.protocol === 'dsh-app:' ? 'desktop' : 'browser' } catch (e) { return 'browser' } })();
        let armedRunId = '';
        try {
          const r = await fetch(`${API}/restart`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ client }),
          });
          const d = await r.json().catch(() => ({ ok: false, reason: L.errNotJson }));
          if (!d.ok) { setRestarting(false); setConfirming(true); setError(d.reason || L.errArmFail); return }
          if (typeof d.runId === 'string' && d.runId.length > 0) armedRunId = d.runId;
        } catch (e) {
          /* 网络错误大概率是宿主已在退出；保持覆盖层，交给脚本收尾 */
          try { console.warn('[dsh-quick-restart] restart POST failed:', (e && e.message) || e) } catch (e2) { /* ignore */ }
          return;
        }
        /* arm 成功 ≠ 一定会重启：宿主可能在任务中断确认框上被用户取消退出。
         * 轮询 state（与 restart.js 的 90 秒退出宽限对齐，留 5 秒余量）：
         *   GET 失败     → 宿主退出中（正常路径），停轮询，保持覆盖层直到页面销毁；
         *   runId 变化   → 新宿主已就绪，停轮询，页面即将被带回新地址/销毁；
         *   95 秒仍连通且 runId 未变 → 重启被取消或退出失败，收起覆盖层并提示。 */
        const startedAt = Date.now();
        stopPoll();
        pollTimer.current = setInterval(async () => {
          if (Date.now() - startedAt > 95_000) {
            stopPoll();
            setRestarting(false);
            setConfirming(true);
            setError(L.errTimeout);
            return;
          }
          try {
            const s = await fetch(`${API}/state`, { cache: 'no-store' });
            const data = await s.json().catch(() => null);
            if (data && armedRunId && data.runId && data.runId !== armedRunId) stopPoll();
          } catch (e) {
            stopPoll();
          }
        }, 3000);
      }, [stopPoll]);

      const cancelWaiting = useCallback(() => {
        stopPoll();
        setRestarting(false);
        setConfirming(true);
        setError(L.errCancelled);
      }, [stopPoll]);

      const onClick = useCallback(() => {
        setError('');
        /* 有正在运行的会话任务才弹确认；检测异常时保守弹确认（防误杀任务） */
        let running = true;
        try { running = hasRunning ? hasRunning() : true } catch (e) { running = true }
        if (running) setConfirming(true); else doRestart();
      }, [hasRunning, doRestart]);

      /* header utilities 区容器 overflow 裁剪（契约注明 overlays must portal），弹层一律 portal 到 document.body */
      const portal = (v) => (createPortal ? createPortal(v, document.body) : v);
      return h(React.Fragment, null,
        h('button', {
          type: 'button',
          className: 'qr-head-btn',
          title: L.btnTitle,
          'aria-label': L.btnAria,
          onClick,
        },
          h(Icon, { paths: iconRestart.paths, size: 17 }),
        ),
        confirming ? portal(h(ConfirmLayer, { onConfirm: doRestart, onCancel, error })) : null,
        restarting ? portal(h(RestartOverlay, { onCancelWaiting: cancelWaiting })) : null,
      );
    };

    /* 必须声明依赖（summer-req-board 实测结论）：否则 apply 可能早于 slots 服务就绪；
     * sessions 必须显式声明，否则运行时抛 cannot get property "sessions" without inject（better-sidebar 同款） */
    return {
      inject: ['slots', 'sessions'],
      apply(ctx) {
        /* ---------- 浏览器在场心跳（1.0.7 起） ----------
         * 桌面内嵌环境（dsh-app:）不报；浏览器环境加载即报 + 每 60s 一次。
         * 宿主半片据此在「桌面触发的重启」中也带回浏览器回连（5 分钟在场窗口）。 */
        const isBrowserEnv = (() => { try { return location.protocol !== 'dsh-app:' } catch (e) { return true } })();
        let heartbeatTimer = null;
        if (isBrowserEnv) {
          const beat = () => { try { fetch(`${API}/state?client=browser`, { cache: 'no-store' }).catch(() => {}) } catch (e) { /* ignore */ } };
          beat();
          heartbeatTimer = setInterval(beat, 60_000);
        }
        try { if (ctx.effect) ctx.effect(function () {
          return () => { try { if (heartbeatTimer) clearInterval(heartbeatTimer) } catch (e) { /* ignore */ } }
        }, 'dsh-quick-restart: browser heartbeat') } catch (e) { /* ignore */ }

        const slots = svcOf(ctx, 'slots');
        if (!slots || typeof slots.inject !== 'function' || typeof slots.register !== 'function') {
          try { console.error('[dsh-quick-restart] slots 服务不可用，按钮未注册') } catch (e) { /* ignore */ }
          return;
        }
        /* 是否有正在运行的会话任务：sessions.list 快照行的 running 位（宿主 live running-state，SessionSummary.running） */
        const hasRunning = () => {
          const snap = (() => { try { return ctx.sessions?.list?.getSnapshot?.() } catch (e) { return undefined } })();
          if (!snap || !Array.isArray(snap.ids) || !snap.byId) throw new Error('sessions 快照不可用');
          return snap.ids.some((id) => { const row = snap.byId[id]; return !!(row && row.running) });
        };
        let styleEl = null;
        try {
          styleEl = document.createElement('style');
          styleEl.setAttribute('data-plugin', 'dsh-quick-restart');
          styleEl.textContent = CSS;
          document.head.appendChild(styleEl);
        } catch (e) { /* ignore */ }
        try {
          /* conversation.session.header.utilities：会话头右侧工具区（list 槽位，owner props 为 marker-only）；
           * better-sidebar 同款用法；scope 为 session，仅在打开会话时渲染 */
          slots.inject('conversation.session.header.utilities', function () {
            return slots.register(
               { name: 'conversation.session.header.utilities', id: 'dsh-quick-restart', order: -20, label: function () { return L.slotLabel } },
              () => h(HeaderButton, { hasRunning }),
            );
          });
        } catch (e) {
          try { console.error('[dsh-quick-restart] 按钮注册失败', e) } catch (e2) { /* ignore */ }
        }
        try { if (ctx.effect) ctx.effect(function () {
          return () => { try { if (styleEl && styleEl.parentNode) styleEl.parentNode.removeChild(styleEl) } catch (e) { /* ignore */ } }
        }, 'dsh-quick-restart: styles') } catch (e) { /* ignore */ }
      },
    };
  },
});

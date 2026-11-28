/* dsh-quick-restart · 客户端半片（Web 平台）
 *
 * 侧边栏底部（设置行上方）常驻「重启 DSH」按钮：
 *   点击 → 确认弹层 → POST /quick-restart/restart → 全屏「正在重启」覆盖层。
 *   宿主半片拉起孤儿脚本完成：完全退出 → 自动重开 → 把浏览器带回新地址。
 *   桌面内嵌窗口（dsh-app: 协议）不回连浏览器，窗口由 Electron 自动恢复。
 * 样式只用 --dsw-alias-* token（带浅色回退），明暗主题均可读。 */
window.__ModuleLoader__.load({
  id: '@local/dsh-quick-restart',
  factory(require) {
    const React = require('react');
    const h = React.createElement;
    const { useState, useEffect, useCallback, useRef } = React;

    const API = '/quick-restart';

    const svcOf = (ctx, n) => {
      try { if (ctx[n] && typeof ctx[n] === 'object') return ctx[n] } catch (e) { /* ignore */ }
      try { return typeof ctx.get === 'function' ? ctx.get(n) : undefined } catch (e) { return undefined }
    };

    /* Material restart_alt：环形重启箭头，线条风格继承颜色 */
    const iconRestart = 'M12 5V3.2c0-.6-.7-1-1.2-.5L7.4 6.5c-.3.4-.3.9 0 1.3l3.4 3.8c.5.5 1.2.1 1.2-.5V9c2.8 0 5 2.2 5 5s-2.2 5-5 5-5-2.2-5-5H5c0 3.9 3.1 7 7 7s7-3.1 7-7-3.1-7-7-7z';
    const Icon = ({ d, size }) =>
      h('svg', { width: size, height: size, viewBox: '0 0 24 24', fill: 'currentColor', 'aria-hidden': 'true' },
        h('path', { d }));

    const CSS = `
.qr-foot-btn{display:flex;align-items:center;justify-content:center;gap:8px;box-sizing:border-box;flex:0 0 36px;width:36px;height:36px;margin:4px 2px;padding:0;border:0;border-radius:var(--dsw-radius-md,12px);background:transparent;color:var(--dsw-alias-label-primary,#1c1f26);cursor:pointer;transition:background .15s ease}
.qr-foot-btn:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(15,17,21,.08))}
.qr-foot-btn:focus-visible{outline:2px solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary,#4675dc));outline-offset:-2px}
.qr-foot-btn.is-wide{flex:1 1 auto;width:auto;justify-content:flex-start;padding:0 10px;font-size:12.5px;font-weight:500}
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
`;

    /* ---------- 确认弹层 ---------- */
    const ConfirmLayer = ({ onConfirm, onCancel, error }) =>
      h('div', { className: 'qr-mask', onClick: onCancel },
        h('div', { className: 'qr-card', onClick: (e) => { try { e.stopPropagation() } catch (e2) { /* ignore */ } }, role: 'dialog', 'aria-modal': 'true', 'aria-label': '完全重启 DSH' },
          h('p', { className: 'qr-card-title' }, '完全重启 DSH'),
          error
            ? h('p', { className: 'qr-card-body is-error' }, error)
            : h('p', { className: 'qr-card-body' },
                '将完全退出 DSH，再自动重新打开；正在运行的会话任务会被中断。'),
          h('div', { className: 'qr-card-actions' },
            h('button', { type: 'button', className: 'qr-btn qr-btn-ghost', onClick: onCancel }, '取消'),
            h('button', { type: 'button', className: 'qr-btn qr-btn-primary', onClick: onConfirm, autoFocus: true }, '重启'),
          ),
        ),
      );

    /* ---------- 重启中覆盖层（宿主退出后页面断连，此层由已渲染 DOM 保持） ---------- */
    const RestartOverlay = () =>
      h('div', { className: 'qr-overlay' },
        h('div', { className: 'qr-spinner' }),
        h('p', { className: 'qr-overlay-title' }, 'DSH 正在重启…'),
        h('p', { className: 'qr-overlay-sub' }, '完全退出后会自动重新打开，完成后将自动弹出 DSH 新窗口。'),
        h('p', { className: 'qr-overlay-tip' }, '若长时间无响应：请到桌面确认任务中断弹窗，或手动打开 DSH。'),
      );

    /* ---------- 侧栏底部按钮 ---------- */
    const FooterButton = ({ wide }) => {
      const [confirming, setConfirming] = useState(false);
      const [restarting, setRestarting] = useState(false);
      const [error, setError] = useState('');
      const onCancel = useCallback(() => { setConfirming(false); setError('') }, []);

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
        try {
          const r = await fetch(`${API}/restart`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ client }),
          });
          const d = await r.json().catch(() => ({ ok: false, reason: '响应不是有效 JSON' }));
          if (!d.ok) { setRestarting(false); setConfirming(true); setError(d.reason || '重启脚本拉起失败'); return }
        } catch (e) {
          /* 网络错误大概率是宿主已在退出；保持覆盖层，交给脚本收尾 */
          try { console.warn('[dsh-quick-restart] restart POST failed:', (e && e.message) || e) } catch (e2) { /* ignore */ }
        }
      }, []);

      return h(React.Fragment, null,
        h('button', {
          type: 'button',
          className: 'qr-foot-btn' + (wide ? ' is-wide' : ''),
          title: '完全重启 DSH（退出后自动重开）',
          'aria-label': '完全重启 DSH',
          onClick: () => { setError(''); setConfirming(true) },
        },
          h(Icon, { d: iconRestart, size: wide ? 16 : 18 }),
          wide ? h('span', null, '重启 DSH') : null,
        ),
        confirming ? h(ConfirmLayer, { onConfirm: doRestart, onCancel, error }) : null,
        restarting ? h(RestartOverlay) : null,
      );
    };

    /* 必须声明依赖（summer-req-board 实测结论）：否则 apply 可能早于 slots 服务就绪 */
    return {
      inject: ['slots'],
      apply(ctx) {
        const slots = svcOf(ctx, 'slots');
        if (!slots || typeof slots.inject !== 'function' || typeof slots.register !== 'function') {
          try { console.error('[dsh-quick-restart] slots 服务不可用，按钮未注册') } catch (e) { /* ignore */ }
          return;
        }
        let styleEl = null;
        try {
          styleEl = document.createElement('style');
          styleEl.setAttribute('data-plugin', 'dsh-quick-restart');
          styleEl.textContent = CSS;
          document.head.appendChild(styleEl);
        } catch (e) { /* ignore */ }
        try {
          /* sidebar.footer.action：宿主侧栏底部、设置行上方的操作位（list 槽位，owner props 仅 wide） */
          slots.inject('sidebar.footer.action', function () {
            return slots.register(
              { name: 'sidebar.footer.action', id: 'dsh-quick-restart', order: 10, label: function () { return '重启 DSH' } },
              (props) => h(FooterButton, { wide: props?.wide }),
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

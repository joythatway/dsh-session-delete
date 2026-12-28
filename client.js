/**
 * Client half of the session-delete bundle.
 *
 * Adds "Delete session…" to the Session context menu (right-click or the row's
 * more menu), opens a confirmation dialog in the frame-wide overlay layer, and
 * asks the owner-only Host route to run DSH's workspace deletion path.
 */
window.__ModuleLoader__.load({
  id: '@joythatway/dsh-session-delete',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useCallback, useEffect, useRef, useState, useSyncExternalStore } = React
    const NS = 'session-delete'
    const DELETE_PATH = '/session-delete/delete'

    const zh = {
      'menu.delete': '删除会话…',
      'confirm.title': '永久删除会话？',
      'confirm.desc': '“{title}”会从 DSH 的本地会话存储中永久删除，并连同它派生的子代理、侧会话记录一起移除。此操作无法恢复。',
      'confirm.note': '若会话里还有任务在运行，会先停止它们。会话生成的文件、附件对象和已上传到 DeepSeek 的日志不会被删除；搜索索引或第三方插件缓存可能稍后才清理。',
      'cancel': '取消',
      'close': '关闭',
      'confirm.action': '永久删除',
      'confirm.pending': '正在删除…',
      'current.title': '当前会话无法删除',
      'current.desc': '这是你正在查看的会话。请先切换到其他会话，再回来删除它。',
      'current.action': '知道了',
      'error.failed': '删除失败，请重试。',
      'error.http': '删除失败（HTTP {status}）。',
      'error.unknown': '删除失败：{message}',
      'error.unknown-session': '该会话已经不存在，可能已被删除。',
      'error.subagent': '这是由其他会话创建的子代理会话，只能随创建它的主会话一起删除。',
      'error.unsupported': '当前会话存储后端不支持删除。',
      'error.owned': '这个会话仍被 DSH 占用着，通常是它还在当前 DSH 里被打开或保留。请完全退出 DSH 后重新打开，再直接删除它（不要先点开这个会话）。',
      'error.release-timeout': '没能及时停止该会话中正在运行的工作，请稍后再试。',
      'error.partial': '部分会话记录未能删除，请再试一次。',
      'error.forbidden': '只有本机的 DSH 所有者可以删除会话。',
      'error.timeout': '删除请求超时了。请查看会话列表确认它是否已被删除，再决定是否重试。',
    }
    const en = {
      'menu.delete': 'Delete session…',
      'confirm.title': 'Permanently delete this session?',
      'confirm.desc': '“{title}” will be permanently removed from DSH’s local session store, together with any subagent and side-conversation records it created. This cannot be undone.',
      'confirm.note': 'Any work running in the session is stopped first. Files the session created, attachment objects, and logs already uploaded to DeepSeek are not deleted; search indexes and third-party plugin caches may clear later.',
      'cancel': 'Cancel',
      'close': 'Close',
      'confirm.action': 'Delete permanently',
      'confirm.pending': 'Deleting…',
      'current.title': 'This session can’t be deleted yet',
      'current.desc': 'You’re currently viewing this session. Switch to another session first, then come back to delete it.',
      'current.action': 'Got it',
      'error.failed': 'Delete failed. Please try again.',
      'error.http': 'Delete failed (HTTP {status}).',
      'error.unknown': 'Delete failed: {message}',
      'error.unknown-session': 'That session no longer exists; it may already have been deleted.',
      'error.subagent': 'This subagent session can only be deleted together with the session that created it.',
      'error.unsupported': 'The current session storage backend does not support deletion.',
      'error.owned': 'DSH is still holding this session, usually because it was opened or kept in the current DSH run. Quit DSH completely, reopen it, and delete the session directly without opening it first.',
      'error.release-timeout': 'The session’s running work could not be stopped in time. Please try again.',
      'error.partial': 'Some session records could not be deleted. Please try again.',
      'error.forbidden': 'Only the local DSH owner can delete sessions.',
      'error.timeout': 'The delete request timed out. Check whether the session is gone from the list before trying again.',
    }

    const styles = [
      '.dsh-sd-root{pointer-events:auto;position:fixed;inset:0;z-index:1000;display:flex;align-items:center;justify-content:center;padding:max(24px,var(--dsh-frame-overlay-top,24px)) 24px;}',
      '.dsh-sd-mask{position:absolute;inset:var(--dsh-frame-chrome-top,0px) 0 0;background:var(--dsw-alias-bg-mask-1);-webkit-backdrop-filter:var(--dsw-mask-blur);backdrop-filter:var(--dsw-mask-blur);}',
      '.dsh-sd-dialog{box-sizing:border-box;position:relative;z-index:1;display:flex;flex-direction:column;gap:20px;width:min(400px,100%);max-height:100%;padding:0 0 24px;overflow:hidden;border:0;border-radius:var(--dsw-radius-panel);background:var(--dsw-alias-bg-layer-2);box-shadow:var(--dsw-elevation-prominent);outline:none;animation:dsh-sd-enter var(--ds-transition-duration) var(--ds-ease-in-out);}',
      '@keyframes dsh-sd-enter{from{opacity:0}to{opacity:1}}',
      '@media (prefers-reduced-motion:reduce){.dsh-sd-dialog{animation:none}}',
      '.dsh-sd-content{box-sizing:border-box;display:flex;flex:0 1 auto;flex-direction:column;width:100%;min-height:0;padding:22px 24px 0;overflow-y:auto;}',
      '.dsh-sd-header{display:flex;align-items:flex-start;justify-content:space-between;gap:8px;}',
      '.dsh-sd-title{margin:0;font-size:16px;line-height:24px;font-weight:500;color:var(--dsw-alias-label-primary);}',
      '.dsh-sd-close{flex:none;display:inline-flex;align-items:center;justify-content:center;width:28px;height:28px;padding:0;border:none;border-radius:var(--dsw-radius-sm);background:transparent;cursor:pointer;color:var(--dsw-alias-label-secondary);}',
      '.dsh-sd-close:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover);}',
      '.dsh-sd-close:disabled{opacity:.4;cursor:not-allowed;}',
      '.dsh-sd-close:focus-visible,.dsh-sd-btn:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:2px;}',
      '.dsh-sd-desc{margin:12px 0 0;font-size:14px;line-height:22px;color:var(--dsw-alias-label-primary);overflow-wrap:anywhere;}',
      '.dsh-sd-note{margin:10px 0 0;font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary);}',
      '.dsh-sd-status{margin:10px 0 0;font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary);}',
      '.dsh-sd-error{margin:10px 0 0;font-size:12px;line-height:18px;color:var(--dsw-alias-state-error-primary);overflow-wrap:anywhere;}',
      '.dsh-sd-footer{box-sizing:border-box;display:flex;flex:none;align-items:center;justify-content:flex-end;gap:8px;padding:20px 24px 0;}',
      '.dsh-sd-btn{box-sizing:border-box;display:inline-flex;align-items:center;justify-content:center;gap:4px;height:36px;padding:0 14px;border:0.5px solid transparent;border-radius:var(--dsw-radius-md);cursor:pointer;font:inherit;font-size:14px;line-height:22px;color:var(--dsw-alias-label-primary);background:transparent;box-shadow:inset 0 0 0 var(--dsh-hairline-width,0.5px) var(--dsh-button-outline-color,var(--dsw-alias-border-l3));}',
      '.dsh-sd-btn:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover);}',
      '.dsh-sd-btn:disabled{cursor:not-allowed;opacity:.4;}',
      '.dsh-sd-btn-danger:not(:disabled){color:var(--dsw-alias-state-error-primary);}',
    ].join('')

    /** One dialog request at a time for this Client plugin instance. */
    function createDialogStore() {
      let state = null
      let seq = 0
      const listeners = new Set()
      return {
        subscribe(listener) {
          listeners.add(listener)
          return () => { listeners.delete(listener) }
        },
        getSnapshot() { return state },
        open(sessionId, displayTitle, kind) {
          state = { seq: ++seq, sessionId, displayTitle, kind }
          for (const listener of [...listeners]) listener()
        },
        close() {
          if (state === null) return
          state = null
          for (const listener of [...listeners]) listener()
        },
        markCurrent(sessionId) {
          if (state === null || state.sessionId !== sessionId || state.kind === 'current') return
          state = { ...state, kind: 'current' }
          for (const listener of [...listeners]) listener()
        },
      }
    }

    /** Localized message for one failed Host response. */
    function errorMessage(payload, t) {
      const name = payload !== null && typeof payload === 'object' && typeof payload.name === 'string'
        ? payload.name
        : ''
      switch (name) {
        case 'WorkspaceUnknownSessionError': return t('error.unknown-session')
        case 'WorkspaceSessionDeleteOriginError': return t('error.subagent')
        case 'WorkspaceSessionDeleteUnsupportedError': return t('error.unsupported')
        case 'WorkspaceSessionReleaseTimeoutError': return t('error.release-timeout')
        case 'WorkspaceSessionDeleteFailedError': return t('error.partial')
        case 'SessionAlreadyOwnedError': return t('error.owned')
        case 'ForbiddenError': return t('error.forbidden')
        default:
          if (payload !== null && typeof payload === 'object' && typeof payload.message === 'string' && payload.message !== '') {
            return t('error.unknown', { message: payload.message })
          }
          return t('error.failed')
      }
    }

    /** Small inline close glyph so the dialog needs no Client package import. */
    function CloseGlyph() {
      return h('svg', { viewBox: '0 0 14 14', width: 14, height: 14, 'aria-hidden': true },
        h('path', {
          d: 'M3 3l8 8M11 3l-8 8', fill: 'none', stroke: 'currentColor',
          strokeWidth: 1.5, strokeLinecap: 'round',
        }))
    }

    /** One request's dialog: busy and error state live only as long as the request. */
    function DialogBody({ request, store, t, onDeleted, isCurrent: isCurrentSession }) {
      const [busy, setBusy] = useState(false)
      const [error, setError] = useState(null)
      const dialogRef = useRef(null)
      const cancelRef = useRef(null)
      const confirmRef = useRef(null)
      const busyRef = useRef(false)
      busyRef.current = busy
      const isCurrent = request.kind === 'current'
      const titleId = 'dsh-sd-title-' + String(request.seq)

      const close = useCallback(() => {
        if (busyRef.current) return
        store.close()
      }, [store])

      useEffect(() => {
        const previous = typeof document === 'undefined' ? null : document.activeElement
        const initial = cancelRef.current || confirmRef.current || dialogRef.current
        if (initial && typeof initial.focus === 'function') initial.focus()
        return () => {
          if (previous && typeof previous.focus === 'function' && previous.isConnected) previous.focus()
        }
      }, [])

      useEffect(() => {
        function onKeyDown(event) {
          if (event.key === 'Escape') {
            event.preventDefault()
            event.stopPropagation()
            if (!busyRef.current) store.close()
            return
          }
          if (event.key !== 'Tab') return
          const root = dialogRef.current
          if (!root) return
          const items = Array.from(root.querySelectorAll('button:not([disabled])'))
          if (items.length === 0) {
            event.preventDefault()
            if (root && typeof root.focus === 'function') root.focus()
            return
          }
          const first = items[0]
          const last = items[items.length - 1]
          if (event.shiftKey && document.activeElement === first) {
            event.preventDefault()
            last.focus()
          } else if (!event.shiftKey && document.activeElement === last) {
            event.preventDefault()
            first.focus()
          }
        }
        document.addEventListener('keydown', onKeyDown, true)
        return () => { document.removeEventListener('keydown', onKeyDown, true) }
      }, [store])

      const confirm = useCallback(async () => {
        if (typeof isCurrentSession === 'function' && isCurrentSession(request.sessionId)) {
          // The main view may have changed while this dialog was open.
          busyRef.current = false
          setBusy(false)
          store.markCurrent(request.sessionId)
          return
        }
        setBusy(true)
        setError(null)
        busyRef.current = true
        const controller = new AbortController()
        const timer = setTimeout(() => { controller.abort() }, 30000)
        try {
          const response = await fetch(DELETE_PATH, {
            method: 'POST',
            headers: { 'content-type': 'application/json', accept: 'application/json' },
            body: JSON.stringify({ sessionId: request.sessionId }),
            signal: controller.signal,
          })
          let payload = null
          try { payload = await response.json() } catch (_error) { payload = null }
          if (!response.ok || payload === null || payload.ok !== true) {
            const message = errorMessage(payload, t)
            throw new Error(message)
          }
          clearTimeout(timer)
          store.close()
          if (typeof onDeleted === 'function') onDeleted()
        } catch (reason) {
          clearTimeout(timer)
          busyRef.current = false
          setBusy(false)
          const timedOut = reason !== null && typeof reason === 'object' && reason.name === 'AbortError'
          setError(timedOut ? t('error.timeout') : (reason instanceof Error ? reason.message : String(reason)))
        }
      }, [isCurrentSession, onDeleted, request.sessionId, store, t])

      return h('div', { className: 'dsh-sd-root', role: 'presentation' },
        h('style', null, styles),
        h('div', { className: 'dsh-sd-mask', 'aria-hidden': true, onClick: close }),
        h('div', {
          ref: dialogRef, className: 'dsh-sd-dialog', role: 'dialog', 'aria-modal': 'true',
          'aria-labelledby': titleId, tabIndex: -1,
        },
          h('div', { className: 'dsh-sd-content' },
            h('div', { className: 'dsh-sd-header' },
              h('h2', { id: titleId, className: 'dsh-sd-title' }, isCurrent ? t('current.title') : t('confirm.title')),
              h('button', {
                type: 'button', className: 'dsh-sd-close', 'aria-label': t('close'),
                disabled: busy, onClick: close,
              }, h(CloseGlyph)),
            ),
            h('p', { className: 'dsh-sd-desc' },
              isCurrent ? t('current.desc') : t('confirm.desc', { title: request.displayTitle })),
            isCurrent ? null : h('p', { className: 'dsh-sd-note' }, t('confirm.note')),
            busy ? h('div', { className: 'dsh-sd-status', role: 'status' }, t('confirm.pending')) : null,
            error === null ? null : h('div', { className: 'dsh-sd-error', role: 'alert' }, error),
          ),
          h('div', { className: 'dsh-sd-footer' },
            isCurrent
              ? h('button', {
                  ref: confirmRef, type: 'button', className: 'dsh-sd-btn',
                  onClick: close,
                }, t('current.action'))
              : [
                  h('button', {
                    key: 'cancel', ref: cancelRef, type: 'button', className: 'dsh-sd-btn',
                    disabled: busy, onClick: close,
                  }, t('cancel')),
                  h('button', {
                    key: 'delete', ref: confirmRef, type: 'button',
                    className: 'dsh-sd-btn dsh-sd-btn-danger',
                    disabled: busy, onClick: confirm,
                  }, busy ? t('confirm.pending') : t('confirm.action')),
                ],
          ),
        ),
      )
    }

    /** Rendered in shell.overlay: nothing until a menu action asks for a dialog. */
    function DeleteDialog({ store, t, onDeleted, isCurrent }) {
      const request = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot)
      if (request === null) return null
      return h(DialogBody, { key: String(request.seq), request, store, t, onDeleted, isCurrent })
    }

    return {
      inject: ['slots', 'locale', 'contextMenus', 'uiSession', 'sessions'],
      apply(ctx) {
        ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'session-delete: dictionaries')
        const t = ctx.locale.bind(NS)
        const store = createDialogStore()

        const isCurrentSession = (sessionId) => {
          try {
            const binding = ctx.uiSession.adapter.current.getSnapshot()
            return binding !== undefined && binding.key === sessionId
          } catch (_error) {
            // A missing main-view binding is not a reason to lose the menu action.
            return false
          }
        }

        ctx.effect(() => ctx.contextMenus.register({
          id: 'session.delete',
          target: 'session',
          order: 700,
          observe: () => [ctx.locale],
          resolve: ({ sessionId, displayTitle }) => [{
            id: 'delete',
            label: t('menu.delete'),
            danger: true,
            separatorBefore: true,
            run: () => {
              store.open(sessionId, displayTitle, isCurrentSession(sessionId) ? 'current' : 'confirm')
            },
          }],
        }), 'session-delete: session context menu')

        ctx.slots.inject('shell.overlay', () => ctx.slots.register(
          { name: 'shell.overlay', id: 'session-delete.dialog', order: 100, locale: NS },
          (props) => h(DeleteDialog, {
            store,
            t: props !== null && typeof props === 'object' && typeof props.t === 'function' ? props.t : t,
            isCurrent: isCurrentSession,
            onDeleted: () => {
              Promise.resolve()
                .then(() => ctx.sessions.refresh())
                .catch(() => {
                  // The deletion already succeeded. Reloading is the fallback that
                  // still removes the stale row instead of leaving it on screen.
                  if (typeof window !== 'undefined' && window.location
                    && typeof window.location.reload === 'function') window.location.reload()
                })
            },
          }),
        ))
      },
    }
  },
})

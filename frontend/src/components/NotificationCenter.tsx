import { useCallback, useEffect, useRef, useState } from 'react'
import { api } from '../api'
import { setAppBadge } from '../push'
import { useApp } from '../state/AppContext'
import type { NotificationItem } from '../types'
import { Icon, relativeDay, useWry } from './ui'

const KIND_ICON: Record<NotificationItem['kind'], string> = {
  tokens: 'pie',
  keys: 'key',
  todos: 'clock',
  research: 'trophy',
  system: 'bell',
}

/** The bell in the header: an inbox of alerts, with toasts for new ones while the app is open. */
export function NotificationCenter() {
  const { dispatch, openPanel, toast, confirm } = useApp()
  const wry = useWry()
  const [items, setItems] = useState<NotificationItem[]>([])
  const [unread, setUnread] = useState(0)
  const [open, setOpen] = useState(false)
  const seen = useRef<Set<string> | null>(null)
  const wrapRef = useRef<HTMLDivElement>(null)

  const load = useCallback(async () => {
    try {
      const r = await api.notifications(30)
      setItems(r.items)
      setUnread(r.unread)
      setAppBadge(r.unread)
      if (seen.current === null) {
        seen.current = new Set(r.items.map((i) => i.id)) // do not toast what was already there
      } else {
        for (const n of r.items.slice().reverse()) {
          if (!seen.current.has(n.id)) {
            seen.current.add(n.id)
            if (!n.read_at) toast(`${n.title}${n.body ? `: ${n.body}` : ''}`, n.level === 'error' ? 'error' : 'info')
          }
        }
      }
    } catch {
      // not signed in or offline: try again at the next tick
    }
  }, [])

  useEffect(() => {
    void load()
    const tick = window.setInterval(() => document.visibilityState === 'visible' && void load(), 20_000)
    const onVisible = () => document.visibilityState === 'visible' && void load()
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      window.clearInterval(tick)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [load])

  const goTo = useCallback(
    (kind: NotificationItem['kind'] | undefined, link = '') => {
      const section = kind === 'tokens' ? 'tasks' : kind === 'keys' ? 'models' : kind === 'system' ? 'notifications' : ''
      if (kind === 'todos' || link === '#calendar') openPanel('calendar')
      else if (kind === 'research' || link === '#research') openPanel('research')
      else {
        if (section) dispatch({ type: 'SET_SETTINGS_SECTION', section })
        openPanel('settings')
      }
    },
    [dispatch, openPanel],
  )

  // A tap on a push notification asks the open app to jump to the right place.
  useEffect(() => {
    const onMessage = (e: MessageEvent) => {
      if (e.data?.type === 'open') goTo(undefined, String(e.data.url || '').replace(/^\/+/, ''))
    }
    navigator.serviceWorker?.addEventListener('message', onMessage)
    return () => navigator.serviceWorker?.removeEventListener('message', onMessage)
  }, [goTo])

  useEffect(() => {
    if (!open) return
    const onDown = (e: PointerEvent) => !wrapRef.current?.contains(e.target as Node) && setOpen(false)
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && (e.stopPropagation(), setOpen(false))
    document.addEventListener('pointerdown', onDown)
    document.addEventListener('keydown', onKey, true)
    return () => {
      document.removeEventListener('pointerdown', onDown)
      document.removeEventListener('keydown', onKey, true)
    }
  }, [open])

  const openItem = async (n: NotificationItem) => {
    setOpen(false)
    if (!n.read_at) {
      await api.markNotificationsRead([n.id]).catch(() => undefined)
      void load()
    }
    goTo(n.kind, n.link)
  }

  const markAll = async () => {
    await api.markNotificationsRead().catch(() => undefined)
    void load()
  }

  const clearAll = async () => {
    if (!(await confirm('Remove every notification from this list?', 'Clear all'))) return
    await api.clearNotifications().catch(() => undefined)
    void load()
  }

  return (
    <div className="notif" ref={wrapRef}>
      <button
        type="button"
        className="icon-button bell"
        aria-label={unread ? `Notifications, ${unread} unread` : 'Notifications'}
        aria-expanded={open}
        onClick={() => {
          setOpen((v) => !v)
          if (!open) void load()
        }}
        title="Notifications"
      >
        <Icon name="bell" />
        {unread > 0 && <span className="badge">{unread > 9 ? '9+' : unread}</span>}
      </button>

      {open && (
        <div className="notif-pop glass" role="dialog" aria-label="Notifications" data-escape-local>
          <header>
            <h3>Notifications</h3>
            <div className="row-actions">
              {unread > 0 && (
                <button type="button" className="link-button" onClick={() => void markAll()}>
                  Mark all read
                </button>
              )}
              {items.length > 0 && (
                <button type="button" className="link-button" onClick={() => void clearAll()}>
                  Clear
                </button>
              )}
              <button
                type="button"
                className="icon-button"
                aria-label="Notification settings"
                title="Notification settings"
                onClick={() => {
                  setOpen(false)
                  dispatch({ type: 'SET_SETTINGS_SECTION', section: 'notifications' })
                  openPanel('settings')
                }}
              >
                <Icon name="gear" size={16} />
              </button>
            </div>
          </header>
          {items.length === 0 ? (
            <div className="notif-empty">
              <span className="empty-badge" aria-hidden="true">
                <Icon name="bell" size={20} />
              </span>
              <p>{wry('Nothing new.', 'All quiet. Suspiciously quiet.')}</p>
              <small className="muted">Alerts for low tokens, due items and finished research appear here.</small>
            </div>
          ) : (
            <ul>
              {items.map((n) => (
                <li key={n.id}>
                  <button type="button" className="notif-item" data-unread={String(!n.read_at)} data-level={n.level} onClick={() => void openItem(n)}>
                    <span className="notif-icon" aria-hidden="true">
                      <Icon name={KIND_ICON[n.kind] ?? 'bell'} size={16} />
                    </span>
                    <span className="notif-text">
                      <strong>{n.title}</strong>
                      {n.body && <span>{n.body}</span>}
                    </span>
                    <small>{relativeDay(n.created_at)}</small>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  )
}

import { useCallback, useEffect, useRef, useState } from 'react'
import { api } from '../api'
import { useApp } from '../state/AppContext'
import type { AttentionItem, AttentionSummary } from '../types'
import { Icon, useWry } from './ui'

const AWAY_MS = 30 * 60 * 1000 // coming back after this long counts as "opening the app" again

/** "2026-12-04" or "2026-12-04T09:00" as a local date (no time zone shifting). */
function parse(start: string): Date {
  const [d, t] = start.split('T')
  const [y, m, day] = d.split('-').map(Number)
  const [hh, mm] = (t ?? '0:0').split(':').map(Number)
  return new Date(y, m - 1, day, hh || 0, mm || 0)
}

function since(item: AttentionItem): string {
  const d = parse(item.start)
  const today = new Date()
  const days = Math.round((new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime() - new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()) / 86_400_000)
  const when = days === 1 ? 'Yesterday' : d.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' })
  return item.all_day ? when : `${when}, ${d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}`
}

const at = (item: AttentionItem) => (item.all_day ? 'All day' : parse(item.start).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' }))

/**
 * Shown once when the app is opened (and again after you have been away a while):
 * what is unfinished, so nothing relies on a server that may have been asleep.
 */
export function AttentionPopup() {
  const { state, openPanel } = useApp()
  const wry = useWry()
  const [data, setData] = useState<AttentionSummary | null>(null)
  const ref = useRef<HTMLElement>(null)
  const hiddenAt = useRef<number | null>(null)
  const unlocking = state.shutter !== 'idle'

  const load = useCallback(async () => {
    try {
      const r = await api.attention()
      setData(r.enabled && r.total > 0 ? r : null)
    } catch {
      setData(null) // not signed in or offline: stay quiet
    }
  }, [])

  // On open: wait until the unlock animation is over, then look once.
  useEffect(() => {
    if (unlocking) return
    const t = window.setTimeout(() => void load(), 600)
    return () => window.clearTimeout(t)
  }, [unlocking, load])

  // Back after a long time away: look again.
  useEffect(() => {
    const onVis = () => {
      if (document.visibilityState === 'hidden') hiddenAt.current = Date.now()
      else if (hiddenAt.current && Date.now() - hiddenAt.current > AWAY_MS) {
        hiddenAt.current = null
        void load()
      }
    }
    document.addEventListener('visibilitychange', onVis)
    return () => document.removeEventListener('visibilitychange', onVis)
  }, [load])

  if (!data) return null

  const go = (panel: 'calendar' | 'memory') => {
    setData(null)
    openPanel(panel)
  }
  const more = (total: number, shown: number) => (total > shown ? <li className="attention-more">and {total - shown} more</li> : null)

  return (
    <aside
      ref={ref}
      className="attention glass"
      role="region"
      aria-label="Needs your attention"
      onKeyDown={(e) => e.key === 'Escape' && setData(null)}
    >
      <header>
        <span className="attention-badge" aria-hidden="true">
          <Icon name="bell" size={16} />
        </span>
        <div>
          <h3>{wry('Needs your attention', 'A few loose ends')}</h3>
          <small className="muted">{wry('Unfinished items as of now.', 'DUNK kept a list. You are welcome.')}</small>
        </div>
        <button type="button" className="icon-button" onClick={() => setData(null)} aria-label="Dismiss" title="Dismiss">
          <Icon name="close" size={14} />
        </button>
      </header>

      {data.overdue_total > 0 && (
        <section>
          <h4 className="attention-late">Overdue ({data.overdue_total})</h4>
          <ul>
            {data.overdue.map((e) => (
              <li key={e.id}>
                <button type="button" onClick={() => go('calendar')}>
                  <span>{e.title}</span>
                  <small>{since(e)}</small>
                </button>
              </li>
            ))}
            {more(data.overdue_total, data.overdue.length)}
          </ul>
        </section>
      )}

      {data.today_total > 0 && (
        <section>
          <h4>Still to come today ({data.today_total})</h4>
          <ul>
            {data.today.map((e) => (
              <li key={e.id}>
                <button type="button" onClick={() => go('calendar')}>
                  <span>{e.title}</span>
                  <small>{at(e)}</small>
                </button>
              </li>
            ))}
            {more(data.today_total, data.today.length)}
          </ul>
        </section>
      )}

      {(data.unread > 0 || data.pending_memories > 0) && (
        <p className="attention-foot">
          {data.unread > 0 && (
            <span>
              {data.unread} unread alert{data.unread === 1 ? '' : 's'} in the bell
            </span>
          )}
          {data.pending_memories > 0 && (
            <button type="button" className="link-button" onClick={() => go('memory')}>
              {data.pending_memories} memory suggestion{data.pending_memories === 1 ? '' : 's'} to review
            </button>
          )}
        </p>
      )}

      <div className="row-actions">
        {(data.overdue_total > 0 || data.today_total > 0) && (
          <button type="button" className="btn-primary" onClick={() => go('calendar')}>
            Open calendar
          </button>
        )}
        <button type="button" onClick={() => setData(null)}>
          Dismiss
        </button>
      </div>
    </aside>
  )
}

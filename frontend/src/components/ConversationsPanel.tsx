import { useEffect, useMemo, useRef, useState } from 'react'
import { api } from '../api'
import { useApp } from '../state/AppContext'
import type { ChatMode, Session } from '../types'
import { PanelShell } from './PanelShell'
import { CHAT_MODES, EmptyState, Icon, dayGroup, modeInfo, relativeDay, useWry } from './ui'

const GROUP_ORDER = ['Today', 'Yesterday', 'This week', 'This month', 'Older']

/** Every past conversation. Opening one continues it in the home card. */
export function ConversationsPanel({ onClose }: { onClose: () => void }) {
  const { state, dispatch, toast, startChat, confirm } = useApp()
  const wry = useWry()
  const [q, setQ] = useState('')
  const [mode, setMode] = useState<ChatMode | ''>('')
  const [renamingId, setRenamingId] = useState<string | null>(null)
  const [renameText, setRenameText] = useState('')
  const searchRef = useRef<HTMLInputElement>(null)
  const requestRef = useRef(0)

  const load = async (query = q) => {
    const id = ++requestRef.current
    try {
      const list = await api.listSessions(query)
      if (id === requestRef.current) dispatch({ type: 'SET_SESSIONS', sessions: list })
    } catch (e) {
      toast((e as Error).message, 'error')
    }
  }

  useEffect(() => {
    const t = window.setTimeout(() => void load(q), 180)
    return () => window.clearTimeout(t)
  }, [q])

  const groups = useMemo(() => {
    const map = new Map<string, Session[]>()
    for (const s of state.sessions) {
      if (mode && (s.mode || 'chat') !== mode) continue
      const g = dayGroup(s.updated_at)
      map.set(g, [...(map.get(g) ?? []), s])
    }
    return GROUP_ORDER.filter((g) => map.has(g)).map((g) => [g, map.get(g)!] as const)
  }, [state.sessions, mode])

  const openSession = (s: Session) =>
    startChat({
      sessionId: s.id,
      mode: s.mode || 'chat',
      researchId: s.mode === 'research' ? s.research_id ?? null : undefined,
    })

  const rename = async (id: string) => {
    if (!renameText.trim()) return
    try {
      await api.renameSession(id, renameText.trim())
      setRenamingId(null)
      await load()
    } catch (e) {
      toast((e as Error).message, 'error')
    }
  }

  const remove = async (s: Session) => {
    if (!await confirm(`Delete "${s.title}"? Its messages are removed for good.`)) return
    try {
      await api.deleteSession(s.id)
      if (state.activeSessionId === s.id) dispatch({ type: 'SET_ACTIVE_SESSION', id: null })
      await load()
      toast('Conversation deleted')
    } catch (e) {
      toast((e as Error).message, 'error')
    }
  }

  const total = state.sessions.length

  return (
    <PanelShell
      title="Conversations"
      subtitle={total ? `${total} conversation${total === 1 ? '' : 's'}. Open one to continue it on the home screen.` : undefined}
      onClose={onClose}
      initialFocusRef={searchRef}
      className="panel-conversations"
      headerExtra={
        <button type="button" className="btn-primary" onClick={() => startChat({ sessionId: null })}>
          <Icon name="plus" size={16} />
          New conversation
        </button>
      }
    >
      <div className="list-toolbar">
        <input
          ref={searchRef}
          type="search"
          placeholder="Search by title"
          aria-label="Search conversations"
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
        <div className="mode-switch" role="radiogroup" aria-label="Filter by type">
          <button type="button" role="radio" aria-checked={mode === ''} className="mode-chip" onClick={() => setMode('')}>
            All
          </button>
          {CHAT_MODES.map((m) => (
            <button
              key={m.id}
              type="button"
              role="radio"
              aria-checked={mode === m.id}
              className="mode-chip"
              data-mode={m.id}
              onClick={() => setMode(mode === m.id ? '' : m.id)}
            >
              <Icon name={m.icon} size={14} />
              {m.label}
            </button>
          ))}
        </div>
      </div>

      {groups.length === 0 ? (
        <EmptyState
          icon="archive"
          title={q || mode ? 'Nothing matches' : 'No conversations yet'}
          action={
            <button type="button" className="btn-primary" onClick={() => startChat({ sessionId: null })}>
              Start one
            </button>
          }
        >
          {q || mode ? 'Try another word or type.' : wry('Everything you talk about with DUNK is kept here.', 'Every great archive starts with one awkward hello.')}
        </EmptyState>
      ) : (
        groups.map(([group, items]) => (
          <section key={group} className="convo-group">
            <h3>{group}</h3>
            <ul className="convo-list">
              {items.map((s) => {
                const m = modeInfo(s.mode)
                return (
                  <li key={s.id} className="convo reveal" data-active={String(state.activeSessionId === s.id)}>
                    {renamingId === s.id ? (
                      <form
                        className="convo-edit"
                        data-escape-local
                        onSubmit={(e) => {
                          e.preventDefault()
                          void rename(s.id)
                        }}
                        onKeyDown={(e) => {
                          if (e.key === 'Escape') {
                            e.preventDefault()
                            setRenamingId(null)
                          }
                        }}
                      >
                        <input autoFocus value={renameText} onChange={(e) => setRenameText(e.target.value)} aria-label="Conversation name" />
                        <button type="submit" className="btn-primary">
                          Save
                        </button>
                        <button type="button" onClick={() => setRenamingId(null)}>
                          Cancel
                        </button>
                      </form>
                    ) : (
                      <>
                        <button type="button" className="convo-open" onClick={() => openSession(s)}>
                          <span className="session-mode" data-mode={s.mode || 'chat'} title={m.label}>
                            <Icon name={m.icon} size={16} />
                          </span>
                          <span className="convo-text">
                            <strong>{s.title}</strong>
                            {s.summary && <span className="convo-summary">{s.summary}</span>}
                          </span>
                          <small>{relativeDay(s.updated_at)}</small>
                        </button>
                        <div className="convo-actions">
                          <button
                            type="button"
                            className="icon-button"
                            onClick={() => {
                              setRenamingId(s.id)
                              setRenameText(s.title)
                            }}
                            aria-label={`Rename ${s.title}`}
                            title="Rename"
                          >
                            <Icon name="edit" size={15} />
                          </button>
                          <button type="button" className="icon-button" onClick={() => void remove(s)} aria-label={`Delete ${s.title}`} title="Delete">
                            <Icon name="trash" size={15} />
                          </button>
                        </div>
                      </>
                    )}
                  </li>
                )
              })}
            </ul>
          </section>
        ))
      )}
    </PanelShell>
  )
}

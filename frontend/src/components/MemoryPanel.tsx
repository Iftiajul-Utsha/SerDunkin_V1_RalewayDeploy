import { useEffect, useRef, useState, type FormEvent } from 'react'
import { api } from '../api'
import { useApp } from '../state/AppContext'
import type { MemoryItem, MemoryOverview, NoteItem, SessionFile, SessionFileSummary } from '../types'
import { PanelShell } from './PanelShell'
import { EmptyState, Icon, Markdown, modeInfo, relativeDay, useWry } from './ui'

type Tab = 'overview' | 'sessions' | 'notes' | 'facts'
const TABS: Array<{ id: Tab; label: string }> = [
  { id: 'overview', label: 'Overview' },
  { id: 'sessions', label: 'Session files' },
  { id: 'notes', label: 'Notes' },
  { id: 'facts', label: 'All facts' },
]
const CATEGORIES = ['profile', 'preferences', 'projects', 'other'] as const
const CATEGORY_LABEL: Record<string, string> = {
  profile: 'About you',
  preferences: 'Preferences',
  projects: 'Projects',
  other: 'Other',
}

function download(name: string, data: unknown) {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = name
  a.click()
  window.setTimeout(() => URL.revokeObjectURL(url), 1000)
}

export function MemoryPanel({ onClose }: { onClose: () => void }) {
  const { state, dispatch, startChat } = useApp()
  const tab = (TABS.some((t) => t.id === state.memoryTab) ? state.memoryTab : 'overview') as Tab
  const setTab = (t: Tab) => dispatch({ type: 'SET_MEMORY_TAB', tab: t })

  return (
    <PanelShell
      title="Memory"
      subtitle="What DUNK remembers about you, and a file for every conversation."
      onClose={onClose}
      className="panel-memory"
      headerExtra={
        <div className="tabs" role="tablist" aria-label="Memory sections">
          {TABS.map((t) => (
            <button key={t.id} type="button" role="tab" aria-selected={tab === t.id} onClick={() => setTab(t.id)}>
              {t.label}
            </button>
          ))}
        </div>
      }
    >
      {tab === 'overview' && <Overview onOpen={setTab} />}
      {tab === 'sessions' && <SessionFiles onContinue={(id) => startChat({ sessionId: id })} />}
      {tab === 'notes' && <Notes />}
      {tab === 'facts' && <Facts />}
    </PanelShell>
  )
}

/* ── Overview ───────────────────────────────────────────────────────────── */

function Overview({ onOpen }: { onOpen: (t: Tab) => void }) {
  const { toast } = useApp()
  const [ov, setOv] = useState<MemoryOverview | null>(null)
  const [pending, setPending] = useState<MemoryItem[]>([])
  const [writing, setWriting] = useState(false)

  const load = async () => {
    try {
      const [o, p] = await Promise.all([api.memoryOverview(), api.listMemories({ status: 'pending' })])
      setOv(o)
      setPending(p)
    } catch (e) {
      toast((e as Error).message, 'error')
    }
  }
  useEffect(() => {
    void load()
  }, [])

  const writeProfile = async () => {
    setWriting(true)
    try {
      await api.writeProfileSummary()
      await load()
    } catch (e) {
      toast((e as Error).message, 'error')
    } finally {
      setWriting(false)
    }
  }

  const act = async (fn: () => Promise<unknown>) => {
    try {
      await fn()
      await load()
    } catch (e) {
      toast((e as Error).message, 'error')
    }
  }

  if (!ov) return <p className="muted">Loading…</p>

  return (
    <div className="memory-overview">
      <section className="profile-card">
        <div className="profile-head">
          <h3>About you</h3>
          <button type="button" onClick={() => void writeProfile()} disabled={writing || ov.total === 0}>
            <Icon name="refresh" size={16} />
            {writing ? 'Writing…' : ov.profile ? 'Refresh summary' : 'Write summary'}
          </button>
        </div>
        {ov.profile ? (
          <>
            <p className="profile-text">{ov.profile}</p>
            <small className="muted">Written {relativeDay(ov.profile_at)} from {ov.total} saved facts.</small>
          </>
        ) : (
          <p className="muted">
            {ov.total
              ? 'Write a short summary of everything saved about you.'
              : 'Nothing saved yet. Tell DUNK about yourself, or use /remember in chat.'}
          </p>
        )}
      </section>

      <dl className="memory-stats">
        <button type="button" onClick={() => onOpen('facts')}>
          <dt>Facts</dt>
          <dd>{ov.total}</dd>
        </button>
        <button type="button" onClick={() => onOpen('sessions')}>
          <dt>Session files</dt>
          <dd>
            {ov.session_files}
            <small> of {ov.sessions}</small>
          </dd>
        </button>
        <button type="button" onClick={() => onOpen('notes')}>
          <dt>Notes</dt>
          <dd>{ov.notes}</dd>
        </button>
      </dl>

      {pending.length > 0 && (
        <section className="memory-section">
          <h4>Suggested from your chats</h4>
          <p className="muted">Keep the ones that are true and useful.</p>
          <ul className="fact-list">
            {pending.map((m) => (
              <li key={m.id} className="fact">
                <span className="fact-text">{m.text}</span>
                <div className="fact-actions">
                  <button type="button" className="btn-primary" onClick={() => void act(() => api.approveMemory(m.id))}>
                    Keep
                  </button>
                  <button type="button" onClick={() => void act(() => api.rejectMemory(m.id))}>
                    Dismiss
                  </button>
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="memory-section">
        <h4>By topic</h4>
        <div className="category-bars">
          {CATEGORIES.map((c) => {
            const n = ov.counts[c] ?? 0
            return (
              <div key={c} className="category-bar">
                <span>{CATEGORY_LABEL[c]}</span>
                <span className="bar" aria-hidden="true">
                  <i style={{ width: `${ov.total ? (n / ov.total) * 100 : 0}%` }} />
                </span>
                <span className="bar-count">{n}</span>
              </div>
            )
          })}
        </div>
      </section>

      {ov.pinned.length > 0 && (
        <section className="memory-section">
          <h4>Pinned (always used)</h4>
          <ul className="fact-list">
            {ov.pinned.map((m) => (
              <li key={m.id} className="fact">
                <span className="fact-text">{m.text}</span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {ov.recent.length > 0 && (
        <section className="memory-section">
          <h4>Recently learned</h4>
          <ul className="fact-list">
            {ov.recent.map((m) => (
              <li key={m.id} className="fact">
                <span className="fact-text">{m.text}</span>
                <small className="muted">{relativeDay(m.created_at)}</small>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  )
}

/* ── Session files ──────────────────────────────────────────────────────── */

function SessionFiles({ onContinue }: { onContinue: (id: string) => void }) {
  const { toast } = useApp()
  const [files, setFiles] = useState<SessionFileSummary[]>([])
  const [q, setQ] = useState('')
  const [open, setOpen] = useState<SessionFile | null>(null)
  const [writingId, setWritingId] = useState<string | null>(null)

  const load = async (query = q) => {
    try {
      setFiles(await api.listSessionFiles(query))
    } catch (e) {
      toast((e as Error).message, 'error')
    }
  }
  useEffect(() => {
    const t = window.setTimeout(() => void load(q), 180)
    return () => window.clearTimeout(t)
  }, [q])

  const openFile = async (id: string) => {
    try {
      setOpen(await api.getSessionFile(id))
    } catch (e) {
      toast((e as Error).message, 'error')
    }
  }

  const write = async (id: string) => {
    setWritingId(id)
    try {
      await api.writeSessionFile(id)
      await load()
      if (open?.id === id) await openFile(id)
      toast('Memory file written')
    } catch (e) {
      toast((e as Error).message, 'error')
    } finally {
      setWritingId(null)
    }
  }

  if (open) {
    return (
      <article className="session-file">
        <button type="button" className="link-button back-link" onClick={() => setOpen(null)}>
          <Icon name="chevronLeft" size={16} /> All session files
        </button>
        <header className="session-file-head">
          <div>
            <h3>{open.title}</h3>
            <p className="muted">
              {modeInfo(open.mode).label} · {open.message_count} messages · last active {relativeDay(open.updated_at)}
            </p>
          </div>
          <div className="row-actions">
            <button type="button" className="btn-primary" onClick={() => onContinue(open.id)}>
              <Icon name="chat" size={16} />
              Open conversation
            </button>
            <button type="button" onClick={() => void write(open.id)} disabled={writingId === open.id}>
              <Icon name="refresh" size={16} />
              {writingId === open.id ? 'Writing…' : open.memory_doc ? 'Rewrite file' : 'Write file'}
            </button>
          </div>
        </header>
        {open.memory_doc ? (
          <>
            <small className="muted">Written {open.memory_doc_at ? relativeDay(open.memory_doc_at) : ''}</small>
            <Markdown text={open.memory_doc} className="report-body" />
          </>
        ) : open.summary ? (
          <Markdown text={open.summary} className="report-body" />
        ) : (
          <EmptyState title="No memory file yet">Write one to keep the key points of this conversation.</EmptyState>
        )}
        {open.facts.length > 0 && (
          <section className="memory-section">
            <h4>Facts learned here</h4>
            <ul className="fact-list">
              {open.facts.map((f) => (
                <li key={f.id} className="fact">
                  <span className="fact-text">{f.text}</span>
                  {f.status === 'pending' && <small className="muted">suggested</small>}
                </li>
              ))}
            </ul>
          </section>
        )}
        {open.notes.length > 0 && (
          <section className="memory-section">
            <h4>Notes from this conversation</h4>
            <ul className="fact-list">
              {open.notes.map((n) => (
                <li key={n.id} className="fact">
                  <span className="fact-text">{n.title || n.content}</span>
                </li>
              ))}
            </ul>
          </section>
        )}
        {open.events.length > 0 && (
          <section className="memory-section">
            <h4>Calendar items from this conversation</h4>
            <ul className="fact-list">
              {open.events.map((ev) => (
                <li key={ev.id} className="fact">
                  <span className="fact-text">{ev.title}</span>
                  <small className="muted">{new Date(ev.start).toLocaleDateString()}</small>
                </li>
              ))}
            </ul>
          </section>
        )}
      </article>
    )
  }

  return (
    <div className="session-files">
      <input
        type="search"
        className="sidebar-search"
        placeholder="Search session files"
        aria-label="Search session files"
        value={q}
        onChange={(e) => setQ(e.target.value)}
      />
      {files.length === 0 ? (
        <EmptyState title={q ? 'No files match' : 'No conversations yet'}>
          Each conversation gets a memory file you can reopen later.
        </EmptyState>
      ) : (
        <ul className="file-grid">
          {files.map((f) => (
            <li key={f.id} className="file-card" data-has-doc={String(!!f.memory_doc_at)}>
              <button type="button" className="file-card-open" onClick={() => void openFile(f.id)}>
                <span className="file-card-top">
                  <span className="session-mode" data-mode={f.mode}>
                    <Icon name={modeInfo(f.mode).icon} size={14} />
                  </span>
                  <strong>{f.title}</strong>
                </span>
                <span className="file-card-excerpt">
                  {f.excerpt || (f.memory_doc_at ? '' : 'No memory file yet.')}
                </span>
                <span className="file-card-meta">
                  {f.message_count} messages
                  {f.fact_count ? `, ${f.fact_count} facts` : ''} · {relativeDay(f.updated_at)}
                </span>
              </button>
              {!f.memory_doc_at && f.message_count > 0 && (
                <button
                  type="button"
                  className="link-button"
                  onClick={() => void write(f.id)}
                  disabled={writingId === f.id}
                >
                  {writingId === f.id ? 'Writing…' : 'Write memory file'}
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

/* ── Notes (brain dumps) ────────────────────────────────────────────────── */

function Notes() {
  const { toast, startChat, confirm } = useApp()
  const [notes, setNotes] = useState<NoteItem[]>([])
  const [q, setQ] = useState('')
  const [draft, setDraft] = useState('')
  const [openId, setOpenId] = useState<string | null>(null)

  const load = async (query = q) => {
    try {
      setNotes(await api.listNotes(query))
    } catch (e) {
      toast((e as Error).message, 'error')
    }
  }
  useEffect(() => {
    const t = window.setTimeout(() => void load(q), 180)
    return () => window.clearTimeout(t)
  }, [q])

  const add = async (e: FormEvent) => {
    e.preventDefault()
    if (!draft.trim()) return
    try {
      await api.createNote(draft.trim())
      setDraft('')
      await load()
    } catch (err) {
      toast((err as Error).message, 'error')
    }
  }

  const remove = async (n: NoteItem) => {
    if (!await confirm(`Delete the note "${n.title || n.content.slice(0, 40)}"?`)) return
    try {
      await api.deleteNote(n.id)
      await load()
    } catch (err) {
      toast((err as Error).message, 'error')
    }
  }

  return (
    <div className="notes">
      <form className="note-compose" onSubmit={add}>
        <textarea
          rows={2}
          placeholder="Jot something down"
          aria-label="New note"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
        />
        <div className="row-actions">
          <button type="submit" className="btn-primary" disabled={!draft.trim()}>
            Save note
          </button>
          <button type="button" onClick={() => startChat({ mode: 'dump', sessionId: null })}>
            Brain dump in chat
          </button>
        </div>
      </form>
      <input
        type="search"
        className="sidebar-search"
        placeholder="Search notes and tags"
        aria-label="Search notes"
        value={q}
        onChange={(e) => setQ(e.target.value)}
      />
      {notes.length === 0 ? (
        <EmptyState title={q ? 'No notes match' : 'No notes yet'}>
          Brain dumps from chat land here with a title and tags.
        </EmptyState>
      ) : (
        <ul className="note-list">
          {notes.map((n) => {
            const expanded = openId === n.id
            return (
              <li key={n.id} className="note" data-open={String(expanded)}>
                <button type="button" className="note-head" onClick={() => setOpenId(expanded ? null : n.id)} aria-expanded={expanded}>
                  <strong>{n.title || n.content.slice(0, 60)}</strong>
                  <small className="muted">{relativeDay(n.created_at)}</small>
                </button>
                {n.tags && (
                  <div className="tag-row">
                    {n.tags.split(',').map((t) => (
                      <button key={t} type="button" className="tag" onClick={() => setQ(t.trim())}>
                        #{t.trim()}
                      </button>
                    ))}
                  </div>
                )}
                {expanded ? (
                  <div className="note-body">
                    {n.tidy ? <Markdown text={n.tidy} /> : null}
                    <details>
                      <summary>Original words</summary>
                      <p className="note-raw">{n.content}</p>
                    </details>
                    <div className="row-actions">
                      <button type="button" className="btn-danger" onClick={() => void remove(n)}>
                        Delete
                      </button>
                    </div>
                  </div>
                ) : (
                  <p className="note-preview">{n.content}</p>
                )}
              </li>
            )
          })}
        </ul>
      )}
    </div>
  )
}

/* ── All facts (the original memory manager) ────────────────────────────── */

function Facts() {
  const { toast, confirm } = useApp()
  const wry = useWry()
  const [memories, setMemories] = useState<MemoryItem[]>([])
  const [q, setQ] = useState('')
  const [category, setCategory] = useState('')
  const [newText, setNewText] = useState('')
  const [newCat, setNewCat] = useState<(typeof CATEGORIES)[number]>('other')
  const [editingId, setEditingId] = useState<string | null>(null)
  const [editText, setEditText] = useState('')
  const loadRequestRef = useRef(0)

  const load = async (query = q, cat = category) => {
    const requestId = ++loadRequestRef.current
    try {
      const list = await api.listMemories({ q: query, category: cat, status: 'active' })
      if (requestId === loadRequestRef.current) setMemories(list)
    } catch (e) {
      if (requestId === loadRequestRef.current) toast((e as Error).message, 'error')
    }
  }

  useEffect(() => {
    const timer = window.setTimeout(() => void load(q, category), 200)
    return () => {
      window.clearTimeout(timer)
      loadRequestRef.current += 1
    }
  }, [q, category])

  const run = async (fn: () => Promise<unknown>, done?: string) => {
    try {
      await fn()
      await load()
      if (done) toast(done)
    } catch (e) {
      toast((e as Error).message, 'error')
    }
  }

  const add = (e: FormEvent) => {
    e.preventDefault()
    if (!newText.trim()) return
    void run(async () => {
      await api.createMemory({ text: newText.trim(), category: newCat })
      setNewText('')
    }, 'Fact saved')
  }

  const importFile = async (file: File | undefined) => {
    if (!file) return
    try {
      const parsed = JSON.parse(await file.text())
      const res = await api.importMemories(Array.isArray(parsed) ? parsed : parsed.memories || [])
      toast(`Imported ${res.imported} facts`)
      await load()
    } catch (e) {
      toast((e as Error).message, 'error')
    }
  }

  return (
    <div className="facts">
      <form className="fact-add" onSubmit={add}>
        <input
          type="text"
          placeholder="Add a fact, e.g. I prefer short answers"
          aria-label="New fact"
          value={newText}
          onChange={(e) => setNewText(e.target.value)}
        />
        <select aria-label="Topic" value={newCat} onChange={(e) => setNewCat(e.target.value as typeof newCat)}>
          {CATEGORIES.map((c) => (
            <option key={c} value={c}>
              {CATEGORY_LABEL[c]}
            </option>
          ))}
        </select>
        <button type="submit" className="btn-primary" disabled={!newText.trim()}>
          Save fact
        </button>
      </form>

      <div className="fact-toolbar">
        <input
          type="search"
          placeholder="Search facts"
          aria-label="Search facts"
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
        <select aria-label="Filter by topic" value={category} onChange={(e) => setCategory(e.target.value)}>
          <option value="">All topics</option>
          {CATEGORIES.map((c) => (
            <option key={c} value={c}>
              {CATEGORY_LABEL[c]}
            </option>
          ))}
        </select>
        <details className="more-menu" data-escape-local>
          <summary className="icon-button" aria-label="Import, export or clear" title="More">
            <Icon name="more" />
          </summary>
          <div className="popover">
            <button
              type="button"
              onClick={() =>
                void api
                  .exportMemories()
                  .then((d) => download('sir-dunkin-memories.json', d))
                  .catch((e) => toast((e as Error).message, 'error'))
              }
            >
              Export facts (JSON)
            </button>
            <label className="file-button">
              Import facts (JSON)
              <input
                type="file"
                accept=".json,application/json"
                onChange={(e) => {
                  const file = e.target.files?.[0]
                  e.currentTarget.value = ''
                  void importFile(file)
                }}
              />
            </label>
            <button
              type="button"
              className="btn-danger"
              onClick={async () => {
                if (await confirm('Delete every saved fact? This cannot be undone.', 'Delete all facts'))
                  void run(() => api.clearMemories(), 'All facts deleted')
              }}
            >
              Delete all facts
            </button>
          </div>
        </details>
      </div>

      {memories.length === 0 ? (
        <EmptyState icon="book" title={q || category ? 'No facts match' : 'No facts yet'}>
          {q || category ? '' : wry('Add one above, or use /remember in chat.', 'A clean slate. How rare. Add a fact above, or use /remember in chat.')}
        </EmptyState>
      ) : (
        <ul className="fact-list">
          {memories.map((m) => (
            <li key={m.id} className="fact" data-pinned={String(m.pinned === 1)}>
              {editingId === m.id ? (
                <form
                  className="fact-edit"
                  data-escape-local
                  onSubmit={(e) => {
                    e.preventDefault()
                    if (!editText.trim()) return
                    void run(async () => {
                      await api.updateMemory(m.id, { text: editText })
                      setEditingId(null)
                    })
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Escape') {
                      e.preventDefault()
                      setEditingId(null)
                    }
                  }}
                >
                  <input autoFocus value={editText} onChange={(e) => setEditText(e.target.value)} aria-label="Edit fact" />
                  <button type="submit" className="btn-primary">
                    Save
                  </button>
                  <button type="button" onClick={() => setEditingId(null)}>
                    Cancel
                  </button>
                </form>
              ) : (
                <>
                  <span className="fact-cat">{CATEGORY_LABEL[m.category] ?? m.category}</span>
                  <span className="fact-text">{m.text}</span>
                  <div className="fact-actions">
                    <button
                      type="button"
                      className="icon-button"
                      data-on={String(m.pinned === 1)}
                      onClick={() => void run(() => api.updateMemory(m.id, { pinned: m.pinned !== 1 }))}
                      aria-label={m.pinned === 1 ? 'Unpin' : 'Pin: always use this fact'}
                      title={m.pinned === 1 ? 'Unpin' : 'Pin (always use)'}
                    >
                      <Icon name="pin" size={15} />
                    </button>
                    <button
                      type="button"
                      className="icon-button"
                      onClick={() => {
                        setEditingId(m.id)
                        setEditText(m.text)
                      }}
                      aria-label="Edit fact"
                      title="Edit"
                    >
                      <Icon name="edit" size={15} />
                    </button>
                    <button
                      type="button"
                      className="icon-button"
                      onClick={async () => {
                        if (await confirm('Delete this fact?')) void run(() => api.deleteMemory(m.id))
                      }}
                      aria-label="Delete fact"
                      title="Delete"
                    >
                      <Icon name="trash" size={15} />
                    </button>
                  </div>
                </>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

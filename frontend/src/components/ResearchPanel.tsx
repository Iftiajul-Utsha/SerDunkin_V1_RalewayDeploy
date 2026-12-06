import { useEffect, useRef, useState, type FormEvent } from 'react'
import { api } from '../api'
import { useApp } from '../state/AppContext'
import type { ResearchDetail, ResearchItem } from '../types'
import { PanelShell } from './PanelShell'
import { EmptyState, Icon, Markdown, relativeDay } from './ui'

const STATUS_LABEL: Record<ResearchItem['status'], string> = {
  collecting: 'Collecting',
  ready: 'Report ready',
  archived: 'Archived',
}

export function ResearchPanel({ onClose }: { onClose: () => void }) {
  const { toast, startChat, dispatch, confirm } = useApp()
  const [items, setItems] = useState<ResearchItem[]>([])
  const [q, setQ] = useState('')
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [detail, setDetail] = useState<ResearchDetail | null>(null)
  const [newTitle, setNewTitle] = useState('')
  const [sourceText, setSourceText] = useState('')
  const [sourceUrl, setSourceUrl] = useState('')
  const [writing, setWriting] = useState(false)
  const [deepBusy, setDeepBusy] = useState(false)
  const [editingMeta, setEditingMeta] = useState(false)
  const [metaTitle, setMetaTitle] = useState('')
  const [metaQuestion, setMetaQuestion] = useState('')
  const newTitleRef = useRef<HTMLInputElement>(null)

  const loadList = async (query = q) => {
    try {
      const list = await api.listResearch(query)
      setItems(list)
      if (!selectedId && list.length) setSelectedId(list[0].id)
    } catch (e) {
      toast((e as Error).message, 'error')
    }
  }

  const loadDetail = async (id: string) => {
    try {
      setDetail(await api.getResearch(id))
    } catch (e) {
      toast((e as Error).message, 'error')
    }
  }

  useEffect(() => {
    const t = window.setTimeout(() => void loadList(q), 180)
    return () => window.clearTimeout(t)
  }, [q])

  useEffect(() => {
    if (selectedId) void loadDetail(selectedId)
    else setDetail(null)
    setEditingMeta(false)
  }, [selectedId])

  const create = async (e: FormEvent) => {
    e.preventDefault()
    if (!newTitle.trim()) return
    try {
      const item = await api.createResearch(newTitle.trim())
      setNewTitle('')
      await loadList()
      setSelectedId(item.id)
      toast('Research topic added')
    } catch (err) {
      toast((err as Error).message, 'error')
    }
  }

  const addSource = async (e: FormEvent) => {
    e.preventDefault()
    if (!detail || (!sourceText.trim() && !sourceUrl.trim())) return
    try {
      await api.addResearchSource(detail.id, { content: sourceText.trim(), url: sourceUrl.trim() })
      setSourceText('')
      setSourceUrl('')
      await Promise.all([loadDetail(detail.id), loadList()])
      toast('Source added. Update the report to include it.')
    } catch (err) {
      toast((err as Error).message, 'error')
    }
  }

  const writeReport = async () => {
    if (!detail) return
    setWriting(true)
    try {
      await api.writeResearchReport(detail.id)
      await Promise.all([loadDetail(detail.id), loadList()])
      toast('Report updated')
    } catch (err) {
      toast((err as Error).message, 'error')
    } finally {
      setWriting(false)
    }
  }

  const runDeep = async () => {
    if (!detail) return
    setDeepBusy(true)
    try {
      const r = await api.deepResearch(detail.id)
      await Promise.all([loadDetail(detail.id), loadList()])
      toast(`Deep research done: ${r.papers} papers. Planned by ${r.models.plan}, read by ${r.models.read}, written by ${r.models.write}.`)
    } catch (err) {
      toast((err as Error).message, 'error')
    } finally {
      setDeepBusy(false)
    }
  }

  const saveMeta = async (e: FormEvent) => {
    e.preventDefault()
    if (!detail) return
    try {
      await api.updateResearch(detail.id, { title: metaTitle, question: metaQuestion })
      setEditingMeta(false)
      await Promise.all([loadDetail(detail.id), loadList()])
    } catch (err) {
      toast((err as Error).message, 'error')
    }
  }

  const setStatus = async (status: ResearchItem['status']) => {
    if (!detail) return
    try {
      await api.updateResearch(detail.id, { status })
      await Promise.all([loadDetail(detail.id), loadList()])
    } catch (err) {
      toast((err as Error).message, 'error')
    }
  }

  const remove = async () => {
    if (!detail) return
    if (!await confirm(`Delete "${detail.title}" and its sources? Linked conversations are kept.`)) return
    try {
      await api.deleteResearch(detail.id)
      setSelectedId(null)
      await loadList()
      toast('Research topic deleted')
    } catch (err) {
      toast((err as Error).message, 'error')
    }
  }

  const removeSource = async (sourceId: string) => {
    if (!detail) return
    try {
      await api.deleteResearchSource(detail.id, sourceId)
      await loadDetail(detail.id)
    } catch (err) {
      toast((err as Error).message, 'error')
    }
  }

  const visible = items.filter((i) => i.status !== 'archived')
  const archived = items.filter((i) => i.status === 'archived')

  const renderItem = (item: ResearchItem) => (
    <li key={item.id}>
      <button
        type="button"
        className="research-item"
        aria-current={selectedId === item.id ? 'true' : undefined}
        onClick={() => setSelectedId(item.id)}
      >
        <span className="research-item-title">{item.title}</span>
        <span className="research-item-meta">
          <span className="status-pill" data-status={item.status}>
            {STATUS_LABEL[item.status]}
          </span>
          <span>
            {item.source_count ?? 0} source{item.source_count === 1 ? '' : 's'}, {item.chat_count ?? 0} chat
            {item.chat_count === 1 ? '' : 's'}
          </span>
        </span>
      </button>
    </li>
  )

  const sidebar = (
    <>
      <form className="sidebar-create" onSubmit={create}>
        <input
          ref={newTitleRef}
          type="text"
          placeholder="New topic, e.g. Best budget mic"
          aria-label="New research topic"
          value={newTitle}
          onChange={(e) => setNewTitle(e.target.value)}
        />
        <button type="submit" className="icon-button" disabled={!newTitle.trim()} aria-label="Add topic" title="Add topic">
          <Icon name="plus" />
        </button>
      </form>
      <input
        type="search"
        className="sidebar-search"
        placeholder="Search research"
        aria-label="Search research"
        value={q}
        onChange={(e) => setQ(e.target.value)}
      />
      {items.length === 0 && (
        <p className="sidebar-empty">
          {q ? 'Nothing matches.' : 'Topics appear here when you add one or research in chat.'}
        </p>
      )}
      <ul className="research-list">{visible.map(renderItem)}</ul>
      {archived.length > 0 && (
        <details className="research-archived">
          <summary>Archived ({archived.length})</summary>
          <ul className="research-list">{archived.map(renderItem)}</ul>
        </details>
      )}
    </>
  )

  return (
    <PanelShell
      title="Research desk"
      subtitle="Everything you've looked into, written up as short reports."
      onClose={onClose}
      sidebar={sidebar}
      sidebarLabel="Research topics"
      className="panel-research"
    >
      {!detail ? (
        <EmptyState
          title="Start a research topic"
          action={
            <div className="empty-actions">
              <button type="button" className="btn-primary" onClick={() => startChat({ mode: 'research', researchId: null, sessionId: null })}>
                <Icon name="research" size={16} />
                Research in chat
              </button>
              <button type="button" onClick={() => newTitleRef.current?.focus()}>
                Add a topic by name
              </button>
            </div>
          }
        >
          Paste what you found (a reel caption, an article, your notes) into a Research chat. DUNK analyses it and
          keeps a report here.
        </EmptyState>
      ) : (
        <div className="research-detail">
          <header className="research-head">
            {editingMeta ? (
              <form className="research-meta-form" onSubmit={saveMeta} data-escape-local>
                <input value={metaTitle} onChange={(e) => setMetaTitle(e.target.value)} aria-label="Topic title" />
                <textarea
                  rows={2}
                  value={metaQuestion}
                  placeholder="What do you want to find out?"
                  onChange={(e) => setMetaQuestion(e.target.value)}
                  aria-label="Research question"
                />
                <div className="row-actions">
                  <button type="submit" className="btn-primary">
                    Save
                  </button>
                  <button type="button" onClick={() => setEditingMeta(false)}>
                    Cancel
                  </button>
                </div>
              </form>
            ) : (
              <>
                <div>
                  <h3 className="research-title">{detail.title}</h3>
                  <p className="research-question">
                    {detail.question || <span className="muted">No question set yet.</span>}{' '}
                    <button
                      type="button"
                      className="link-button"
                      onClick={() => {
                        setMetaTitle(detail.title)
                        setMetaQuestion(detail.question)
                        setEditingMeta(true)
                      }}
                    >
                      Edit
                    </button>
                  </p>
                </div>
                <div className="row-actions">
                  <button
                    type="button"
                    className="btn-primary"
                    onClick={() => startChat({ mode: 'research', researchId: detail.id, sessionId: detail.chats[0]?.id ?? null })}
                  >
                    <Icon name="chat" size={16} />
                    Continue in chat
                  </button>
                  <button
                    type="button"
                    onClick={() => void runDeep()}
                    disabled={deepBusy || writing}
                    title="Plans sub-questions, reads many papers with several models, then cross-checks the findings. Takes about a minute."
                  >
                    <Icon name="sparkle" size={16} />
                    {deepBusy ? 'Researching… about a minute' : 'Deep research'}
                  </button>
                  <button type="button" onClick={() => void writeReport()} disabled={writing || deepBusy}>
                    <Icon name="refresh" size={16} />
                    {writing ? 'Writing report…' : detail.report ? 'Update report' : 'Write report'}
                  </button>
                  <details className="more-menu" data-escape-local>
                    <summary className="icon-button" aria-label="More actions" title="More">
                      <Icon name="more" />
                    </summary>
                    <div className="popover">
                      <button
                        type="button"
                        onClick={() => void setStatus(detail.status === 'archived' ? 'collecting' : 'archived')}
                      >
                        {detail.status === 'archived' ? 'Restore topic' : 'Archive topic'}
                      </button>
                      <button type="button" className="btn-danger" onClick={() => void remove()}>
                        Delete topic
                      </button>
                    </div>
                  </details>
                </div>
              </>
            )}
          </header>

          <section className="report" aria-label="Report">
            {detail.report ? (
              <>
                <p className="report-stamp">
                  Report updated {detail.report_at ? relativeDay(detail.report_at) : ''} from {detail.sources.length}{' '}
                  source{detail.sources.length === 1 ? '' : 's'} and {detail.chats.length} conversation
                  {detail.chats.length === 1 ? '' : 's'}.
                </p>
                <Markdown text={detail.report} className="report-body" />
              </>
            ) : (
              <EmptyState title="No report yet">
                Add sources below or continue in chat, then write the report. Research chats update it automatically
                after each reply.
              </EmptyState>
            )}
          </section>

          <section className="research-sources" aria-label="Sources">
            <h4>Sources</h4>
            <form className="source-form" onSubmit={addSource}>
              <textarea
                rows={3}
                placeholder="Paste a caption, transcript, quote or your own notes"
                aria-label="Source text"
                value={sourceText}
                onChange={(e) => setSourceText(e.target.value)}
              />
              <div className="source-form-row">
                <input
                  type="url"
                  placeholder="Link (optional)"
                  aria-label="Source link"
                  value={sourceUrl}
                  onChange={(e) => setSourceUrl(e.target.value)}
                />
                <button type="submit" disabled={!sourceText.trim() && !sourceUrl.trim()}>
                  Add source
                </button>
              </div>
            </form>
            {detail.sources.length === 0 ? (
              <p className="muted">No sources yet.</p>
            ) : (
              <ul className="source-list">
                {detail.sources.map((s) => (
                  <li key={s.id} className="source">
                    <Icon name={s.url ? 'link' : 'memory'} size={16} />
                    <div>
                      <p>{s.content}</p>
                      {s.url && (
                        <a href={s.url} target="_blank" rel="noreferrer noopener">
                          {s.url}
                        </a>
                      )}
                      <small>{s.kind === 'paper' ? 'Scholarly source · ' : ''}{relativeDay(s.created_at)}</small>
                    </div>
                    <button
                      type="button"
                      className="icon-button"
                      onClick={() => void removeSource(s.id)}
                      aria-label="Remove source"
                      title="Remove"
                    >
                      <Icon name="trash" size={15} />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>

          {detail.chats.length > 0 && (
            <section className="research-chats" aria-label="Linked conversations">
              <h4>Conversations</h4>
              <ul>
                {detail.chats.map((c) => (
                  <li key={c.id}>
                    <button
                      type="button"
                      className="link-button"
                      onClick={() => {
                        dispatch({ type: 'SET_CHAT_MODE', mode: 'research', researchId: detail.id })
                        startChat({ sessionId: c.id })
                      }}
                    >
                      {c.title}
                    </button>
                    <small>
                      {c.message_count} messages, {relativeDay(c.updated_at)}
                    </small>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </div>
      )}
    </PanelShell>
  )
}

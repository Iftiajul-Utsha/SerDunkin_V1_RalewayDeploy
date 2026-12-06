import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { api } from '../api'
import { morph } from '../motion'
import { useApp } from '../state/AppContext'
import type { ChatMode, Message, ModelInfo, ResearchItem } from '../types'
import { ACCEPT, AttachmentTray, MessageAttachments, parseAttachments, usePendingFiles } from './Attachments'
import { CHAT_MODES, Icon, Markdown, modeInfo, useWry } from './ui'
import { useVoiceSession } from '../voice/useVoiceSession'

function greeting(): string {
  const h = new Date().getHours()
  if (h < 5) return 'Up late'
  if (h < 12) return 'Good morning'
  if (h < 18) return 'Good afternoon'
  return 'Good evening'
}

const WAITING = [
  'Still thinking. Unlike your inbox, this will finish',
  'Reading the fine print so you do not have to',
  'Good answers take a moment. We aim higher than mediocre',
]

function groupModels(models: ModelInfo[]): Array<[string, ModelInfo[]]> {
  const groups = new Map<string, ModelInfo[]>()
  for (const m of models) {
    const name = m.provider_name || m.provider
    groups.set(name, [...(groups.get(name) ?? []), m])
  }
  return [...groups.entries()]
}

/**
 * The home screen's glass card. Collapsed it is a composer; once a conversation
 * starts it grows (a View Transition morph) into the full chat, in place.
 */
export function HomeChat({ hidden }: { hidden: boolean }) {
  const { state, dispatch, toast, openPanel } = useApp()
  const [messages, setMessages] = useState<Message[]>([])
  const [models, setModels] = useState<ModelInfo[]>([])
  const [research, setResearch] = useState<ResearchItem[]>([])
  const [selectedModel, setSelectedModel] = useState(state.settings.chat_model || '')
  const [input, setInput] = useState('')
  const [streaming, setStreaming] = useState(false)
  const [streamMode, setStreamMode] = useState<ChatMode>('chat')
  const [streamContent, setStreamContent] = useState('')
  const [streamReasoning, setStreamReasoning] = useState('')
  const [memoryEnabled, setMemoryEnabled] = useState(true)
  const [thinking, setThinking] = useState(state.settings.thinking_default === 'true')
  const [audioUrl, setAudioUrl] = useState<string | null>(null)
  const [deep, setDeep] = useState(false)
  const [slow, setSlow] = useState(false)
  const pending = usePendingFiles()
  const fileRef = useRef<HTMLInputElement>(null)
  const [dragging, setDragging] = useState(false)
  const wry = useWry()
  const [progressText, setProgressText] = useState('')
  const [answeredBy, setAnsweredBy] = useState('')
  const abortRef = useRef<AbortController | null>(null)
  const bufRef = useRef({ content: '', reasoning: '' })
  const flushRef = useRef<number | null>(null)
  const messagesRequestRef = useRef(0)
  const transcriptRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLTextAreaElement>(null)
  const followRef = useRef(true)
  const sectionRef = useRef<HTMLElement>(null)

  // Keep the card mounted under other pages (a reply may still be streaming), but
  // take it out of the tab order while hidden. (`inert` is not in React 18's types.)
  useEffect(() => {
    sectionRef.current?.toggleAttribute('inert', hidden)
  }, [hidden])

  const open = state.chatOpen
  const mode = state.chatMode
  const info = modeInfo(mode)
  const activeSession = state.sessions.find((s) => s.id === state.activeSessionId)
  const activeResearch = research.find((r) => r.id === state.chatResearchId)

  const setMode = (m: ChatMode, researchId?: string | null) => dispatch({ type: 'SET_CHAT_MODE', mode: m, researchId })
  const setOpen = (v: boolean) => morph(() => dispatch({ type: 'SET_CHAT_OPEN', open: v }))

  const refreshSessions = () =>
    api
      .listSessions()
      .then((list) => dispatch({ type: 'SET_SESSIONS', sessions: list }))
      .catch(() => undefined)

  const loadMessages = async (sid: string) => {
    const requestId = ++messagesRequestRef.current
    try {
      const list = await api.getMessages(sid)
      if (requestId === messagesRequestRef.current) setMessages(list)
    } catch (e) {
      if (requestId === messagesRequestRef.current) toast((e as Error).message, 'error')
    }
  }

  const loadResearch = () => api.listResearch().then(setResearch).catch(() => undefined)

  const voice = useVoiceSession({
    sessionId: state.activeSessionId,
    memoryEnabled,
    onSessionResolved: (sid) => {
      dispatch({ type: 'SET_ACTIVE_SESSION', id: sid })
      if (!open) setOpen(true)
      void refreshSessions()
    },
    onTurnComplete: (sid) => {
      if (sid) void loadMessages(sid)
      void refreshSessions()
    },
    onObjectState: (s) => dispatch({ type: 'SET_OBJECT_STATE', state: s }),
    onError: (msg) => toast(msg, 'error'),
  })

  useEffect(() => {
    api
      .connections()
      .then((r) => {
        setModels(r.models)
        setSelectedModel((cur) => cur || state.settings.chat_model || r.models[0]?.id || '')
      })
      .catch((e) => toast((e as Error).message, 'error'))
    void loadResearch()
  }, [])

  // Settings may add providers or change the default model.
  useEffect(() => {
    if (state.openPanel === '') {
      api
        .connections()
        .then((r) => setModels(r.models))
        .catch(() => undefined)
    }
  }, [state.openPanel])

  useEffect(() => {
    if (state.settings.chat_model) setSelectedModel(state.settings.chat_model)
  }, [state.settings.chat_model])

  useEffect(() => {
    if (state.activeSessionId) void loadMessages(state.activeSessionId)
    else {
      messagesRequestRef.current += 1
      setMessages([])
    }
  }, [state.activeSessionId])

  useEffect(() => {
    if (state.pendingPrompt) {
      const text = state.pendingPrompt
      dispatch({ type: 'SET_PENDING_PROMPT', prompt: null })
      void sendMessage(text)
    }
  }, [state.pendingPrompt])

  useEffect(() => {
    if (hidden && (voice.active || voice.status === 'connecting')) voice.stop()
  }, [hidden])

  useEffect(() => {
    const t = transcriptRef.current
    if (!open || !followRef.current || !t) return
    t.scrollTo({ top: t.scrollHeight, behavior: streaming ? 'auto' : 'smooth' })
  }, [messages, streamContent, streamReasoning, streaming, open])

  useEffect(() => {
    if (!hidden && open) inputRef.current?.focus({ preventScroll: true })
  }, [open, hidden])

  // After a while with no text, say something instead of staring at three dots.
  useEffect(() => {
    if (!streaming) {
      setSlow(false)
      return
    }
    const t = window.setTimeout(() => setSlow(true), 9000)
    return () => window.clearTimeout(t)
  }, [streaming])

  useEffect(() => () => {
    if (flushRef.current !== null) cancelAnimationFrame(flushRef.current)
    abortRef.current?.abort()
  }, [])

  useEffect(() => () => {
    if (audioUrl) URL.revokeObjectURL(audioUrl)
  }, [audioUrl])

  useLayoutEffect(() => {
    const el = inputRef.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${Math.min(el.scrollHeight, open ? 200 : 140)}px`
  }, [input, open])

  const speakText = async (text: string) => {
    try {
      dispatch({ type: 'SET_OBJECT_STATE', state: 'speaking' })
      setAudioUrl(URL.createObjectURL(await api.speak(text)))
    } catch (e) {
      toast((e as Error).message, 'error')
    } finally {
      dispatch({ type: 'SET_OBJECT_STATE', state: 'idle' })
    }
  }

  const sendMessage = async (override?: string) => {
    const text = (override ?? input).trim()
    if ((!text && !pending.ready) || streaming) return
    if (pending.uploading) {
      toast('Wait for the files to finish uploading.')
      return
    }
    if (voice.active || voice.status === 'connecting') {
      toast('Stop the microphone before sending a typed message.')
      return
    }
    if (override === undefined) setInput('')
    if (!state.chatOpen) setOpen(true)
    const sent = override === undefined ? pending.take() : []

    const sendMode = state.chatMode
    const targetSession = state.activeSessionId
    followRef.current = true
    setMessages((prev) => [
      ...prev,
      {
        id: `temp-${Date.now()}`,
        session_id: targetSession || '',
        role: 'user',
        content: text,
        attachments: JSON.stringify(sent),
        source: 'text',
        first_token_ms: null,
        total_ms: null,
        truncated: 0,
        mode: sendMode,
        created_at: new Date().toISOString(),
      },
    ])
    setStreaming(true)
    setProgressText('')
    setAnsweredBy('')
    setStreamMode(sendMode)
    bufRef.current = { content: '', reasoning: '' }
    setStreamContent('')
    setStreamReasoning('')
    dispatch({ type: 'SET_OBJECT_STATE', state: 'thinking' })

    const ac = new AbortController()
    abortRef.current = ac
    let sid = targetSession
    let reply = ''
    const flush = () => {
      if (flushRef.current === null) {
        flushRef.current = requestAnimationFrame(() => {
          flushRef.current = null
          setStreamContent(bufRef.current.content)
          setStreamReasoning(bufRef.current.reasoning)
        })
      }
    }

    try {
      await api.streamChat(
        {
          session_id: targetSession,
          message: text,
          memory_enabled: memoryEnabled,
          thinking,
          model_id: selectedModel || undefined,
          mode: sendMode,
          research_id: sendMode === 'research' ? state.chatResearchId : null,
          deep: sendMode === 'research' && deep,
          attachments: sent.length ? sent.map((a) => a.id) : undefined,
        },
        ac.signal,
        (ev, data) => {
          if (ev === 'session') {
            sid = data.id as string
            dispatch({ type: 'SET_ACTIVE_SESSION', id: sid })
            if (sendMode === 'research' && data.research_id) {
              setMode('research', data.research_id as string)
              void loadResearch()
            }
          } else if (ev === 'token') {
            const tok = String(data.text || '')
            reply += tok
            bufRef.current.content += tok
            flush()
          } else if (ev === 'reasoning') {
            bufRef.current.reasoning += String(data.text || '')
            flush()
          } else if (ev === 'sources') {
            const found = Number(data.found || 0)
            toast(
              found
                ? `Checked scholarly databases: ${found} source${found === 1 ? '' : 's'} found. Only these can be cited.`
                : 'No scholarly sources found for this question, so nothing will be cited.',
            )
          } else if (ev === 'progress') {
            setProgressText(String(data.text || ''))
          } else if (ev === 'model') {
            setAnsweredBy(String(data.label || ''))
          } else if (ev === 'notice') {
            toast(String(data.message))
          } else if (ev === 'done') {
            const n = Number(data.calendar_changes || 0)
            if (sendMode === 'plan' && n > 0) toast(`Calendar updated (${n} change${n === 1 ? '' : 's'}).`)
          } else if (ev === 'error') {
            toast(String(data.message || 'The assistant could not reply.'), 'error')
          }
        },
      )
      void refreshSessions()
      if (sid) await loadMessages(sid)
      if (state.settings.auto_speak === 'true' && reply.trim() && sendMode !== 'dump') void speakText(reply.trim())
    } catch (e) {
      if ((e as Error).name !== 'AbortError') toast((e as Error).message, 'error')
      else if (sid) await loadMessages(sid)
    } finally {
      setStreaming(false)
      if (flushRef.current !== null) {
        cancelAnimationFrame(flushRef.current)
        flushRef.current = null
      }
      setStreamContent('')
      setStreamReasoning('')
      abortRef.current = null
      dispatch({ type: 'SET_OBJECT_STATE', state: 'idle' })
      inputRef.current?.focus({ preventScroll: true })
    }
  }

  const newConversation = () => {
    if (streaming) return
    morph(() => {
      dispatch({ type: 'SET_ACTIVE_SESSION', id: null })
      if (mode === 'research') setMode('research', null)
      setMessages([])
    })
    inputRef.current?.focus()
  }

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault()
      void sendMessage()
    } else if (e.key === 'Escape' && open && !input) {
      e.preventDefault()
      setOpen(false)
    }
  }

  const remember = async (text: string) => {
    try {
      await api.createMemory({ text: text.slice(0, 600), category: 'other' })
      toast('Saved to memory')
    } catch (e) {
      toast((e as Error).message, 'error')
    }
  }

  const modelGroups = useMemo(() => groupModels(models), [models])
  const pickedModel = models.find((m) => m.id === selectedModel)
  const imageWarning =
    mode === 'dump' || mode === 'plan'
      ? 'Images only work in Chat and Research. Switch mode, or remove the image.'
      : pickedModel && pickedModel.vision === false
        ? `${pickedModel.label} can't see images. Pick a model marked "sees images", or Auto.`
        : ''
  const currentModel = selectedModel === 'auto' ? { label: 'Auto' } : models.find((m) => m.id === selectedModel)

  const followUp = (m: Message) => {
    if (m.role !== 'assistant' || !m.mode || m.mode === 'chat') return null
    const target = m.mode === 'plan' ? 'calendar' : m.mode === 'research' ? 'research' : 'memory'
    const label = m.mode === 'plan' ? 'Open calendar' : m.mode === 'research' ? 'Open the report' : 'Open notes'
    return (
      <button
        type="button"
        className="link-button"
        onClick={() => {
          if (target === 'memory') dispatch({ type: 'SET_MEMORY_TAB', tab: 'notes' })
          openPanel(target)
        }}
      >
        {label}
      </button>
    )
  }

  const modeSwitch = (
    <div className="mode-switch" role="radiogroup" aria-label="Conversation type">
      {CHAT_MODES.map((m) => (
        <button
          key={m.id}
          type="button"
          role="radio"
          aria-checked={mode === m.id}
          className="mode-chip"
          data-mode={m.id}
          disabled={streaming}
          onClick={() => setMode(m.id)}
          title={m.hint}
        >
          <Icon name={m.icon} size={15} />
          {m.label}
        </button>
      ))}
    </div>
  )

  const composer = (
    <div className="composer" data-mode={mode}>
      <div className="composer-top">
        {modeSwitch}
        {mode === 'research' && (
          <label className="deep-toggle" title="Plans sub-questions, reads many papers with several models, then cross-checks. Slower and uses more tokens.">
            <input type="checkbox" checked={deep} onChange={(e) => setDeep(e.target.checked)} disabled={streaming} />
            <span>Deep research</span>
          </label>
        )}
        {mode === 'research' && (
          <label className="research-picker">
            <span className="sr-only">Research topic</span>
            <select
              value={state.chatResearchId ?? ''}
              onChange={(e) => setMode('research', e.target.value || null)}
              disabled={streaming}
            >
              <option value="">New topic from this message</option>
              {research.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.title}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>
      <div
        className={`composer-box${dragging ? ' is-dragging' : ''}`}
        onDragOver={(e) => {
          if (e.dataTransfer.types.includes('Files')) {
            e.preventDefault()
            setDragging(true)
          }
        }}
        onDragLeave={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node)) setDragging(false)
        }}
        onDrop={(e) => {
          if (!e.dataTransfer.files.length) return
          e.preventDefault()
          setDragging(false)
          if (!state.chatOpen) setOpen(true)
          void pending.add(e.dataTransfer.files)
        }}
      >
        <AttachmentTray files={pending.files} onRemove={pending.remove} />
        {pending.hasImage && imageWarning && <p className="attach-warn">{imageWarning}</p>}
        <textarea
          ref={inputRef}
          className="chat-input"
          rows={1}
          placeholder={info.placeholder}
          aria-label={`${info.label}: ${info.hint}`}
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={onKeyDown}
          onPaste={(e) => {
            const imgs = Array.from(e.clipboardData.files).filter((f) => f.type.startsWith('image/'))
            if (imgs.length) {
              e.preventDefault()
              void pending.add(imgs)
            }
          }}
          disabled={voice.status === 'connecting'}
        />
        <div className="composer-actions">
          <input
            ref={fileRef}
            type="file"
            multiple
            accept={ACCEPT}
            hidden
            onChange={(e) => {
              if (e.target.files?.length) void pending.add(e.target.files)
              e.target.value = ''
            }}
          />
          <button
            type="button"
            className="icon-button"
            onClick={() => fileRef.current?.click()}
            disabled={streaming || voice.active}
            aria-label="Attach files"
            title="Attach images, PDFs or text files (or drop / paste them here)"
          >
            <Icon name="attach" />
          </button>
          <button
            type="button"
            className={`icon-button${voice.active ? ' is-live' : ''}`}
            onClick={() => (voice.active ? voice.stop() : void voice.start())}
            disabled={voice.status === 'connecting' || streaming}
            aria-label={voice.active ? 'Stop voice' : 'Talk by voice'}
            title={voice.active ? 'Stop voice' : 'Talk by voice'}
          >
            <Icon name={voice.active ? 'stop' : 'mic'} />
          </button>
          {streaming ? (
            <button type="button" className="send-button" onClick={() => abortRef.current?.abort()} aria-label="Stop reply" title="Stop">
              <Icon name="stop" />
            </button>
          ) : (
            <button
              type="button"
              className="btn-primary send-button"
              onClick={() => void sendMessage()}
              disabled={(!input.trim() && !pending.ready) || pending.uploading || voice.active || voice.status === 'connecting'}
              aria-label="Send"
              title="Send (Enter)"
            >
              <Icon name="send" />
            </button>
          )}
        </div>
      </div>
      <p className="composer-hint">{open ? 'Enter to send · Shift+Enter for a new line · Esc to shrink' : info.hint}</p>
      {voice.active && (
        <div className="voice-live-bar" role="status">
          <span className="voice-dot" aria-hidden="true" />
          <span>
            {voice.inputTranscript || 'Listening…'}
            {voice.outputTranscript ? ` — ${voice.outputTranscript}` : ''}
          </span>
          <button type="button" onClick={() => voice.endTurn()} disabled={voice.status === 'connecting'}>
            Send turn
          </button>
        </div>
      )}
    </div>
  )

  return (
    <section ref={sectionRef} className="home" data-open={String(open)} data-hidden={String(hidden)} aria-hidden={hidden || undefined}>
      {!open && (
        <header className="home-intro">
          <p className="hero-kicker">{greeting()}. DUNK is ready.</p>
          <h1 className="hero-heading">What are we working on?</h1>
        </header>
      )}

      <div className="glass home-card stage-card" data-mode={mode}>
        {open && (
          <div className="home-card-head">
            <div className="home-card-title">
              <span className="session-mode" data-mode={mode} aria-hidden="true">
                <Icon name={info.icon} size={16} />
              </span>
              <div>
                <h2>{activeSession?.title ?? 'New conversation'}</h2>
                <p>{mode === 'research' && activeResearch ? `Researching: ${activeResearch.title}` : info.hint}</p>
              </div>
            </div>
            <details className="chat-options" data-escape-local>
              <summary aria-label="Model and options" title="Model and options">
                <span className="chat-options-model">{currentModel?.label ?? 'Model'}</span>
                <Icon name="chevronDown" size={14} />
              </summary>
              <div className="popover">
                <label className="field">
                  <span>Model</span>
                  <select value={selectedModel} onChange={(e) => setSelectedModel(e.target.value)} disabled={streaming}>
                    <option value="auto">Auto: best model for each task</option>
                    {modelGroups.map(([group, list]) => (
                      <optgroup key={group} label={group}>
                        {list.map((m) => (
                          <option key={m.id} value={m.id}>
                            {m.label}
                            {m.vision ? ' · sees images' : ''}
                          </option>
                        ))}
                      </optgroup>
                    ))}
                  </select>
                </label>
                <label className="switch">
                  <input type="checkbox" checked={memoryEnabled} onChange={(e) => setMemoryEnabled(e.target.checked)} />
                  <span>
                    <strong>Use memory</strong>
                    <small>Bring saved facts about you into replies.</small>
                  </span>
                </label>
                <label className="switch">
                  <input type="checkbox" checked={thinking} onChange={(e) => setThinking(e.target.checked)} />
                  <span>
                    <strong>Think longer</strong>
                    <small>Slower, more careful answers on supported models.</small>
                  </span>
                </label>
              </div>
            </details>
            <button type="button" className="icon-button" onClick={newConversation} disabled={streaming} aria-label="New conversation" title="New conversation">
              <Icon name="plus" />
            </button>
            <button type="button" className="icon-button" onClick={() => openPanel('chat')} aria-label="All conversations" title="All conversations">
              <Icon name="history" />
            </button>
            <button type="button" className="icon-button" onClick={() => setOpen(false)} aria-label="Shrink conversation" title="Shrink (Esc)">
              <Icon name="collapse" />
            </button>
          </div>
        )}

        {open && (
          <div
            ref={transcriptRef}
            className="chat-transcript"
            role="log"
            aria-label="Conversation"
            onScroll={() => {
              const t = transcriptRef.current
              if (t) followRef.current = t.scrollHeight - t.scrollTop - t.clientHeight < 80
            }}
          >
            {audioUrl && <audio className="chat-audio" controls autoPlay src={audioUrl} />}
            {messages.length === 0 && !streaming && (
              <div className="chat-empty" data-mode={mode}>
                <span className="chat-empty-icon" aria-hidden="true">
                  <Icon name={info.icon} size={26} />
                </span>
                <h3>{info.label}</h3>
                <p>{info.hint}</p>
                <div className="starter-list">
                  {info.starters.map((s) => (
                    <button
                      key={s}
                      type="button"
                      className="starter"
                      onClick={() => {
                        setInput(/[:…]$|about$/.test(s) ? `${s} ` : s)
                        inputRef.current?.focus()
                      }}
                    >
                      {s}
                    </button>
                  ))}
                </div>
              </div>
            )}
            {messages.map((m) => (
              <article key={m.id} className={`message message-${m.role}`} data-mode={m.mode || 'chat'}>
                {m.role === 'user' ? (
                  <>
                    {m.mode && m.mode !== 'chat' && (
                      <span className="message-mode" data-mode={m.mode}>
                        <Icon name={modeInfo(m.mode).icon} size={12} />
                        {modeInfo(m.mode).label}
                      </span>
                    )}
                    <MessageAttachments items={parseAttachments(m.attachments)} />
                    <div className="message-text">{m.content}</div>
                  </>
                ) : (
                  <>
                    <Markdown text={m.content} />
                    {m.truncated === 1 && <small className="message-note">Stopped before finishing.</small>}
                    <div className="message-actions">
                      {followUp(m)}
                      <button
                        type="button"
                        className="icon-button"
                        onClick={() => {
                          void navigator.clipboard.writeText(m.content)
                          toast('Copied')
                        }}
                        aria-label="Copy reply"
                        title="Copy"
                      >
                        <Icon name="copy" size={15} />
                      </button>
                      <button type="button" className="icon-button" onClick={() => void remember(m.content)} aria-label="Save reply to memory" title="Save to memory">
                        <Icon name="pin" size={15} />
                      </button>
                      <button type="button" className="icon-button" onClick={() => void speakText(m.content)} aria-label="Read reply aloud" title="Read aloud">
                        <Icon name="speaker" size={15} />
                      </button>
                      {m.total_ms !== null && m.total_ms > 1 && (
                        <small className="message-timing" title="Time to first word / full reply">
                          {(m.total_ms / 1000).toFixed(1)}s
                        </small>
                      )}
                    </div>
                  </>
                )}
              </article>
            ))}
            {streaming && (
              <article className="message message-assistant is-streaming" aria-busy="true">
                {streamReasoning && (
                  <details className="reasoning">
                    <summary>Thinking…</summary>
                    <pre>{streamReasoning}</pre>
                  </details>
                )}
                {streamContent ? (
                  <Markdown text={streamContent} />
                ) : (
                  <p className="typing">
                    {progressText || (slow && !answeredBy ? 'Still working' : slow ? wry('Still working on it', WAITING[messages.length % WAITING.length]) : streamMode === 'plan' ? 'Checking your calendar' : streamMode === 'dump' ? 'Saving' : answeredBy ? `${answeredBy} is thinking` : 'Thinking')}
                    <span className="typing-dots" aria-hidden="true">
                      <i />
                      <i />
                      <i />
                    </span>
                  </p>
                )}
              </article>
            )}
          </div>
        )}

        {composer}
      </div>

      {!open && (activeSession || messages.length > 0) && (
        <button type="button" className="resume-chip" onClick={() => setOpen(true)}>
          <Icon name="chat" size={15} />
          Continue “{activeSession?.title ?? 'conversation'}”
        </button>
      )}
    </section>
  )
}

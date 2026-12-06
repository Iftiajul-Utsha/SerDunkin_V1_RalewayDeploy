import { useCallback, useEffect, useMemo, useState } from 'react'
import { api } from '../../api'
import { useApp } from '../../state/AppContext'
import type { LabResult, LabState } from '../../types'
import { Icon } from '../ui'
import { Section, Segmented } from './common'

type Sort = 'speed' | 'iq' | 'throughput' | 'context'

const STATUS_TEXT: Record<string, string> = { ok: 'Works', limited: 'Rate-limited', failed: 'Failed', skipped: 'Skipped' }

const iqTier = (s: number | null) => (s == null ? '' : s >= 85 ? 'High' : s >= 60 ? 'Medium' : 'Low')
const speedTier = (ms: number | null) => (ms == null ? '' : ms < 900 ? 'Fast' : ms < 2500 ? 'Medium' : 'Slow')
const ms = (n: number | null) => (n == null ? '—' : n < 1000 ? `${Math.round(n)} ms` : `${(n / 1000).toFixed(1)} s`)
const tokens = (n: number | null) => (n == null ? '—' : n >= 1000 ? `${Math.round(n / 1000)}k` : String(n))

/** Plain-language suggestion of what to use a model for, from its measured results. */
export function bestFor(r: LabResult): string[] {
  if (r.status === 'failed' || r.status === 'skipped') return []
  const out: string[] = []
  const iq = r.iq_score ?? 0
  const fast = (r.first_token_ms ?? 99999) < 1500
  if (iq >= 85) out.push('research reports', 'deep research write-up', 'planning')
  if (iq >= 70 && fast) out.push('everyday chat')
  if (fast) out.push('notes and quick summaries', 'memory extraction')
  if (iq >= 60 && iq < 85 && !fast) out.push('background summaries')
  if (r.vision) out.push('questions about images')
  if ((r.context_tokens ?? 0) >= 100_000) out.push('long PDFs')
  if (!out.length) out.push('simple tasks only')
  return Array.from(new Set(out)).slice(0, 4)
}

function limitLines(r: LabResult): string[] {
  const L = r.limits || {}
  const h = (L.headers || {}) as Record<string, string>
  const out: string[] = []
  const pick = (...keys: string[]) => keys.map((k) => h[k]).find(Boolean)
  const reqLimit = pick('x-ratelimit-limit-requests', 'x-ratelimit-limit-requests-day', 'x-ratelimit-limit', 'ratelimit-limit')
  const reqLeft = pick('x-ratelimit-remaining-requests', 'x-ratelimit-remaining-requests-day', 'x-ratelimit-remaining', 'ratelimit-remaining')
  const tokLimit = pick('x-ratelimit-limit-tokens', 'x-ratelimit-limit-tokens-minute')
  const tokLeft = pick('x-ratelimit-remaining-tokens', 'x-ratelimit-remaining-tokens-minute')
  if (reqLimit) out.push(`Requests: ${reqLeft ?? '?'} left of ${reqLimit} (provider header)`)
  if (tokLimit) out.push(`Tokens: ${tokLeft ?? '?'} left of ${tokLimit} per window (provider header)`)
  const or = L.openrouter_key as Record<string, unknown> | undefined
  if (or) {
    const rl = or.rate_limit as { requests?: number; interval?: string } | undefined
    out.push(
      `OpenRouter key: ${or.is_free_tier ? 'free tier' : 'has credits'}${rl?.requests ? `, ${rl.requests} requests per ${rl.interval}` : ''}${
        or.limit_remaining != null ? `, ${or.limit_remaining} credits left` : ''
      }`,
    )
  }
  for (const q of (L.quota as Array<{ metric: string; value: string }>) || []) out.push(`Quota hit: ${q.metric.split('/').pop()} = ${q.value || '?'}`)
  if (L.characters_limit) out.push(`Characters: ${L.characters_used} used of ${L.characters_limit} this period (${L.tier})`)
  if (L.audio_seconds) out.push(`Test reply: ${L.audio_seconds} s of audio`)
  if (L.published) out.push(String(L.published))
  return out
}

export function ModelLabSection() {
  const { toast, confirm } = useApp()
  const [state, setState] = useState<LabState | null>(null)
  const [rows, setRows] = useState<LabResult[]>([])
  const [sort, setSort] = useState<Sort>('iq')
  const [open, setOpen] = useState<string | null>(null)

  const load = useCallback(async () => {
    try {
      const r = await api.labStatus()
      setState(r.state)
      setRows(r.results)
    } catch (e) {
      toast((e as Error).message, 'error')
    }
  }, [toast])

  useEffect(() => {
    void load()
  }, [load])
  useEffect(() => {
    if (!state?.running) return
    const t = window.setInterval(() => void load(), 2500)
    return () => window.clearInterval(t)
  }, [state?.running, load])

  const run = async () => {
    const ok = await confirm(
      'This sends about 11 short requests to every model and tests voice. It takes a few minutes and uses a little of each free quota. Start?',
      'Start testing',
    )
    if (!ok) return
    try {
      setState((await api.labRun()).state)
    } catch (e) {
      toast((e as Error).message, 'error')
    }
  }

  const drop = async () => {
    const failed = rows.filter((r) => r.status === 'failed' && !r.model_id.startsWith('voice:'))
    if (!(await confirm(`Remove ${failed.length} failed model${failed.length === 1 ? '' : 's'} (${failed.map((f) => f.label).join(', ')}) from your providers?`, 'Remove')))
      return
    try {
      const r = await api.labDropFailed()
      toast(r.removed.length ? `Removed: ${r.removed.join(', ')}` : 'Nothing to remove.')
      void load()
    } catch (e) {
      toast((e as Error).message, 'error')
    }
  }

  const chat = useMemo(() => {
    const list = rows.filter((r) => !r.model_id.startsWith('voice:'))
    const rank = { ok: 0, limited: 1, skipped: 2, failed: 3 } as Record<string, number>
    const key = (r: LabResult) =>
      sort === 'speed' ? (r.first_token_ms ?? 1e9) : sort === 'iq' ? -(r.iq_score ?? -1) : sort === 'throughput' ? -(r.tokens_per_s ?? -1) : -(r.context_tokens ?? -1)
    return list.sort((a, b) => (rank[a.status] ?? 4) - (rank[b.status] ?? 4) || key(a) - key(b))
  }, [rows, sort])
  const voices = rows.filter((r) => r.model_id.startsWith('voice:'))
  const failedCount = chat.filter((r) => r.status === 'failed').length
  const last = rows.reduce((m, r) => (r.ran_at > m ? r.ran_at : m), '')

  return (
    <>
      <Section
        title="Model lab"
        description="Tests every model you added with real requests: how fast it answers, how well it reasons (8 short questions with known answers), whether it can see images, and what limits the provider reports."
        actions={
          <button type="button" className="btn-primary" onClick={() => void run()} disabled={!!state?.running}>
            <Icon name="bolt" size={15} /> {state?.running ? 'Testing…' : rows.length ? 'Test again' : 'Test all models'}
          </button>
        }
      >
        {state?.running ? (
          <div className="lab-progress" role="status">
            <div className="lab-bar">
              <span style={{ width: `${state.total ? (state.done / state.total) * 100 : 0}%` }} />
            </div>
            <small className="muted">
              {state.done} of {state.total} done{state.current ? ` · now: ${state.current}` : ''}. You can leave this page; the bell tells you when it's finished.
            </small>
          </div>
        ) : last ? (
          <small className="muted">Last run: {new Date(last).toLocaleString()}. Scores are a quick probe for ranking, not a full benchmark.</small>
        ) : null}

        {chat.length > 0 && (
          <div className="lab-toolbar">
            <Segmented
              label="Sort models"
              value={sort}
              options={[
                { id: 'iq', label: 'Smartest' },
                { id: 'speed', label: 'Fastest reply' },
                { id: 'throughput', label: 'Fastest writing' },
                { id: 'context', label: 'Biggest memory' },
              ]}
              onChange={(v) => setSort(v as Sort)}
            />
            <div className="row-actions">
              {failedCount > 0 && !state?.running && (
                <button type="button" onClick={() => void drop()}>
                  <Icon name="trash" size={14} /> Remove {failedCount} failed
                </button>
              )}
              <button
                type="button"
                className="link-button"
                onClick={() => void api.labRestore().then(() => toast('Hidden built-in models are shown again.'))}
              >
                Show hidden models
              </button>
            </div>
          </div>
        )}

        <ul className="lab-list">
          {chat.map((r) => {
            const lines = limitLines(r)
            const jobs = bestFor(r)
            const expanded = open === r.model_id
            return (
              <li key={r.model_id} className="lab-row glass-inset" data-status={r.status}>
                <button type="button" className="lab-head" aria-expanded={expanded} onClick={() => setOpen(expanded ? null : r.model_id)}>
                  <span className="lab-name">
                    <strong>{r.label}</strong>
                    <small>{r.provider}</small>
                  </span>
                  <span className="lab-badge" data-status={r.status}>
                    {STATUS_TEXT[r.status] ?? r.status}
                  </span>
                  <span className="lab-metric" title="Time until the first word appears">
                    <small>First word</small>
                    {ms(r.first_token_ms)} <em>{speedTier(r.first_token_ms)}</em>
                  </span>
                  <span className="lab-metric" title="Share of the 8 test questions answered correctly">
                    <small>Intelligence</small>
                    {r.iq_score == null ? '—' : `${Math.round(r.iq_score)}%`} <em>{iqTier(r.iq_score)}</em>
                  </span>
                  <span className="lab-metric" title="Words written per second (tokens/s, end to end)">
                    <small>Writing speed</small>
                    {r.tokens_per_s == null ? '—' : `${Math.round(r.tokens_per_s)} tok/s`}
                  </span>
                  <span className="lab-metric" title="How much text it can read at once / write in one reply">
                    <small>Context / reply</small>
                    {tokens(r.context_tokens)} / {tokens(r.max_output_tokens)}
                  </span>
                  <span className="lab-metric">
                    <small>Images</small>
                    {r.vision == null ? '—' : r.vision ? 'Yes' : 'No'}
                  </span>
                  <Icon name={expanded ? 'chevronUp' : 'chevronDown'} size={14} />
                </button>
                {r.error && <p className="lab-error">{r.error}</p>}
                {jobs.length > 0 && (
                  <p className="lab-jobs">
                    <Icon name="target" size={13} /> Good for: {jobs.join(', ')}
                  </p>
                )}
                {expanded && (
                  <div className="lab-detail">
                    {r.iq_detail.length > 0 && (
                      <ul className="lab-answers">
                        {r.iq_detail.map((d) => (
                          <li key={d.id} data-ok={d.ok}>
                            <Icon name={d.ok ? 'check' : 'close'} size={12} />
                            <span>{d.skill}</span>
                            <small>{d.error ? d.error : d.answer || '(no answer)'}</small>
                          </li>
                        ))}
                      </ul>
                    )}
                    <div>
                      <span className="pref-label">Limits and quota</span>
                      <ul className="lab-limits">
                        {lines.length ? lines.map((l) => <li key={l}>{l}</li>) : <li>No limit information was reported.</li>}
                      </ul>
                    </div>
                  </div>
                )}
              </li>
            )
          })}
        </ul>
        {!rows.length && !state?.running && <p className="muted">No results yet. Press “Test all models”.</p>}
      </Section>

      {voices.length > 0 && (
        <Section title="Voice" description="Gemini Live powers talking by microphone; ElevenLabs reads replies aloud.">
          <ul className="lab-list">
            {voices.map((r) => (
              <li key={r.model_id} className="lab-row glass-inset" data-status={r.status}>
                <div className="lab-head">
                  <span className="lab-name">
                    <strong>{r.provider}</strong>
                    <small>{r.label}</small>
                  </span>
                  <span className="lab-badge" data-status={r.status}>
                    {STATUS_TEXT[r.status] ?? r.status}
                  </span>
                  <span className="lab-metric">
                    <small>{r.model_id === 'voice:gemini-live' ? 'Connect' : 'Total'}</small>
                    {ms(r.latency_ms)}
                  </span>
                  <span className="lab-metric">
                    <small>First audio</small>
                    {ms(r.first_token_ms)}
                  </span>
                </div>
                {r.error && <p className="lab-error">{r.error}</p>}
                <ul className="lab-limits">
                  {limitLines(r).map((l) => (
                    <li key={l}>{l}</li>
                  ))}
                </ul>
              </li>
            ))}
          </ul>
        </Section>
      )}
    </>
  )
}

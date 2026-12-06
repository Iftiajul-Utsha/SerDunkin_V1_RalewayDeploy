import { useEffect, useState } from 'react'
import { api } from '../api'
import { useApp } from '../state/AppContext'
import type { DigestItem, HealthResult } from '../types'
import { Markdown } from './ui'

type ReportTab = 'usage' | 'latency' | 'health' | 'digests'
type ViewMode = 'cards' | 'table'

function formatTs(iso: string | null | undefined): string {
  if (!iso) return '—'
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return iso.slice(0, 19).replace('T', ' ')
  return d.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  })
}

/** Provider usage, latency, connection checks and digests. Lives in Settings → Usage & reports. */
export function UsageReports() {
  const { toast } = useApp()
  const [tab, setTab] = useState<ReportTab>('usage')
  const [viewMode, setViewMode] = useState<ViewMode>('table')
  const [usage, setUsage] = useState<Awaited<ReturnType<typeof api.usageReport>> | null>(null)
  const [latency, setLatency] = useState<Awaited<ReturnType<typeof api.latencyReport>> | null>(null)
  const [healthText, setHealthText] = useState(
    'Hey Boss, I just finished checking your schedule. You have a meeting at three, and then nothing until evening. Want me to set a reminder?',
  )
  const [healthResults, setHealthResults] = useState<HealthResult[]>([])
  const [healthRanAt, setHealthRanAt] = useState<string | null>(null)
  const [healthRunning, setHealthRunning] = useState(false)
  const [digests, setDigests] = useState<DigestItem[]>([])
  const [digestBusy, setDigestBusy] = useState(false)

  useEffect(() => {
    if (tab === 'usage') {
      api.usageReport(30).then(setUsage).catch((e) => toast(e.message, 'error'))
    } else if (tab === 'latency') {
      api.latencyReport().then(setLatency).catch((e) => toast(e.message, 'error'))
    } else if (tab === 'digests') {
      api.listDigests().then(setDigests).catch((e) => toast(e.message, 'error'))
    }
  }, [tab])

  const runHealth = async () => {
    setHealthRunning(true)
    try {
      const res = await api.healthCheck(healthText)
      setHealthResults(res.results)
      setHealthRanAt(new Date().toISOString())
    } catch (e) {
      toast((e as Error).message, 'error')
    } finally {
      setHealthRunning(false)
    }
  }

  const genDigest = async (period: 'day' | 'week') => {
    setDigestBusy(true)
    try {
      await api.createDigest(period)
      setDigests(await api.listDigests())
      toast(`Generated ${period} digest`)
    } catch (e) {
      toast((e as Error).message, 'error')
    } finally {
      setDigestBusy(false)
    }
  }

  const downloadDigest = async (id: string, format: 'md' | 'json') => {
    try {
      const text = await api.exportDigestText(id, format)
      const blob = new Blob([text], { type: format === 'json' ? 'application/json' : 'text/markdown' })
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = `digest-${id}.${format}`
      a.click()
      window.setTimeout(() => URL.revokeObjectURL(url), 1000)
    } catch (e) {
      toast((e as Error).message, 'error')
    }
  }

  const headerExtra = (
    <div className="segmented" role="radiogroup" aria-label="Layout">
      {(['table', 'cards'] as ViewMode[]).map((v) => (
        <button key={v} type="button" role="radio" aria-checked={viewMode === v} onClick={() => setViewMode(v)}>
          {v === 'table' ? 'Table' : 'Cards'}
        </button>
      ))}
    </div>
  )

  return (
    <div className="usage-reports">
      <div className="usage-reports-bar">
      <div className="tabs" role="tablist" aria-label="Report sections">
        {(['usage', 'latency', 'health', 'digests'] as ReportTab[]).map((t) => (
          <button
            key={t}
            type="button"
            role="tab"
            aria-selected={tab === t}
            onClick={() => setTab(t)}
          >
            {{ usage: 'Usage', latency: 'Speed', health: 'Connection check', digests: 'Digests' }[t]}
          </button>
        ))}
      </div>
      {tab !== 'digests' && tab !== 'health' && headerExtra}
      </div>

      {tab === 'usage' && (
        <div>
          <h4>Last 30 days</h4>
          {!usage ? (
            <p>Loading...</p>
          ) : viewMode === 'cards' ? (
            <>
              <div className="report-card-grid">
                {usage.by_provider.length === 0 && (
                  <div className="report-glass-card frosted-surface">
                    <div className="report-card-meta">
                      <span className="report-topic">Provider Usage</span>
                      <span className="report-ts">{formatTs(new Date().toISOString())}</span>
                    </div>
                    <p>No usage recorded yet.</p>
                  </div>
                )}
                {usage.by_provider.map((r, i) => (
                  <article key={i} className="report-glass-card frosted-surface">
                    <div className="report-card-meta">
                      <span className="report-topic">Usage · {r.provider}</span>
                      <span className="report-ts">Last {usage.days}d</span>
                    </div>
                    <div className="report-metric">
                      {r.total_units} <small>{r.unit_type}</small>
                    </div>
                    <p className="report-sub">
                      Calls: {r.calls} ({r.ok_calls} OK)
                      {r.provider === 'elevenlabs' && r.unit_type === 'chars'
                        ? ` · Quota est. ${usage.elevenlabs_allowance_chars}`
                        : ''}
                      {r.provider === 'gemini' && r.unit_type === 'seconds'
                        ? ` · ${(r.total_units / 60).toFixed(2)} min`
                        : ''}
                    </p>
                  </article>
                ))}
              </div>
              {usage.by_day.length > 0 && (
                <>
                  <h4>Daily Timeline</h4>
                  <div className="report-card-grid">
                    {usage.by_day.slice(0, 12).map((r, i) => (
                      <article key={i} className="report-glass-card frosted-surface">
                        <div className="report-card-meta">
                          <span className="report-topic">{r.provider}</span>
                          <span className="report-ts">{r.day}</span>
                        </div>
                        <div className="report-metric">
                          {r.total_units} <small>{r.unit_type}</small>
                        </div>
                        <p className="report-sub">{r.calls} calls</p>
                      </article>
                    ))}
                  </div>
                </>
              )}
            </>
          ) : (
            <>
              <table>
                <thead>
                  <tr>
                    <th>Provider</th>
                    <th>Unit Type</th>
                    <th>Calls</th>
                    <th>OK</th>
                    <th>Total Units</th>
                  </tr>
                </thead>
                <tbody>
                  {usage.by_provider.length === 0 && (
                    <tr>
                      <td colSpan={5}>No usage recorded yet.</td>
                    </tr>
                  )}
                  {usage.by_provider.map((r, i) => (
                    <tr key={i}>
                      <td>{r.provider}</td>
                      <td>{r.unit_type}</td>
                      <td>{r.calls}</td>
                      <td>{r.ok_calls}</td>
                      <td>
                        {r.total_units}
                        {r.provider === 'elevenlabs' && r.unit_type === 'chars'
                          ? ` / ${usage.elevenlabs_allowance_chars} (estimate)`
                          : ''}
                        {r.provider === 'gemini' && r.unit_type === 'seconds'
                          ? ` (${(r.total_units / 60).toFixed(2)} min)`
                          : ''}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <h4>Per-Day Breakdown</h4>
              <table>
                <thead>
                  <tr>
                    <th>Day</th>
                    <th>Provider</th>
                    <th>Unit Type</th>
                    <th>Calls</th>
                    <th>Units</th>
                  </tr>
                </thead>
                <tbody>
                  {usage.by_day.map((r, i) => (
                    <tr key={i}>
                      <td>{r.day}</td>
                      <td>{r.provider}</td>
                      <td>{r.unit_type}</td>
                      <td>{r.calls}</td>
                      <td>{r.total_units}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </>
          )}
        </div>
      )}

      {tab === 'latency' && (
        <div>
          <h4>Response speed</h4>
          {!latency ? (
            <p>Loading...</p>
          ) : viewMode === 'cards' ? (
            <>
              <div className="report-card-grid">
                {latency.averages.map((r, i) => (
                  <article key={i} className="report-glass-card frosted-surface">
                    <div className="report-card-meta">
                      <span className="report-topic">Latency · {r.provider}</span>
                      <span className="report-ts">{r.calls} ok calls</span>
                    </div>
                    <div className="report-metric">
                      {r.avg_first_ms ?? '—'} <small>ms first</small>
                    </div>
                    <p className="report-sub">Avg total: {r.avg_total_ms ?? '—'} ms</p>
                  </article>
                ))}
              </div>
              <h4>Recent Calls</h4>
              <div className="report-card-grid">
                {latency.recent.map((r) => (
                  <article key={r.id} className="report-glass-card frosted-surface">
                    <div className="report-card-meta">
                      <span className="report-topic">
                        {r.provider} · {r.kind}
                      </span>
                      <span className="report-ts">{formatTs(r.ts)}</span>
                    </div>
                    <p className="report-sub">
                      <strong className={r.ok ? 'status-ok' : 'status-missing'}>
                        {r.ok ? 'OK' : 'FAIL'}
                      </strong>{' '}
                      (HTTP {r.http_status ?? '—'}) · First: {r.first_ms ?? '—'} ms · Total: {r.total_ms ?? '—'} ms
                    </p>
                  </article>
                ))}
              </div>
            </>
          ) : (
            <>
              <h4>Averages (Successful Calls)</h4>
              <table>
                <thead>
                  <tr>
                    <th>Provider</th>
                    <th>Calls</th>
                    <th>Avg First Byte/Token (ms)</th>
                    <th>Avg Total (ms)</th>
                  </tr>
                </thead>
                <tbody>
                  {latency.averages.map((r, i) => (
                    <tr key={i}>
                      <td>{r.provider}</td>
                      <td>{r.calls}</td>
                      <td>{r.avg_first_ms ?? '—'}</td>
                      <td>{r.avg_total_ms ?? '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <h4>Last 20 Calls</h4>
              <table>
                <thead>
                  <tr>
                    <th>Time</th>
                    <th>Provider</th>
                    <th>Kind</th>
                    <th>OK</th>
                    <th>Status</th>
                    <th>First (ms)</th>
                    <th>Total (ms)</th>
                  </tr>
                </thead>
                <tbody>
                  {latency.recent.map((r) => (
                    <tr key={r.id}>
                      <td>{r.ts.slice(0, 19)}</td>
                      <td>{r.provider}</td>
                      <td>{r.kind}</td>
                      <td>{r.ok ? 'OK' : 'FAIL'}</td>
                      <td>{r.http_status ?? '—'}</td>
                      <td>{r.first_ms ?? '—'}</td>
                      <td>{r.total_ms ?? '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </>
          )}
        </div>
      )}

      {tab === 'health' && (
        <div>
          <h4>Check every provider, including speech</h4>
          <label htmlFor="health-test-text">Test Text</label>
          <textarea
            id="health-test-text"
            rows={3}
            style={{ width: '100%', marginTop: '0.35rem', marginBottom: '0.5rem' }}
            value={healthText}
            onChange={(e) => setHealthText(e.target.value)}
          />
          <button className="btn-primary" type="button" onClick={() => void runHealth()} disabled={healthRunning}>
            {healthRunning ? 'Running...' : 'Run check'}
          </button>
          {healthResults.length > 0 && viewMode === 'cards' && (
            <div className="report-card-grid" style={{ marginTop: '1rem' }}>
              {healthResults.map((r) => (
                <article key={r.provider} className="report-glass-card frosted-surface">
                  <div className="report-card-meta">
                    <span className="report-topic">Health · {r.provider}</span>
                    <span className="report-ts">{formatTs(healthRanAt)}</span>
                  </div>
                  <div className="report-metric">
                    <span className={r.ok ? 'status-ok' : 'status-missing'}>
                      {r.ok ? 'OK' : 'FAIL'}
                    </span>{' '}
                    <small>HTTP {r.httpStatus ?? '—'}</small>
                  </div>
                  <p className="report-sub">
                    First: {r.firstByteMs ?? '—'} ms · Total: {r.totalMs ?? '—'} ms
                  </p>
                  <p className="report-sub">{r.error || r.preview}</p>
                  {r.audioBase64 && r.audioMime && (
                    <audio controls src={`data:${r.audioMime};base64,${r.audioBase64}`} style={{ width: '100%' }} />
                  )}
                </article>
              ))}
            </div>
          )}
          {healthResults.length > 0 && viewMode === 'table' && (
            <table style={{ marginTop: '1rem' }}>
              <thead>
                <tr>
                  <th>Provider</th>
                  <th>Status</th>
                  <th>HTTP</th>
                  <th>First Byte (ms)</th>
                  <th>Total (ms)</th>
                  <th>Details</th>
                </tr>
              </thead>
              <tbody>
                {healthResults.map((r) => (
                  <tr key={r.provider}>
                    <td>{r.provider}</td>
                    <td>{r.ok ? 'OK' : 'FAIL'}</td>
                    <td>{r.httpStatus ?? '—'}</td>
                    <td>{r.firstByteMs ?? '—'}</td>
                    <td>{r.totalMs ?? '—'}</td>
                    <td>
                      {r.error || r.preview}
                      {r.audioBase64 && r.audioMime && (
                        <div>
                          <audio controls src={`data:${r.audioMime};base64,${r.audioBase64}`} />
                        </div>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}

      {tab === 'digests' && (
        <div>
          <h4>Daily and weekly digests</h4>
          <div style={{ display: 'flex', gap: '0.5rem', marginBottom: '0.75rem' }}>
            <button className="btn-primary" type="button" onClick={() => void genDigest('day')} disabled={digestBusy}>
              Write today's digest
            </button>
            <button type="button" onClick={() => void genDigest('week')} disabled={digestBusy}>
              Write this week's digest
            </button>
          </div>
          {digests.length === 0 ? (
            <p>No digests generated yet.</p>
          ) : (
            <div className="report-card-grid">
              {digests.map((d) => (
                <article key={d.id} className="report-glass-card frosted-surface">
                  <div className="report-card-meta">
                    <span className="report-topic">{d.period.toUpperCase()} DIGEST</span>
                    <span className="report-ts">{formatTs(d.created_at)}</span>
                  </div>
                  <p className="report-sub">
                    Window: {d.range_start.slice(0, 10)} → {d.range_end.slice(0, 10)}
                  </p>
                  <Markdown text={d.content} />
                  <div style={{ display: 'flex', gap: '0.4rem' }}>
                    <button type="button" onClick={() => void downloadDigest(d.id, 'md')}>
                      Download .md
                    </button>
                    <button type="button" onClick={() => void downloadDigest(d.id, 'json')}>
                      Download .json
                    </button>
                  </div>
                </article>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  )
}

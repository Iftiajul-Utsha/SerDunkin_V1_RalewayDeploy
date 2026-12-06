import { useEffect, useState } from 'react'
import { api } from '../../api'
import { useApp } from '../../state/AppContext'
import type { RouterOverview } from '../../types'
import { Section, Segmented, Toggle } from './common'

const fmt = (n: number) => n.toLocaleString()
const BUDGETS = [
  { id: '100000', label: '100k' },
  { id: '300000', label: '300k' },
  { id: '1000000', label: '1M' },
  { id: '0', label: 'No limit' },
]
const TIER: Record<string, string> = { fast: 'Fast', balanced: 'Balanced', strong: 'Strong' }

export function TasksSection({
  settings,
  save,
}: {
  settings: Record<string, string>
  save: (patch: Record<string, string>, message?: string) => Promise<void>
}) {
  const { toast } = useApp()
  const [data, setData] = useState<RouterOverview | null>(null)

  const load = () => api.routerOverview().then(setData).catch((e) => toast((e as Error).message, 'error'))
  useEffect(() => {
    void load()
  }, [settings])

  if (!data) return <p className="muted">Loading…</p>

  const excluded = (settings.excluded_models || '').split(',').filter(Boolean)
  const toggleModel = (id: string, on: boolean) => {
    const next = on ? excluded.filter((x) => x !== id) : [...new Set([...excluded, id])]
    if (!on && data.models.filter((m) => m.usable && !next.includes(m.id)).length === 0) {
      toast('Keep at least one model in rotation.', 'error')
      return
    }
    void save({ excluded_models: next.join(',') }, on ? 'Model back in rotation' : 'Model taken out of rotation')
  }
  const groups = new Map<string, typeof data.models>()
  data.models.forEach((m) => groups.set(m.provider_name, [...(groups.get(m.provider_name) ?? []), m]))
  const u = data.usage
  const pct = u.budget ? Math.min(100, u.pct ?? 0) : 0
  const allAuto = data.tasks.every((t) => t.value === 'auto')

  return (
    <>
      <Section
        title="Token use"
        description="Estimated tokens (about 4 characters each) spent today across all providers. Providers count slightly differently, so treat it as a guide."
      >
        <div className="usage-meter" data-level={pct >= 100 ? 'over' : pct >= 80 ? 'high' : 'ok'}>
          <div className="usage-meter-top">
            <strong>{fmt(u.used)}</strong>
            <span className="muted">{u.budget ? `of ${fmt(u.budget)} today (${u.pct}%)` : 'today, no limit set'}</span>
            <span className="muted usage-week">Last 7 days: {fmt(u.week)}</span>
          </div>
          <div className="bar" aria-hidden="true">
            <i style={{ width: `${pct}%` }} />
          </div>
        </div>
        {u.by_model.length > 0 && (
          <table>
            <thead>
              <tr>
                <th>Model (today)</th>
                <th>Calls</th>
                <th>Tokens</th>
              </tr>
            </thead>
            <tbody>
              {u.by_model.map((m) => (
                <tr key={m.model}>
                  <td>{m.model.replace(/^custom:[^:]+:/, '')}</td>
                  <td>{m.calls}</td>
                  <td>{fmt(m.prompt + m.completion)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Section>

      <Section title="Limits" description="Keep spending down. Optional background jobs are always the first to stop.">
        <div className="pref-grid">
          <span className="pref-label">Daily limit</span>
          <Segmented
            label="Daily token limit"
            value={BUDGETS.some((b) => b.id === settings.daily_token_budget) ? settings.daily_token_budget : '300000'}
            options={BUDGETS}
            onChange={(v) => void save({ daily_token_budget: v }, 'Limit saved')}
          />
          <span className="pref-label">When reached</span>
          <Segmented
            label="What to stop at the limit"
            value={settings.budget_action || 'background'}
            options={[
              { id: 'background', label: 'Stop background jobs' },
              { id: 'all', label: 'Stop everything' },
            ]}
            onChange={(v) => void save({ budget_action: v }, 'Saved')}
          />
          <span className="pref-label">Longest reply</span>
          <Segmented
            label="Maximum reply length in tokens"
            value={settings.max_reply_tokens || '1200'}
            options={[
              { id: '600', label: 'Short (600)' },
              { id: '1200', label: 'Normal (1,200)' },
              { id: '2000', label: 'Long (2,000)' },
            ]}
            onChange={(v) => void save({ max_reply_tokens: v }, 'Saved')}
          />
        </div>
        <Toggle
          checked={settings.token_saver === 'true'}
          onChange={(v) => void save({ token_saver: v ? 'true' : 'false' }, v ? 'Token saver on' : 'Token saver off')}
          title="Token saver"
          description="Sends less history and memory, shortens replies by 40% and skips optional background jobs (summaries, memory suggestions)."
        />
      </Section>

      <Section
        title="How messages are read"
        description="Every message you send is interpreted with a fixed, compact structure at no extra model cost."
      >
        <Toggle
          checked={settings.structured_prompts !== 'false'}
          onChange={(v) => void save({ structured_prompts: v ? 'true' : 'false' }, 'Saved')}
          title="Structured prompt reading"
          description="The assistant works out your goal, context, constraints (length, format, language) and the kind of request, makes a stated assumption or asks ONE question when it is ambiguous, treats pasted posts as data, and answers first, then reasons."
        />
      </Section>

      <Section
        title="Models in rotation"
        description="In Auto, each task goes to the best-suited model that is least busy right now, with the next suitable one as a fallback. Turn a model off to keep it out of Auto."
      >
        {[...groups.entries()].map(([provider, list]) => (
          <div key={provider} className="rotation-group">
            <h4>{provider}</h4>
            <ul className="rotation-list">
              {list.map((m) => (
                <li key={m.id}>
                  <Toggle
                    checked={m.usable && !m.excluded}
                    onChange={(v) => toggleModel(m.id, v)}
                    title={m.label}
                    description={
                      !m.usable
                        ? 'No working key right now'
                        : `Speed ${'●'.repeat(m.speed)}${'○'.repeat(3 - m.speed)}  Strength ${'●'.repeat(m.strength)}${'○'.repeat(3 - m.strength)}${m.vision ? '  Image model' : ''}${m.recent_calls ? `  ${m.recent_calls} calls in the last 10 min` : ''}`
                    }
                  />
                </li>
              ))}
            </ul>
          </div>
        ))}
      </Section>

      <Section
        title="Task models"
        description="Each kind of work can use its own model. Auto spreads work across all models in rotation. Choosing a specific model always uses that one and never swaps it."
        actions={
          !allAuto && (
            <button
              type="button"
              onClick={() => void save(Object.fromEntries(data.tasks.map((t) => [`task_${t.id}`, 'auto'])), 'All tasks set to Auto')}
            >
              Reset all to Auto
            </button>
          )
        }
      >
        <ul className="task-list">
          {data.tasks.map((t) => (
            <li key={t.id} className="task-row">
              <div className="task-info">
                <strong>{t.label}</strong>
                <small>{t.description}</small>
              </div>
              <span className="tier" data-tier={t.tier}>
                {TIER[t.tier]}
              </span>
              <label className="task-select">
                <span className="sr-only">Model for {t.label}</span>
                <select
                  value={t.value.replace(/^prefer:/, '')}
                  onChange={(e) => {
                    const v = e.target.value
                    // A newly picked model keeps a backup unless the user turned it off.
                    const keepBackup = !(t.value !== 'auto' && t.value !== 'default' && !t.value.startsWith('prefer:'))
                    void save({ [`task_${t.id}`]: v === 'auto' || v === 'default' || !keepBackup ? v : `prefer:${v}` }, `${t.label} updated`)
                  }}
                >
                  <option value="auto">Auto{t.next_model && t.value === 'auto' ? ` (next: ${t.next_model})` : ''}</option>
                  <option value="default">Same as the default model</option>
                  {[...groups.entries()].map(([provider, list]) => (
                    <optgroup key={provider} label={provider}>
                      {list
                        .filter((m) => m.usable || t.value.replace(/^prefer:/, '') === m.id)
                        .map((m) => (
                          <option key={m.id} value={m.id}>
                            {m.label}
                          </option>
                        ))}
                    </optgroup>
                  ))}
                </select>
              </label>
              {t.value !== 'auto' && t.value !== 'default' && (
                <label className="mini-switch task-backup" title="If this model is busy, out of quota or down, use the next suitable model instead (you get a notice).">
                  <input
                    type="checkbox"
                    checked={t.value.startsWith('prefer:')}
                    onChange={(e) => {
                      const id = t.value.replace(/^prefer:/, '')
                      void save({ [`task_${t.id}`]: e.target.checked ? `prefer:${id}` : id }, e.target.checked ? 'Backup on' : 'Backup off: this task uses only that model')
                    }}
                  />
                  <span>Backup</span>
                </label>
              )}
            </li>
          ))}
        </ul>
      </Section>
    </>
  )
}

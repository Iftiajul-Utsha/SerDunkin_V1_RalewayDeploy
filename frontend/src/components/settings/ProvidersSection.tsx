import { useEffect, useMemo, useState, type FormEvent } from 'react'
import { api } from '../../api'
import { useApp } from '../../state/AppContext'
import type { ModelInfo, ProviderKey, ProviderPreset, ProvidersOverview } from '../../types'
import { Icon } from '../ui'
import { Section } from './common'

function clock(iso: string | null): string {
  if (!iso) return ''
  return new Date(iso).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })
}

function statusOf(k: ProviderKey): { text: string; tone: 'ok' | 'idle' | 'warn' | 'bad' } {
  if (k.paused_until) {
    return {
      text: `${k.status === 'invalid' ? 'Rejected' : 'Paused'}, retried at ${clock(k.paused_until)}`,
      tone: k.status === 'invalid' ? 'bad' : 'warn',
    }
  }
  if (k.status === 'ok') return { text: 'Working', tone: 'ok' }
  if (k.status === 'invalid') return { text: 'Rejected', tone: 'bad' }
  return { text: 'Not tested', tone: 'idle' }
}

function groupModels(models: ModelInfo[]): Array<[string, ModelInfo[]]> {
  const map = new Map<string, ModelInfo[]>()
  for (const m of models) map.set(m.provider_name || m.provider, [...(map.get(m.provider_name || m.provider) ?? []), m])
  return [...map.entries()]
}

interface CardProps {
  pid: string
  name: string
  subtitle: string
  keyUrl?: string
  keys: ProviderKey[]
  needsKey: boolean
  envVar?: string
  reload: () => Promise<void>
  children?: React.ReactNode
  onRemove?: () => void
}

function ProviderCard({ pid, name, subtitle, keyUrl, keys, needsKey, envVar, reload, children, onRemove }: CardProps) {
  const { toast } = useApp()
  const [newKey, setNewKey] = useState('')
  const [label, setLabel] = useState('')
  const [busy, setBusy] = useState<string | null>(null)
  const [confirmId, setConfirmId] = useState<string | null>(null)
  const working = keys.filter((k) => !k.paused_until && k.status !== 'invalid').length

  const run = async (id: string, fn: () => Promise<unknown>, done?: string) => {
    setBusy(id)
    try {
      await fn()
      await reload()
      if (done) toast(done)
    } catch (e) {
      toast((e as Error).message, 'error')
    } finally {
      setBusy(null)
    }
  }

  const add = (e: FormEvent) => {
    e.preventDefault()
    if (!newKey.trim()) return
    void run('add', async () => {
      await api.addProviderKey(pid, newKey.trim(), label.trim() || `Key ${keys.length + 1}`)
      setNewKey('')
      setLabel('')
    }, 'Key saved. Test it to confirm it works.')
  }

  const test = (k: ProviderKey) =>
    run(k.id, async () => {
      const r = await api.testProviderKey(k.id)
      toast(r.ok ? `${k.label} works (${Math.round(r.ms ?? 0)} ms).` : r.error || 'The key did not work.', r.ok ? 'info' : 'error')
    })

  return (
    <article className="provider glass-inset reveal">
      <header className="provider-head">
        <div>
          <h4>{name}</h4>
          <p>{subtitle}</p>
        </div>
        <span className="provider-health" data-tone={!needsKey ? 'ok' : keys.length === 0 ? 'bad' : working ? 'ok' : 'warn'}>
          {!needsKey ? 'No key needed' : keys.length === 0 ? 'No key' : `${working} of ${keys.length} key${keys.length === 1 ? '' : 's'} ready`}
        </span>
        {keyUrl && (
          <a className="link-button" href={keyUrl} target="_blank" rel="noreferrer noopener">
            Get a key
          </a>
        )}
        {onRemove && (
          <button type="button" className="icon-button" onClick={onRemove} aria-label={`Remove ${name}`} title="Remove provider">
            <Icon name="trash" size={15} />
          </button>
        )}
      </header>

      {keys.length > 0 && (
        <ol className="key-list" aria-label={`${name} keys, in the order they are tried`}>
          {keys.map((k, i) => {
            const st = statusOf(k)
            return (
              <li key={k.id} className="key-row">
                <span className="key-order">{i + 1}</span>
                <div className="key-main">
                  <strong>{k.label}</strong>
                  <code>{k.source === 'env' ? `${envVar ?? '.env'} · ${k.masked}` : k.masked}</code>
                  {k.last_error && <small className="key-error" title={k.last_error}>{k.last_error}</small>}
                </div>
                <span className="key-status" data-tone={st.tone}>
                  {st.text}
                </span>
                <div className="key-actions">
                  <button type="button" onClick={() => void test(k)} disabled={busy === k.id}>
                    {busy === k.id ? 'Testing…' : 'Test'}
                  </button>
                  {(k.paused_until || k.status === 'invalid') && (
                    <button type="button" onClick={() => void run(k.id, () => api.updateProviderKey(k.id, { reset: true }), 'Key will be tried again')}>
                      Retry now
                    </button>
                  )}
                  {k.source === 'saved' && (
                    <>
                      <button
                        type="button"
                        className="icon-button"
                        disabled={i === 0 || keys[i - 1].source === 'env'}
                        onClick={() => void run(k.id, () => api.updateProviderKey(k.id, { move: -1 }))}
                        aria-label={`Try ${k.label} earlier`}
                        title="Try earlier"
                      >
                        <Icon name="arrowUp" size={15} />
                      </button>
                      <button
                        type="button"
                        className="icon-button"
                        disabled={i === keys.length - 1}
                        onClick={() => void run(k.id, () => api.updateProviderKey(k.id, { move: 1 }))}
                        aria-label={`Try ${k.label} later`}
                        title="Try later"
                      >
                        <Icon name="arrowDown" size={15} />
                      </button>
                    </>
                  )}
                  {confirmId === k.id ? (
                    <span className="confirm-inline" role="group" aria-label={`Remove ${k.label}?`}>
                      <span>{k.source === 'env' ? 'Also removes it from .env.' : 'Remove?'}</span>
                      <button
                        type="button"
                        className="btn-danger"
                        onClick={() => {
                          setConfirmId(null)
                          void run(k.id, () => api.deleteProviderKey(k.id), 'Key removed')
                        }}
                      >
                        Yes, remove
                      </button>
                      <button type="button" onClick={() => setConfirmId(null)}>
                        Keep
                      </button>
                    </span>
                  ) : (
                    <button
                      type="button"
                      className="icon-button"
                      onClick={() => setConfirmId(k.id)}
                      aria-label={`Remove ${k.label}`}
                      title="Remove key"
                    >
                      <Icon name="trash" size={15} />
                    </button>
                  )}
                </div>
              </li>
            )
          })}
        </ol>
      )}

      {needsKey && (
        <form className="key-add" onSubmit={add}>
          <Icon name="key" size={16} />
          <input
            type="password"
            autoComplete="new-password"
            placeholder={keys.length ? 'Paste a backup key' : 'Paste an API key'}
            aria-label={`New ${name} API key`}
            value={newKey}
            onChange={(e) => setNewKey(e.target.value)}
          />
          <input
            type="text"
            className="key-label-input"
            placeholder="Name (optional)"
            aria-label="Key name"
            value={label}
            onChange={(e) => setLabel(e.target.value)}
          />
          <button type="submit" disabled={!newKey.trim() || busy === 'add'}>
            Add key
          </button>
        </form>
      )}
      {children}
    </article>
  )
}

function ModelEditor({ pid, name, models, reload }: { pid: string; name: string; models: string[]; reload: () => Promise<void> }) {
  const { toast } = useApp()
  const [value, setValue] = useState('')
  const [remote, setRemote] = useState<string[]>([])
  const [loading, setLoading] = useState(false)
  const [loaded, setLoaded] = useState(false)
  const [error, setError] = useState('')
  const [query, setQuery] = useState('')
  const [onlyFree, setOnlyFree] = useState(true)
  const [showAll, setShowAll] = useState(false)

  const setModels = async (next: string[]) => {
    try {
      await api.updateCustomProvider(pid, { models: next })
      await reload()
    } catch (e) {
      toast((e as Error).message, 'error')
    }
  }

  const load = async () => {
    setLoading(true)
    setError('')
    try {
      setRemote((await api.remoteModels(pid)).models)
      setLoaded(true)
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setLoading(false)
    }
  }

  // Fetch the provider's catalogue as soon as the editor appears, so suggestions are just there.
  useEffect(() => {
    void load()
  }, [pid])

  const q = query.trim().toLowerCase()
  const pool = remote.filter((m) => (!onlyFree || m.endsWith(':free')) && (!q || m.toLowerCase().includes(q)))
  const hasFreeTag = remote.some((m) => m.endsWith(':free'))
  const shown = showAll ? pool : pool.slice(0, 24)
  const toggle = (m: string) => void setModels(models.includes(m) ? models.filter((x) => x !== m) : [...models, m])

  return (
    <div className="model-editor">
      <span className="pref-label">Models you use</span>
      <ul className="chip-list">
        {models.length === 0 && <li className="muted">None yet. Pick some from the suggestions below.</li>}
        {models.map((m) => (
          <li key={m} className="chip">
            {m}
            <button type="button" aria-label={`Remove ${m}`} onClick={() => toggle(m)}>
              <Icon name="close" size={12} />
            </button>
          </li>
        ))}
      </ul>

      <div className="free-models">
        <div className="free-head">
          <small className="muted">
            {loading && !loaded
              ? `Loading ${name} models…`
              : error
                ? `Couldn't load the ${name} model list.`
                : `${onlyFree && hasFreeTag ? 'Free' : 'Available'} models from ${name} (${pool.length}). Click one to add it, click again to remove it.`}
          </small>
          {hasFreeTag && (
            <label className="mini-switch">
              <input type="checkbox" checked={onlyFree} onChange={(e) => setOnlyFree(e.target.checked)} />
              <span>Free only</span>
            </label>
          )}
        </div>
        {error && (
          <p className="muted">
            {error} <button type="button" className="link-button" onClick={() => void load()}>Try again</button>
          </p>
        )}
        {loaded && remote.length > 8 && (
          <input
            type="search"
            className="model-search"
            placeholder="Filter the list (optional)"
            aria-label={`Filter ${name} models`}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        )}
        <div className="chip-list pick-list" role="group" aria-label={`${name} model suggestions`}>
          {shown.map((m) => {
            const on = models.includes(m)
            return (
              <button key={m} type="button" className={`chip chip-add${on ? ' is-on' : ''}`} aria-pressed={on} onClick={() => toggle(m)}>
                <Icon name={on ? 'check' : 'plus'} size={12} /> {m.replace(/:free$/, '')}
              </button>
            )
          })}
          {loaded && pool.length === 0 && <span className="muted">Nothing matches.</span>}
        </div>
        {pool.length > 24 && (
          <button type="button" className="link-button" onClick={() => setShowAll((v) => !v)}>
            {showAll ? 'Show fewer' : `Show all ${pool.length}`}
          </button>
        )}
      </div>

      <details className="advanced">
        <summary>Add a model by its ID instead</summary>
        <form
          className="key-add"
          onSubmit={(e) => {
            e.preventDefault()
            if (value.trim() && !models.includes(value.trim())) void setModels([...models, value.trim()])
            setValue('')
          }}
        >
          <input placeholder="e.g. meta-llama/llama-3.3-70b-instruct" aria-label={`Add a ${name} model by ID`} value={value} onChange={(e) => setValue(e.target.value)} />
          <button type="submit" disabled={!value.trim()}>
            Add model
          </button>
        </form>
      </details>
    </div>
  )
}

function AddProvider({ presets, existing, onCreated }: { presets: ProviderPreset[]; existing: string[]; onCreated: () => Promise<void> }) {
  const { toast } = useApp()
  const [form, setForm] = useState<{ name: string; base_url: string; key: string; needs_key: boolean; key_url?: string } | null>(null)

  const create = async (e: FormEvent) => {
    e.preventDefault()
    if (!form) return
    try {
      await api.createCustomProvider({ name: form.name.trim(), base_url: form.base_url.trim(), needs_key: form.needs_key, key: form.key.trim() || undefined })
      setForm(null)
      await onCreated()
      toast(`${form.name} added. Now add the models you want to use.`)
    } catch (err) {
      toast((err as Error).message, 'error')
    }
  }

  if (form) {
    return (
      <form className="glass-inset add-provider-form" onSubmit={create} data-escape-local>
        <h4>Add {form.name || 'a provider'}</h4>
        <div className="field-row">
          <label className="field">
            <span>Name</span>
            <input required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
          </label>
          <label className="field">
            <span>API base URL (OpenAI-compatible)</span>
            <input required value={form.base_url} onChange={(e) => setForm({ ...form, base_url: e.target.value })} placeholder="https://…/v1" />
          </label>
        </div>
        <label className="switch">
          <input type="checkbox" checked={form.needs_key} onChange={(e) => setForm({ ...form, needs_key: e.target.checked })} />
          <span>
            <strong>Needs an API key</strong>
            <small>Turn off for local servers like Ollama or LM Studio.</small>
          </span>
        </label>
        {form.needs_key && (
          <label className="field">
            <span>
              API key{' '}
              {form.key_url && (
                <a href={form.key_url} target="_blank" rel="noreferrer noopener">
                  (get one)
                </a>
              )}
            </span>
            <input type="password" autoComplete="new-password" value={form.key} onChange={(e) => setForm({ ...form, key: e.target.value })} placeholder="You can add more keys later" />
          </label>
        )}
        <div className="row-actions">
          <button type="submit" className="btn-primary" disabled={!form.name.trim() || !form.base_url.trim()}>
            Add provider
          </button>
          <button type="button" onClick={() => setForm(null)}>
            Cancel
          </button>
        </div>
      </form>
    )
  }

  return (
    <div className="templates">
      <h4>Add another provider</h4>
      <div className="template-grid">
        {presets
          .filter((p) => !existing.includes(p.name))
          .map((p) => (
            <button
              key={p.id}
              type="button"
              className="template"
              onClick={() => setForm({ name: p.name, base_url: p.base_url, key: '', needs_key: p.needs_key, key_url: p.key_url })}
            >
              <Icon name="bolt" size={16} />
              <strong>{p.name}</strong>
              <small>{p.hint}</small>
            </button>
          ))}
        <button type="button" className="template" onClick={() => setForm({ name: '', base_url: '', key: '', needs_key: true })}>
          <Icon name="plus" size={16} />
          <strong>Other service</strong>
          <small>Any OpenAI-compatible API</small>
        </button>
      </div>
    </div>
  )
}

export function ProvidersSection({
  settings,
  save,
}: {
  settings: Record<string, string>
  save: (patch: Record<string, string>, message?: string) => Promise<void>
}) {
  const { toast, confirm } = useApp()
  const [data, setData] = useState<ProvidersOverview | null>(null)
  const [model, setModel] = useState(settings.chat_model || '')

  const reload = async () => {
    try {
      setData(await api.providers())
    } catch (e) {
      toast((e as Error).message, 'error')
    }
  }
  useEffect(() => {
    void reload()
  }, [])
  useEffect(() => setModel(settings.chat_model || ''), [settings.chat_model])

  const groups = useMemo(() => groupModels(data?.models ?? []), [data])

  if (!data) return <p className="muted">Loading providers…</p>

  return (
    <>
      <Section title="Default model" description="Used for new conversations and for background work like reports and summaries.">
        <div className="inline-form">
          <select value={model} onChange={(e) => setModel(e.target.value)} aria-label="Default model">
            <option value="auto">Auto: best model for each task</option>
            {groups.map(([g, list]) => (
              <optgroup key={g} label={g}>
                {list.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.label}
                  </option>
                ))}
              </optgroup>
            ))}
          </select>
          <button type="button" className="btn-primary" disabled={!model || model === settings.chat_model} onClick={() => void save({ chat_model: model }, 'Default model saved')}>
            Save
          </button>
        </div>
      </Section>

      <Section
        title="AI providers and keys"
        description={
          <>
            Add several keys to a provider and DUNK tries them in order. When one hits a rate limit or runs out of
            quota, it switches to the next one by itself and retries the paused key later. Keys stay on this computer
            and are never shown in full or included in backups.
          </>
        }
      >
        {data.builtin.map((p) => (
          <ProviderCard
            key={p.id}
            pid={p.id}
            name={p.name}
            subtitle={p.id === 'gemini' ? 'Text chat and voice conversations' : 'Nemotron text models'}
            keyUrl={p.key_url}
            keys={p.keys}
            envVar={p.env_var}
            needsKey
            reload={reload}
          />
        ))}
        {data.custom.map((p) => (
          <ProviderCard
            key={p.id}
            pid={p.id}
            name={p.name}
            subtitle={p.base_url}
            keys={p.keys}
            needsKey={p.needs_key}
            reload={reload}
            onRemove={async () => {
              if (!(await confirm(`Remove ${p.name}, its keys and models?`, 'Remove provider'))) return
              void api
                .deleteCustomProvider(p.id)
                .then(reload)
                .then(() => toast(`${p.name} removed`))
                .catch((e) => toast((e as Error).message, 'error'))
            }}
          >
            <ModelEditor pid={p.id} name={p.name} models={p.models} reload={reload} />
          </ProviderCard>
        ))}
        <AddProvider presets={data.presets} existing={data.custom.map((c) => c.name)} onCreated={reload} />
      </Section>
    </>
  )
}

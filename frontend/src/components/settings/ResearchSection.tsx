import { useState, type FormEvent } from 'react'
import { api } from '../../api'
import { useApp } from '../../state/AppContext'
import { Section, Segmented, Toggle } from './common'

const DATABASES = [
  { id: 'openalex', label: 'OpenAlex', hint: 'Broad: 250M+ works across all fields' },
  { id: 'pubmed', label: 'PubMed', hint: 'Medicine, health and life sciences' },
  { id: 'crossref', label: 'Crossref', hint: 'Journal articles from publishers' },
  { id: 'arxiv', label: 'arXiv', hint: 'Physics, maths, CS (preprints, not peer reviewed)' },
]

type Result = { title: string; year: string; source: string; peer_reviewed: boolean; citation: string; url: string | null }

export function ResearchSection({
  settings,
  save,
}: {
  settings: Record<string, string>
  save: (patch: Record<string, string>, message?: string) => Promise<void>
}) {
  const { toast } = useApp()
  const [q, setQ] = useState('')
  const [results, setResults] = useState<Result[] | null>(null)
  const [busy, setBusy] = useState(false)

  const on = settings.research_scholarly !== 'false'
  const active = (settings.research_sources || 'openalex,crossref,arxiv,pubmed').split(',').filter(Boolean)

  const toggleDb = (id: string) => {
    const next = active.includes(id) ? active.filter((x) => x !== id) : [...active, id]
    if (next.length === 0) {
      toast('Keep at least one database on.', 'error')
      return
    }
    void save({ research_sources: next.join(',') }, 'Databases saved')
  }

  const trySearch = async (e: FormEvent) => {
    e.preventDefault()
    if (q.trim().length < 3) return
    setBusy(true)
    try {
      setResults((await api.searchScholarly(q.trim())).results)
    } catch (err) {
      toast((err as Error).message, 'error')
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <Section
        title="Scholarly sources"
        description="In Research mode, DUNK searches scholarly databases first and may only cite what it finds there. Each paper is saved on the topic with its DOI link, so you can check it yourself."
      >
        <Toggle
          checked={on}
          onChange={(v) => void save({ research_scholarly: v ? 'true' : 'false' }, v ? 'Scholarly search on' : 'Scholarly search off')}
          title="Search scholarly databases for research"
          description="Sends only a short search phrase to the databases below. Nothing else from your chats leaves this computer."
        />
        <div className={on ? '' : 'is-off'}>
          <div className="pref-grid">
            <span className="pref-label">Evidence</span>
            <Segmented
              label="How strict to be about evidence"
              value={settings.research_strictness || 'scholarly_only'}
              options={[
                { id: 'scholarly_only', label: 'Scholarly only' },
                { id: 'prefer', label: 'Prefer scholarly' },
              ]}
              onChange={(v) => void save({ research_strictness: v }, 'Saved')}
            />
            <span className="pref-label">Sources per question</span>
            <Segmented
              label="Number of papers"
              value={settings.research_max_sources || '6'}
              options={['3', '6', '10'].map((n) => ({ id: n, label: n }))}
              onChange={(v) => void save({ research_max_sources: v }, 'Saved')}
            />
          </div>
          <p className="muted small-note">
            “Scholarly only” treats reels, posts, blogs and news as claims to check, never as evidence. “Prefer scholarly” also allows
            well-established general knowledge, clearly labelled unverified.
          </p>
          <ul className="db-list">
            {DATABASES.map((d) => (
              <li key={d.id}>
                <Toggle checked={active.includes(d.id)} onChange={() => toggleDb(d.id)} title={d.label} description={d.hint} />
              </li>
            ))}
          </ul>
        </div>
      </Section>

      <Section title="Reports" description="How research reports are written. Your Personalize settings and Skills also apply.">
        <div className="pref-grid">
          <span className="pref-label">Length</span>
          <Segmented
            label="Report length"
            value={settings.report_length || 'standard'}
            options={[
              { id: 'brief', label: 'Brief (~250 words)' },
              { id: 'standard', label: 'Standard (~450)' },
              { id: 'deep', label: 'Deep (~900)' },
            ]}
            onChange={(v) => void save({ report_length: v }, 'Saved')}
          />
          <span className="pref-label">Citations</span>
          <Segmented
            label="Citation style"
            value={settings.citation_style || 'numbered'}
            options={[
              { id: 'numbered', label: 'Numbered [1]' },
              { id: 'author_year', label: 'Author, year' },
            ]}
            onChange={(v) => void save({ citation_style: v }, 'Saved')}
          />
        </div>
      </Section>

      <Section title="Try a search" description="See what the databases return for a topic, with your current settings. Nothing is saved.">
        <form className="inline-form" onSubmit={trySearch}>
          <input
            type="text"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="e.g. cold water immersion dopamine"
            aria-label="Topic to search"
          />
          <button type="submit" className="btn-primary" disabled={busy || q.trim().length < 3}>
            {busy ? 'Searching…' : 'Search'}
          </button>
        </form>
        {results && (
          <ol className="paper-list">
            {results.length === 0 && <li className="muted">No results. Try different words or turn on more databases.</li>}
            {results.map((r, i) => (
              <li key={i}>
                <span>{r.citation}</span>
                <small>
                  {r.source}
                  {r.peer_reviewed ? '' : ' · preprint'}
                </small>
              </li>
            ))}
          </ol>
        )}
      </Section>
    </>
  )
}

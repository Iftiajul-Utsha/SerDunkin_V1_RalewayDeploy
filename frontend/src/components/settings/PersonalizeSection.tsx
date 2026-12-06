import { useEffect, useState } from 'react'
import { Section, Segmented } from './common'

const TONES = [
  { id: 'balanced', label: 'Balanced' },
  { id: 'friendly', label: 'Friendly' },
  { id: 'professional', label: 'Professional' },
  { id: 'direct', label: 'Direct' },
  { id: 'playful', label: 'Playful' },
]
const LENGTHS = [
  { id: 'short', label: 'Short' },
  { id: 'balanced', label: 'Balanced' },
  { id: 'detailed', label: 'Detailed' },
]
const FORMATS = [
  { id: 'auto', label: 'Whatever fits' },
  { id: 'prose', label: 'Paragraphs' },
  { id: 'structured', label: 'Headings & bullets' },
]

const TEXT_KEYS = ['pref_name', 'pref_language', 'about_me', 'response_instructions', 'persona'] as const

export function PersonalizeSection({
  settings,
  save,
}: {
  settings: Record<string, string>
  save: (patch: Record<string, string>, message?: string) => Promise<void>
}) {
  const [draft, setDraft] = useState<Record<string, string>>(settings)
  useEffect(() => setDraft(settings), [settings])

  const dirty = TEXT_KEYS.some((k) => (draft[k] ?? '') !== (settings[k] ?? ''))
  const set = (k: string) => (v: string) => setDraft((d) => ({ ...d, [k]: v }))

  return (
    <>
      <Section
        title="Response style"
        description="Applies to every conversation. Changes save straight away and take effect on the next message."
      >
        <div className="pref-grid">
          <span className="pref-label">Tone</span>
          <Segmented options={TONES} value={settings.pref_tone || 'balanced'} onChange={(v) => void save({ pref_tone: v }, 'Tone saved')} label="Tone" />
          <span className="pref-label">Length</span>
          <Segmented options={LENGTHS} value={settings.pref_length || 'balanced'} onChange={(v) => void save({ pref_length: v }, 'Length saved')} label="Length" />
          <span className="pref-label">Format</span>
          <Segmented options={FORMATS} value={settings.pref_format || 'auto'} onChange={(v) => void save({ pref_format: v }, 'Format saved')} label="Format" />
        </div>
      </Section>

      <Section title="About you" description="Tell DUNK what it should always keep in mind. Written in your words, sent with every message.">
        <div className="field-row">
          <label className="field">
            <span>What should it call you?</span>
            <input value={draft.pref_name || ''} onChange={(e) => set('pref_name')(e.target.value)} placeholder="Your name or nickname" />
          </label>
          <label className="field">
            <span>Reply language</span>
            <input value={draft.pref_language || ''} onChange={(e) => set('pref_language')(e.target.value)} placeholder="Same as my message" />
          </label>
        </div>
        <label className="field">
          <span>What should DUNK know about you?</span>
          <textarea
            rows={4}
            value={draft.about_me || ''}
            onChange={(e) => set('about_me')(e.target.value)}
            placeholder="e.g. I'm a CS student in Dhaka, building a personal AI assistant. I learn best from examples."
          />
        </label>
        <label className="field">
          <span>How should it respond?</span>
          <textarea
            rows={4}
            value={draft.response_instructions || ''}
            onChange={(e) => set('response_instructions')(e.target.value)}
            placeholder="e.g. Lead with the answer. Use metric units. Point out when I might be wrong."
          />
        </label>
        <details className="advanced">
          <summary>Base personality (advanced)</summary>
          <label className="field">
            <span>Sent first in every conversation</span>
            <textarea rows={3} value={draft.persona || ''} onChange={(e) => set('persona')(e.target.value)} />
          </label>
        </details>
        <div className="row-actions sticky-actions" data-dirty={String(dirty)}>
          <button
            type="button"
            className="btn-primary"
            disabled={!dirty}
            onClick={() => void save(Object.fromEntries(TEXT_KEYS.map((k) => [k, draft[k] ?? ''])), 'Saved')}
          >
            Save changes
          </button>
          {dirty && (
            <button type="button" onClick={() => setDraft(settings)}>
              Discard
            </button>
          )}
        </div>
      </Section>
    </>
  )
}

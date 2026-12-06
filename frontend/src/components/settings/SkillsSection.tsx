import { useEffect, useState, type FormEvent } from 'react'
import { api } from '../../api'
import { useApp } from '../../state/AppContext'
import type { ChatMode, Skill } from '../../types'
import { CHAT_MODES, EmptyState, Icon } from '../ui'
import { Section } from './common'

type Draft = { id?: string; name: string; instructions: string; trigger: Skill['trigger']; modes: ChatMode[]; keywords: string }

const EMPTY: Draft = { name: '', instructions: '', trigger: 'always', modes: [], keywords: '' }

const TEMPLATES: Array<Omit<Draft, 'id'> & { blurb: string }> = [
  {
    name: 'Straight to the point',
    blurb: 'Answer first, no filler',
    instructions: 'Start with the direct answer in one sentence. Then add only the details that change what I should do. No preamble, no recap at the end.',
    trigger: 'always', modes: [], keywords: '',
  },
  {
    name: 'Scholarly sources only',
    blurb: 'Peer-reviewed evidence, no hearsay',
    instructions: 'For any factual or health claim, rely only on peer-reviewed papers or official guidelines. Say when a claim comes from social media, a blog or news and treat it as unverified. Prefer systematic reviews and meta-analyses over single studies, and note sample size and study type.',
    trigger: 'modes', modes: ['research'], keywords: '',
  },
  {
    name: 'Show your confidence',
    blurb: 'Say how sure it is',
    instructions: 'End each research answer with a one-line confidence rating (high, medium or low) and the single biggest reason it might be wrong.',
    trigger: 'modes', modes: ['research'], keywords: '',
  },
  {
    name: 'Plain-language summary',
    blurb: 'Explain findings simply',
    instructions: 'After technical findings, add a "In plain words" paragraph of 2-3 sentences with no jargon, as if explaining to a smart friend.',
    trigger: 'modes', modes: ['research'], keywords: '',
  },
  {
    name: 'Skeptical fact-checker',
    blurb: 'Test viral claims',
    instructions: 'When I paste a claim from a post, reel or article, split it into separate checkable statements, check each against the verified sources, and rate each as supported, partly supported, unsupported or contradicted.',
    trigger: 'keywords', modes: [], keywords: 'reel, viral, is it true, legit, claim, fact check',
  },
  {
    name: 'Research rigor',
    blurb: 'Separate facts from claims',
    instructions: 'Label each point as established, likely, or unverified. Say what evidence would settle open questions. Never invent sources.',
    trigger: 'modes', modes: ['research'], keywords: '',
  },
  {
    name: 'Study coach',
    blurb: 'Teach with questions',
    instructions: 'When I am learning something, explain with one concrete example, then ask me one short question to check my understanding.',
    trigger: 'keywords', modes: [], keywords: 'explain, learn, study, exam',
  },
  {
    name: 'Bangla replies',
    blurb: 'Answer in Bangla when asked',
    instructions: 'Reply in clear, natural Bangla. Keep technical terms in English in brackets the first time they appear.',
    trigger: 'keywords', modes: [], keywords: 'bangla, বাংলা',
  },
  {
    name: 'Planner',
    blurb: 'Realistic schedules',
    instructions: 'When planning, protect a 15-minute buffer between items, put deep work in the morning, and warn me if a day looks overloaded.',
    trigger: 'modes', modes: ['plan'], keywords: '',
  },
  {
    name: 'Code reviewer',
    blurb: 'Careful with code',
    instructions: 'For code questions: show the smallest working change, explain why it works, and point out edge cases and security issues.',
    trigger: 'keywords', modes: [], keywords: 'code, bug, error, python, react',
  },
]

function whenText(s: Skill): string {
  if (s.trigger === 'modes') {
    const names = s.modes.split(',').filter(Boolean).map((m) => CHAT_MODES.find((x) => x.id === m)?.label ?? m)
    return `In ${names.join(', ')}`
  }
  if (s.trigger === 'keywords') return `When a message mentions ${s.keywords.split(',').map((k) => `“${k.trim()}”`).join(', ')}`
  return 'Every message'
}

export function SkillsSection() {
  const { toast, confirm } = useApp()
  const [skills, setSkills] = useState<Skill[]>([])
  const [draft, setDraft] = useState<Draft | null>(null)

  const load = () => api.listSkills().then(setSkills).catch((e) => toast((e as Error).message, 'error'))
  useEffect(() => {
    void load()
  }, [])

  const save = async (e: FormEvent) => {
    e.preventDefault()
    if (!draft) return
    const body = { name: draft.name, instructions: draft.instructions, trigger: draft.trigger, modes: draft.modes, keywords: draft.keywords }
    try {
      if (draft.id) await api.updateSkill(draft.id, body)
      else await api.createSkill({ ...body, enabled: 1 })
      setDraft(null)
      await load()
      toast(draft.id ? 'Skill updated' : 'Skill added')
    } catch (err) {
      toast((err as Error).message, 'error')
    }
  }

  const toggle = async (s: Skill) => {
    try {
      await api.updateSkill(s.id, { enabled: s.enabled ? 0 : 1 })
      await load()
    } catch (err) {
      toast((err as Error).message, 'error')
    }
  }

  const remove = async (s: Skill) => {
    if (!await confirm(`Delete the skill "${s.name}"?`)) return
    try {
      await api.deleteSkill(s.id)
      await load()
    } catch (err) {
      toast((err as Error).message, 'error')
    }
  }

  const unused = TEMPLATES.filter((t) => !skills.some((s) => s.name === t.name))

  return (
    <Section
      title="Skills"
      description="Reusable instructions that shape how DUNK works. Turn them on for every message, for one kind of conversation, or only when certain words come up."
      actions={
        !draft && (
          <button type="button" className="btn-primary" onClick={() => setDraft({ ...EMPTY })}>
            <Icon name="plus" size={16} />
            New skill
          </button>
        )
      }
    >
      {draft && (
        <form className="skill-editor glass-inset" onSubmit={save} data-escape-local>
          <div className="field-row">
            <label className="field">
              <span>Name</span>
              <input autoFocus required value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} placeholder="e.g. Exam coach" />
            </label>
            <div className="field">
              <span>Use it</span>
              <div className="segmented" role="radiogroup" aria-label="When to use this skill">
                {(['always', 'modes', 'keywords'] as const).map((t) => (
                  <button key={t} type="button" role="radio" aria-checked={draft.trigger === t} onClick={() => setDraft({ ...draft, trigger: t })}>
                    {t === 'always' ? 'Always' : t === 'modes' ? 'In some modes' : 'On keywords'}
                  </button>
                ))}
              </div>
            </div>
          </div>
          {draft.trigger === 'modes' && (
            <div className="mode-switch" role="group" aria-label="Conversation types">
              {CHAT_MODES.map((m) => {
                const on = draft.modes.includes(m.id)
                return (
                  <button
                    key={m.id}
                    type="button"
                    className="mode-chip"
                    data-mode={m.id}
                    aria-pressed={on}
                    aria-checked={on}
                    onClick={() => setDraft({ ...draft, modes: on ? draft.modes.filter((x) => x !== m.id) : [...draft.modes, m.id] })}
                  >
                    <Icon name={m.icon} size={14} />
                    {m.label}
                  </button>
                )
              })}
            </div>
          )}
          {draft.trigger === 'keywords' && (
            <label className="field">
              <span>Words that switch it on (comma separated)</span>
              <input value={draft.keywords} onChange={(e) => setDraft({ ...draft, keywords: e.target.value })} placeholder="exam, revise, quiz" />
            </label>
          )}
          <label className="field">
            <span>Instructions</span>
            <textarea
              required
              rows={5}
              value={draft.instructions}
              onChange={(e) => setDraft({ ...draft, instructions: e.target.value })}
              placeholder="Write it like you'd brief a smart assistant: what to do, how, and what to avoid."
            />
          </label>
          <div className="row-actions">
            <button type="submit" className="btn-primary" disabled={!draft.name.trim() || !draft.instructions.trim()}>
              {draft.id ? 'Save skill' : 'Add skill'}
            </button>
            <button type="button" onClick={() => setDraft(null)}>
              Cancel
            </button>
          </div>
        </form>
      )}

      {skills.length === 0 && !draft ? (
        <EmptyState title="No skills yet">Start from a template below or write your own.</EmptyState>
      ) : (
        <ul className="skill-list">
          {skills.map((s) => (
            <li key={s.id} className="skill reveal" data-enabled={String(!!s.enabled)}>
              <label className="switch skill-switch" title={s.enabled ? 'Turn off' : 'Turn on'}>
                <input type="checkbox" checked={!!s.enabled} onChange={() => void toggle(s)} aria-label={`Use ${s.name}`} />
              </label>
              <div className="skill-body">
                <strong>{s.name}</strong>
                <small>{whenText(s)}</small>
                <p>{s.instructions}</p>
              </div>
              <div className="skill-actions">
                <button
                  type="button"
                  className="icon-button"
                  aria-label={`Edit ${s.name}`}
                  title="Edit"
                  onClick={() =>
                    setDraft({
                      id: s.id,
                      name: s.name,
                      instructions: s.instructions,
                      trigger: s.trigger,
                      modes: s.modes.split(',').filter(Boolean) as ChatMode[],
                      keywords: s.keywords,
                    })
                  }
                >
                  <Icon name="edit" size={15} />
                </button>
                <button type="button" className="icon-button" aria-label={`Delete ${s.name}`} title="Delete" onClick={() => void remove(s)}>
                  <Icon name="trash" size={15} />
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}

      {unused.length > 0 && (
        <div className="templates">
          <h4>Templates</h4>
          <div className="template-grid">
            {unused.map((t) => (
              <button key={t.name} type="button" className="template" onClick={() => setDraft({ ...t })}>
                <Icon name="wand" size={16} />
                <strong>{t.name}</strong>
                <small>{t.blurb}</small>
              </button>
            ))}
          </div>
        </div>
      )}
    </Section>
  )
}

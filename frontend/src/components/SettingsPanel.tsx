import { useState, type FormEvent } from 'react'
import { api } from '../api'
import { useApp } from '../state/AppContext'
import { PanelShell } from './PanelShell'
import { UsageReports } from './UsageReports'
import { Icon, type IconName } from './ui'
import { Section, Toggle } from './settings/common'
import { PersonalizeSection } from './settings/PersonalizeSection'
import { SkillsSection } from './settings/SkillsSection'
import { ProvidersSection } from './settings/ProvidersSection'
import { ResearchSection } from './settings/ResearchSection'
import { ModelLabSection } from './settings/ModelLabSection'
import { NotificationsSection } from './settings/NotificationsSection'
import { TasksSection } from './settings/TasksSection'

const SECTIONS: Array<{ id: string; label: string; hint: string; icon: IconName }> = [
  { id: 'personalize', label: 'Personalize', hint: 'Tone, length, about you', icon: 'user' },
  { id: 'skills', label: 'Skills', hint: 'Reusable instructions', icon: 'wand' },
  { id: 'research', label: 'Research', hint: 'Scholarly sources, reports', icon: 'research' },
  { id: 'tasks', label: 'Task models & tokens', hint: 'Who does what, token limits', icon: 'dashboard' },
  { id: 'notifications', label: 'Notifications', hint: 'Alerts, push, quiet hours', icon: 'bell' },
  { id: 'models', label: 'AI providers', hint: 'Models, keys, failover', icon: 'layers' },
  { id: 'lab', label: 'Model lab', hint: 'Speed, smarts, limits', icon: 'trophy' },
  { id: 'memory', label: 'Memory', hint: 'What gets remembered', icon: 'memory' },
  { id: 'voice', label: 'Voice', hint: 'Read replies aloud', icon: 'speaker' },
  { id: 'appearance', label: 'Motion & effects', hint: 'Animation and blur', icon: 'sun' },
  { id: 'security', label: 'Security', hint: 'Password and auto-lock', icon: 'lock' },
  { id: 'usage', label: 'Usage & reports', hint: 'Calls, speed, digests', icon: 'pie' },
  { id: 'data', label: 'Your data', hint: 'Backup and restore', icon: 'archive' },
]

const LEGACY: Record<string, string> = { general: 'personalize' }

export function SettingsPanel({ onClose }: { onClose: () => void }) {
  const { state, dispatch, toast, lockNow, refreshBootstrap, confirm } = useApp()
  const wanted = LEGACY[state.settingsSection] ?? state.settingsSection
  const section = SECTIONS.some((s) => s.id === wanted) ? wanted : 'personalize'
  const settings = state.settings
  const [autoLock, setAutoLock] = useState(settings.auto_lock_minutes || '0')
  const [curPw, setCurPw] = useState('')
  const [newPw, setNewPw] = useState('')

  const save = async (patch: Record<string, string>, message = 'Saved') => {
    try {
      dispatch({ type: 'SET_SETTINGS', settings: await api.putSettings(patch) })
      toast(message)
    } catch (e) {
      toast((e as Error).message, 'error')
    }
  }
  const toggle = (key: string) => (v: boolean) => void save({ [key]: v ? 'true' : 'false' })

  const changePassword = async (e: FormEvent) => {
    e.preventDefault()
    try {
      await api.changePassword(curPw, newPw)
      setCurPw('')
      setNewPw('')
      toast('Password changed. Other open windows were signed out.')
    } catch (err) {
      toast((err as Error).message, 'error')
    }
  }

  const exportAll = async () => {
    try {
      const blob = new Blob([JSON.stringify(await api.exportAll(), null, 2)], { type: 'application/json' })
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = `sir-dunkin-backup-${new Date().toISOString().slice(0, 10)}.json`
      a.click()
      window.setTimeout(() => URL.revokeObjectURL(url), 1000)
    } catch (e) {
      toast((e as Error).message, 'error')
    }
  }

  const importAll = async (file: File | undefined) => {
    if (!file) return
    try {
      const res = await api.importAll(JSON.parse(await file.text()))
      await refreshBootstrap()
      const c = res.counts
      toast(
        `Restored ${c.sessions ?? 0} conversations, ${c.memories ?? 0} facts, ${c.notes ?? 0} notes, ` +
          `${c.events ?? 0} events, ${c.research_items ?? 0} research topics and ${c.skills ?? 0} skills.`,
      )
    } catch (e) {
      toast((e as Error).message, 'error')
    }
  }

  const clearAll = async () => {
    if (
      !await confirm(
        'Delete all conversations, facts, notes, calendar events, research and usage logs? Your password, settings, skills and API keys are kept. There is no undo button. We looked.',
      )
    )
      return
    try {
      await api.clearAllData()
      dispatch({ type: 'SET_SESSIONS', sessions: [] })
      dispatch({ type: 'SET_ACTIVE_SESSION', id: null })
      toast('All data deleted')
    } catch (e) {
      toast((e as Error).message, 'error')
    }
  }

  const sidebar = (
    <nav className="settings-nav" aria-label="Settings sections">
      {SECTIONS.map((s) => (
        <button
          key={s.id}
          type="button"
          aria-current={section === s.id ? 'page' : undefined}
          onClick={() => dispatch({ type: 'SET_SETTINGS_SECTION', section: s.id })}
        >
          <Icon name={s.icon} size={17} />
          <span>
            <strong>{s.label}</strong>
            <small>{s.hint}</small>
          </span>
        </button>
      ))}
    </nav>
  )

  return (
    <PanelShell title="Settings" onClose={onClose} sidebar={sidebar} sidebarLabel="Settings sections" className="panel-settings">
      <div className="settings-body" key={section}>
        {section === 'personalize' && <PersonalizeSection settings={settings} save={save} />}
        {section === 'skills' && <SkillsSection />}
        {section === 'research' && <ResearchSection settings={settings} save={save} />}
        {section === 'tasks' && <TasksSection settings={settings} save={save} />}
        {section === 'notifications' && <NotificationsSection settings={settings} save={save} />}
        {section === 'models' && <ProvidersSection settings={settings} save={save} />}
        {section === 'lab' && <ModelLabSection />}

        {section === 'memory' && (
          <Section title="Memory" description="Control what DUNK learns and keeps from conversations.">
            <Toggle
              checked={settings.auto_suggest_memories === 'true'}
              onChange={toggle('auto_suggest_memories')}
              title="Suggest facts to remember"
              description="After a reply, propose facts about you. Nothing is kept until you approve it in Memory."
            />
            <Toggle
              checked={settings.auto_summarize === 'true'}
              onChange={toggle('auto_summarize')}
              title="Summarize long conversations"
              description="Keeps long chats coherent and writes a session memory file every 10 messages. Uses extra model calls."
            />
          </Section>
        )}

        {section === 'voice' && (
          <Section title="Voice" description="Speech playback uses ElevenLabs and needs ELEVENLABS_API_KEY in the .env file.">
            <Toggle
              checked={settings.auto_speak === 'true'}
              onChange={toggle('auto_speak')}
              title="Read replies aloud"
              description="Play each reply as speech. Brain dumps are never read aloud."
            />
          </Section>
        )}

        {section === 'appearance' && (
          <Section title="Motion & effects" description="The glass, parallax and unlock animation are tuned to stay smooth. Turn them off if they distract you.">
            <Toggle
              checked={settings.reduce_effects === 'true'}
              onChange={toggle('reduce_effects')}
              title="Reduce motion and effects"
              description="Skips the unlock shutter, card morphing, parallax and blur. Your system's reduced-motion setting is always respected."
            />
            <Toggle
              checked={settings.playful_copy !== 'false'}
              onChange={toggle('playful_copy')}
              title="Playful wording"
              description="A little dry humour in empty states and waiting messages. Turn it off for plain wording everywhere."
            />
          </Section>
        )}

        {section === 'security' && (
          <>
            <Section title="Password" description="Changing it signs out every other open window.">
              <form onSubmit={changePassword} className="stack narrow">
                <label className="field">
                  <span>Current password</span>
                  <input type="password" autoComplete="current-password" value={curPw} onChange={(e) => setCurPw(e.target.value)} />
                </label>
                <label className="field">
                  <span>New password</span>
                  <input
                    type="password"
                    autoComplete="new-password"
                    minLength={8}
                    placeholder="At least 8 characters"
                    value={newPw}
                    onChange={(e) => setNewPw(e.target.value)}
                  />
                </label>
                <div className="row-actions">
                  <button type="submit" className="btn-primary" disabled={!curPw || newPw.length < 8}>
                    Change password
                  </button>
                </div>
              </form>
            </Section>
            <Section title="Auto-lock" description="Lock Sir Dunkin after a stretch of no activity. Set 0 to turn it off.">
              <div className="inline-form">
                <input type="number" min={0} aria-label="Minutes before auto-lock" value={autoLock} onChange={(e) => setAutoLock(e.target.value)} />
                <span className="muted">minutes</span>
                <button
                  type="button"
                  className="btn-primary"
                  disabled={autoLock === (settings.auto_lock_minutes || '0')}
                  onClick={() => void save({ auto_lock_minutes: autoLock || '0' }, 'Auto-lock saved')}
                >
                  Save
                </button>
                <button type="button" onClick={() => void lockNow()}>
                  Lock now
                </button>
              </div>
            </Section>
          </>
        )}

        {section === 'usage' && (
          <Section title="Usage & reports" description="How much each provider was used, how fast it answered, and activity digests.">
            <UsageReports />
          </Section>
        )}

        {section === 'data' && (
          <Section title="Your data" description="Everything lives in a local database on this computer. Back it up or move it to another install. API keys are never included.">
            <div className="row-actions">
              <button type="button" className="btn-primary" onClick={() => void exportAll()}>
                Download backup
              </button>
              <label className="file-button">
                Restore from backup
                <input
                  type="file"
                  accept=".json,application/json"
                  onChange={(e) => {
                    const file = e.currentTarget.files?.[0]
                    e.currentTarget.value = ''
                    void importAll(file)
                  }}
                />
              </label>
            </div>
            <div className="danger-zone">
              <div>
                <strong>Delete all data</strong>
                <p>Removes conversations, facts, notes, calendar, research and usage logs. Keeps your password, settings, skills and keys.</p>
              </div>
              <button className="btn-danger" type="button" onClick={() => void clearAll()}>
                Delete all data
              </button>
            </div>
          </Section>
        )}
      </div>
    </PanelShell>
  )
}

import { useEffect, useRef } from 'react'
import { AppProvider, useApp } from './state/AppContext'
import { LockedScreen } from './components/LockedScreen'
import { HeroObject } from './components/HeroObject'
import { HomeChat } from './components/HomeChat'
import { ConversationsPanel } from './components/ConversationsPanel'
import { ResearchPanel } from './components/ResearchPanel'
import { CalendarPanel } from './components/CalendarPanel'
import { MemoryPanel } from './components/MemoryPanel'
import { DigestPanel } from './components/DigestPanel'
import { SettingsPanel } from './components/SettingsPanel'
import { CommandPalette } from './components/CommandPalette'
import { ApertureShutter } from './components/ApertureShutter'
import { ConfirmDialog } from './components/ConfirmDialog'
import { AttentionPopup } from './components/AttentionPopup'
import { NotificationCenter } from './components/NotificationCenter'
import { Icon, IconGallery, type IconName } from './components/ui'
import { startPointerParallax } from './motion'
import type { PanelId } from './types'

const NAV: Array<{ id: PanelId; label: string; short: string; icon: IconName }> = [
  { id: 'chat', label: 'Conversations', short: 'Chats', icon: 'conversations' },
  { id: 'research', label: 'Research desk', short: 'Research', icon: 'research' },
  { id: 'calendar', label: 'Calendar', short: 'Calendar', icon: 'plan' },
  { id: 'memory', label: 'Memory', short: 'Memory', icon: 'memory' },
  { id: 'digest', label: 'Daily Digest', short: 'Digest', icon: 'digest' },
]

function Shell() {
  const { state, dispatch, openPanel, lockNow } = useApp()
  const lastActivityRef = useRef(Date.now())
  const unlocked = state.appState === 'unlocked'
  const panel = state.openPanel

  // Let CSS and motion helpers see the reduce-effects choice.
  useEffect(() => {
    document.documentElement.dataset.reduceEffects = String(state.reduceEffects)
  }, [state.reduceEffects])

  useEffect(() => startPointerParallax(), [])

  // Ctrl/Cmd+K command palette
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (unlocked && (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        dispatch({ type: 'SET_PALETTE', open: !state.paletteOpen })
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [unlocked, state.paletteOpen])

  // Auto-lock after inactivity
  useEffect(() => {
    const mins = Number(state.settings.auto_lock_minutes || '0')
    if (!unlocked || !mins || mins <= 0) return
    lastActivityRef.current = Date.now()
    const bump = () => {
      lastActivityRef.current = Date.now()
    }
    const evs = ['pointerdown', 'keydown', 'wheel', 'touchstart'] as const
    evs.forEach((ev) => window.addEventListener(ev, bump, { passive: true }))
    const timer = setInterval(() => {
      if (Date.now() - lastActivityRef.current >= mins * 60_000) void lockNow()
    }, 10_000)
    return () => {
      evs.forEach((ev) => window.removeEventListener(ev, bump))
      clearInterval(timer)
    }
  }, [unlocked, state.settings.auto_lock_minutes])

  const close = () => openPanel('')

  return (
    <div className="app-root" data-app-state={state.appState} data-page={panel || 'home'} data-chat-open={String(state.chatOpen)}>
      <HeroObject
        state={state.objectState}
        locked={!unlocked}
        reduceMotion={state.reduceEffects}
        backdrop={unlocked && (!!panel || state.chatOpen)}
      />

      {!unlocked ? (
        <LockedScreen />
      ) : (
        <>
          <a className="skip-link" href="#main">
            Skip to content
          </a>
          <header className="app-header">
            <a
              href="#"
              className="brand-logo"
              onClick={(e) => {
                e.preventDefault()
                openPanel('')
              }}
              aria-label="Sir Dunkin home"
            >
              <span className="logo-ser">Sir</span>
              <span className="logo-dunkin">Dunkin</span>
            </a>

            <nav className="app-nav" aria-label="Main">
              {NAV.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  className="nav-item"
                  aria-current={panel === item.id ? 'page' : undefined}
                  onClick={() => openPanel(panel === item.id ? '' : item.id)}
                >
                  <Icon name={item.icon} size={17} />
                  <span>{item.label}</span>
                </button>
              ))}
            </nav>

            <div className="app-header-actions">
              <button
                type="button"
                className="ghost-button kbd-hint"
                onClick={() => dispatch({ type: 'SET_PALETTE', open: true })}
                title="Search commands (Ctrl+K)"
              >
                <Icon name="research" size={15} />
                <kbd>Ctrl K</kbd>
              </button>
              <NotificationCenter />
              <button
                type="button"
                className="ghost-button settings-button"
                aria-current={panel === 'settings' ? 'page' : undefined}
                onClick={() => openPanel(panel === 'settings' ? '' : 'settings')}
              >
                <Icon name="settings" size={17} />
                <span>Settings</span>
              </button>
              <button type="button" className="icon-button" onClick={() => void lockNow()} aria-label="Lock Sir Dunkin" title="Lock">
                <Icon name="lock" />
              </button>
            </div>
          </header>

          <main id="main" className="stage">
            {window.location.hash === '#icons' ? <IconGallery /> : <HomeChat hidden={!!panel} />}
            {panel === 'chat' && <ConversationsPanel onClose={close} />}
            {panel === 'research' && <ResearchPanel onClose={close} />}
            {panel === 'calendar' && <CalendarPanel onClose={close} />}
            {panel === 'memory' && <MemoryPanel onClose={close} />}
            {panel === 'digest' && <DigestPanel onClose={close} />}
            {panel === 'settings' && <SettingsPanel onClose={close} />}
          </main>

          <CommandPalette />
          <AttentionPopup />

          <nav className="tab-bar" aria-label="Sections">
            <button type="button" aria-current={!panel ? 'page' : undefined} onClick={() => openPanel('')}>
              <Icon name="home" />
              <span>Home</span>
            </button>
            {NAV.map((item) => (
              <button
                key={item.id}
                type="button"
                aria-current={panel === item.id ? 'page' : undefined}
                onClick={() => openPanel(item.id)}
              >
                <Icon name={item.icon} />
                <span>{item.short}</span>
              </button>
            ))}
          </nav>
        </>
      )}

      <ConfirmDialog />
      <ApertureShutter phase={state.shutter} />

      <div className="toast-region" aria-live="polite">
        {state.toasts.map((t) => (
          <div key={t.id} className="toast" data-kind={t.kind} role={t.kind === 'error' ? 'alert' : 'status'}>
            {t.message}
          </div>
        ))}
      </div>
    </div>
  )
}

export default function App() {
  return (
    <AppProvider>
      <Shell />
    </AppProvider>
  )
}

import { createContext, useContext, useEffect, useReducer, useRef, useState, type ReactNode } from 'react'
import { api, setUnauthorizedHandler } from '../api'
import { morph } from '../motion'
import type { AppState, ChatMode, ObjectState, PanelId, Session, ShutterPhase, ToastItem } from '../types'

interface State {
  appState: AppState
  shutter: ShutterPhase
  openPanel: PanelId
  objectState: ObjectState
  reduceEffects: boolean
  settings: Record<string, string>
  sessions: Session[]
  activeSessionId: string | null
  pendingPrompt: string | null
  chatMode: ChatMode
  chatResearchId: string | null
  settingsSection: string
  memoryTab: string
  chatOpen: boolean
  toasts: ToastItem[]
  paletteOpen: boolean
}

type Action =
  | { type: 'SET_APP_STATE'; state: AppState }
  | { type: 'SET_SHUTTER'; phase: ShutterPhase }
  | { type: 'SET_PANEL'; panel: PanelId }
  | { type: 'SET_OBJECT_STATE'; state: ObjectState }
  | { type: 'SET_SETTINGS'; settings: Record<string, string> }
  | { type: 'SET_SESSIONS'; sessions: Session[] }
  | { type: 'SET_ACTIVE_SESSION'; id: string | null }
  | { type: 'SET_PENDING_PROMPT'; prompt: string | null }
  | { type: 'SET_CHAT_MODE'; mode: ChatMode; researchId?: string | null }
  | { type: 'SET_SETTINGS_SECTION'; section: string }
  | { type: 'SET_MEMORY_TAB'; tab: string }
  | { type: 'SET_CHAT_OPEN'; open: boolean }
  | { type: 'ADD_TOAST'; toast: ToastItem }
  | { type: 'REMOVE_TOAST'; id: string }
  | { type: 'SET_PALETTE'; open: boolean }

const initialState: State = {
  appState: 'locked',
  shutter: 'idle',
  openPanel: '',
  objectState: 'idle',
  reduceEffects: false,
  settings: {},
  sessions: [],
  activeSessionId: null,
  pendingPrompt: null,
  chatMode: 'chat',
  chatResearchId: null,
  settingsSection: 'general',
  memoryTab: 'overview',
  chatOpen: false,
  toasts: [],
  paletteOpen: false,
}

function reducer(state: State, action: Action): State {
  switch (action.type) {
    case 'SET_APP_STATE':
      return { ...state, appState: action.state }
    case 'SET_SHUTTER':
      return { ...state, shutter: action.phase }
    case 'SET_PANEL':
      return { ...state, openPanel: action.panel }
    case 'SET_OBJECT_STATE':
      return { ...state, objectState: action.state }
    case 'SET_SETTINGS':
      return {
        ...state,
        settings: action.settings,
        reduceEffects: action.settings.reduce_effects === 'true',
      }
    case 'SET_SESSIONS':
      return { ...state, sessions: action.sessions }
    case 'SET_ACTIVE_SESSION':
      return { ...state, activeSessionId: action.id }
    case 'SET_PENDING_PROMPT':
      return { ...state, pendingPrompt: action.prompt }
    case 'SET_CHAT_MODE':
      return {
        ...state,
        chatMode: action.mode,
        chatResearchId:
          action.researchId !== undefined ? action.researchId : action.mode === 'research' ? state.chatResearchId : null,
      }
    case 'SET_SETTINGS_SECTION':
      return { ...state, settingsSection: action.section }
    case 'SET_MEMORY_TAB':
      return { ...state, memoryTab: action.tab }
    case 'SET_CHAT_OPEN':
      return { ...state, chatOpen: action.open }
    case 'ADD_TOAST':
      return { ...state, toasts: [...state.toasts, action.toast] }
    case 'REMOVE_TOAST':
      return { ...state, toasts: state.toasts.filter((t) => t.id !== action.id) }
    case 'SET_PALETTE':
      return { ...state, paletteOpen: action.open }
  }
}

const VALID_PANELS = new Set<PanelId>(['chat', 'research', 'calendar', 'memory', 'digest', 'settings'])

function hashToPanel(): PanelId {
  const h = window.location.hash.replace(/^#/, '')
  if (h === 'reports') return 'settings' // old link: reports now live in Settings
  return VALID_PANELS.has(h as PanelId) ? (h as PanelId) : ''
}

/** Unlock shutter: glass panes slide shut quickly, then part slowly. Keep in sync with theme.css. */
export const SHUTTER_CLOSE_MS = 480
export const SHUTTER_OPEN_MS = 2400

export function prefersReducedMotion(reduceEffects: boolean): boolean {
  return reduceEffects || window.matchMedia('(prefers-reduced-motion: reduce)').matches
}

export interface ConfirmRequest {
  message: string
  confirmLabel: string
}

interface CtxValue {
  state: State
  /** In-app yes/no dialog (browser pop-ups can be blocked). Resolves true on confirm. */
  confirm: (message: string, confirmLabel?: string) => Promise<boolean>
  confirmRequest: ConfirmRequest | null
  answerConfirm: (yes: boolean) => void
  dispatch: React.Dispatch<Action>
  openPanel: (panel: PanelId) => void
  toast: (message: string, kind?: 'info' | 'error') => void
  unlock: () => void
  lockNow: () => Promise<void>
  refreshBootstrap: () => Promise<void>
  startChat: (opts: { mode?: ChatMode; researchId?: string | null; prompt?: string; sessionId?: string | null }) => void
}

const AppContext = createContext<CtxValue | null>(null)

export function AppProvider({ children }: { children: ReactNode }) {
  const [state, dispatch] = useReducer(reducer, initialState)
  const timersRef = useRef<number[]>([])
  const [confirmRequest, setConfirmRequest] = useState<ConfirmRequest | null>(null)
  const confirmResolver = useRef<((v: boolean) => void) | null>(null)

  const confirm: CtxValue['confirm'] = (message, confirmLabel = 'Delete') =>
    new Promise<boolean>((resolve) => {
      confirmResolver.current?.(false)
      confirmResolver.current = resolve
      setConfirmRequest({ message, confirmLabel })
    })

  const answerConfirm = (yes: boolean) => {
    confirmResolver.current?.(yes)
    confirmResolver.current = null
    setConfirmRequest(null)
  }

  const toast = (message: string, kind: 'info' | 'error' = 'info') => {
    const id = `${Date.now()}-${Math.random()}`
    dispatch({ type: 'ADD_TOAST', toast: { id, message, kind } })
    setTimeout(() => dispatch({ type: 'REMOVE_TOAST', id }), kind === 'error' ? 6000 : 3500)
  }

  const panelRef = useRef<PanelId>('')
  panelRef.current = state.openPanel

  /** Switch page. The glass card morphs from its old size and place to the new one. */
  const openPanel = (panel: PanelId) => {
    const targetHash = panel ? `#${panel}` : ''
    if (window.location.hash !== targetHash) {
      // replaceState does not fire hashchange, so this does not double-dispatch.
      history[panelRef.current ? 'replaceState' : 'pushState'](
        null,
        '',
        window.location.pathname + window.location.search + targetHash,
      )
    }
    if (panelRef.current === panel) return
    morph(() => dispatch({ type: 'SET_PANEL', panel }))
  }

  /** Conversations happen in the home card: set it up, then go home. */
  const startChat: CtxValue['startChat'] = ({ mode, researchId, prompt, sessionId }) => {
    if (window.location.hash) history.replaceState(null, '', window.location.pathname + window.location.search)
    morph(() => {
      if (mode) dispatch({ type: 'SET_CHAT_MODE', mode, researchId })
      if (sessionId !== undefined) dispatch({ type: 'SET_ACTIVE_SESSION', id: sessionId })
      if (prompt) dispatch({ type: 'SET_PENDING_PROMPT', prompt })
      dispatch({ type: 'SET_CHAT_OPEN', open: true })
      dispatch({ type: 'SET_PANEL', panel: '' })
    })
  }

  const refreshBootstrap = async () => {
    try {
      const [settings, sessions] = await Promise.all([api.getSettings(), api.listSessions()])
      dispatch({ type: 'SET_SETTINGS', settings })
      dispatch({ type: 'SET_SESSIONS', sessions })
      if (!settings.timezone) {
        // Reminders are read in the user's time zone; remember this device's the first time.
        const zone = Intl.DateTimeFormat().resolvedOptions().timeZone
        if (zone) void api.putSettings({ timezone: zone }).then((s) => dispatch({ type: 'SET_SETTINGS', settings: s })).catch(() => undefined)
      }
    } catch (e) {
      if ((e as Error).message !== 'Authentication required') {
        toast(`Could not load app data: ${(e as Error).message}`, 'error')
      }
    }
  }

  const unlock = () => {
    void refreshBootstrap()
    if (prefersReducedMotion(state.reduceEffects)) {
      dispatch({ type: 'SET_APP_STATE', state: 'unlocked' })
      return
    }
    // Blades close over the lock screen, the app swaps in behind them, then they open slowly.
    dispatch({ type: 'SET_SHUTTER', phase: 'closing' })
    timersRef.current.push(
      window.setTimeout(() => {
        dispatch({ type: 'SET_APP_STATE', state: 'unlocked' })
        dispatch({ type: 'SET_SHUTTER', phase: 'opening' })
      }, SHUTTER_CLOSE_MS),
      window.setTimeout(() => dispatch({ type: 'SET_SHUTTER', phase: 'idle' }), SHUTTER_CLOSE_MS + SHUTTER_OPEN_MS),
    )
  }

  const lockNow = async () => {
    try {
      await api.logout()
    } catch (e) {
      toast(`Could not close the server session: ${(e as Error).message}`, 'error')
    }
    dispatch({ type: 'SET_PANEL', panel: '' })
    dispatch({ type: 'SET_PALETTE', open: false })
    dispatch({ type: 'SET_APP_STATE', state: 'locked' })
    if (window.location.hash) history.replaceState(null, '', window.location.pathname + window.location.search)
  }

  useEffect(() => {
    setUnauthorizedHandler(() => {
      dispatch({ type: 'SET_PANEL', panel: '' })
      dispatch({ type: 'SET_APP_STATE', state: 'locked' })
    })

    api
      .authStatus()
      .then((res) => {
        if (!res.authenticated) {
          dispatch({ type: 'SET_APP_STATE', state: 'locked' })
          return
        }
        dispatch({ type: 'SET_APP_STATE', state: 'unlocked' })
        dispatch({ type: 'SET_PANEL', panel: hashToPanel() })
        void refreshBootstrap()
      })
      .catch((e) => {
        dispatch({ type: 'SET_APP_STATE', state: 'locked' })
        toast(`Could not check sign-in status: ${(e as Error).message}`, 'error')
      })

    // Browser back/forward between pages morphs the card too.
    // A hash change fires both events; switch (and animate) only once.
    const onHash = () => {
      const next = hashToPanel()
      if (next === panelRef.current) return
      panelRef.current = next
      morph(() => dispatch({ type: 'SET_PANEL', panel: next }))
    }
    window.addEventListener('hashchange', onHash)
    window.addEventListener('popstate', onHash)
    return () => {
      window.removeEventListener('hashchange', onHash)
      window.removeEventListener('popstate', onHash)
      timersRef.current.forEach((t) => window.clearTimeout(t))
    }
  }, [])

  return (
    <AppContext.Provider value={{ state, confirm, confirmRequest, answerConfirm, dispatch, openPanel, toast, unlock, lockNow, refreshBootstrap, startChat }}>
      {children}
    </AppContext.Provider>
  )
}

export function useApp() {
  const ctx = useContext(AppContext)
  if (!ctx) throw new Error('useApp must be used inside AppProvider')
  return ctx
}

import { useEffect, useMemo, useRef, useState } from 'react'
import { useApp } from '../state/AppContext'
import type { ChatMode, PanelId } from '../types'
import { Icon, type IconName } from './ui'

interface Command {
  label: string
  icon: IconName
  run: () => void
}

export function CommandPalette() {
  const { state, dispatch, openPanel, lockNow, startChat } = useApp()
  const [query, setQuery] = useState('')
  const [index, setIndex] = useState(0)
  const inputRef = useRef<HTMLInputElement>(null)

  const go = (panel: PanelId) => () => openPanel(panel)
  const chatIn = (mode: ChatMode) => () => startChat({ mode, sessionId: null })
  const settings = (section: string) => () => {
    dispatch({ type: 'SET_SETTINGS_SECTION', section })
    openPanel('settings')
  }

  const commands: Command[] = useMemo(
    () => [
      { label: 'New conversation', icon: 'chat', run: chatIn('chat') },
      { label: 'New research', icon: 'research', run: chatIn('research') },
      { label: 'Brain dump', icon: 'dump', run: chatIn('dump') },
      { label: 'Plan with the calendar', icon: 'plan', run: chatIn('plan') },
      { label: 'Open Research desk', icon: 'research', run: go('research') },
      { label: 'Open Calendar', icon: 'plan', run: go('calendar') },
      { label: 'Open Memory', icon: 'memory', run: go('memory') },
      { label: 'Open Daily Digest', icon: 'digest', run: go('digest') },
      { label: 'Open Settings', icon: 'settings', run: settings('general') },
      { label: 'Usage & reports', icon: 'settings', run: settings('usage') },
      { label: 'Go home', icon: 'home', run: go('') },
      { label: 'Lock Sir Dunkin', icon: 'lock', run: () => void lockNow() },
    ],
    [],
  )

  const filtered = commands.filter((c) => c.label.toLowerCase().includes(query.trim().toLowerCase()))

  useEffect(() => {
    if (state.paletteOpen) {
      setQuery('')
      setIndex(0)
      window.setTimeout(() => inputRef.current?.focus(), 0)
    }
  }, [state.paletteOpen])

  if (!state.paletteOpen) return null

  const close = () => dispatch({ type: 'SET_PALETTE', open: false })
  const run = (c: Command | undefined) => {
    if (!c) return
    close()
    c.run()
  }

  return (
    <div className="palette-scrim" onClick={close}>
      <div
        className="palette"
        role="dialog"
        aria-modal="true"
        aria-label="Command palette"
        data-escape-local
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            e.preventDefault()
            close()
          } else if (e.key === 'ArrowDown') {
            e.preventDefault()
            setIndex((i) => Math.min(i + 1, filtered.length - 1))
          } else if (e.key === 'ArrowUp') {
            e.preventDefault()
            setIndex((i) => Math.max(i - 1, 0))
          } else if (e.key === 'Enter') {
            e.preventDefault()
            run(filtered[index])
          }
        }}
      >
        <input
          ref={inputRef}
          type="text"
          placeholder="Type a command"
          aria-label="Search commands"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value)
            setIndex(0)
          }}
        />
        <ul role="listbox" aria-label="Commands">
          {filtered.length === 0 && <li className="muted palette-empty">No matching command.</li>}
          {filtered.map((c, i) => (
            <li key={c.label} role="option" aria-selected={i === index}>
              <button type="button" onMouseEnter={() => setIndex(i)} onClick={() => run(c)}>
                <Icon name={c.icon} size={16} />
                {c.label}
              </button>
            </li>
          ))}
        </ul>
      </div>
    </div>
  )
}

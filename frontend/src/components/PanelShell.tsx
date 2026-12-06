import { startTransition, useEffect, useRef, useState, type ReactNode, type RefObject } from 'react'
import { Icon } from './ui'

interface PanelShellProps {
  title: string
  subtitle?: ReactNode
  onClose: () => void
  sidebar?: ReactNode
  sidebarLabel?: string
  headerExtra?: ReactNode
  initialFocusRef?: RefObject<HTMLElement>
  className?: string
  children: ReactNode
}

/** A page as a floating glass card over the live background. Escape closes it. */
export function PanelShell({
  title,
  subtitle,
  onClose,
  sidebar,
  sidebarLabel,
  headerExtra,
  initialFocusRef,
  className,
  children,
}: PanelShellProps) {
  const panelRef = useRef<HTMLDivElement>(null)
  const closeBtnRef = useRef<HTMLButtonElement>(null)
  const onCloseRef = useRef(onClose)
  onCloseRef.current = onClose
  // The card frame renders inside the page-switch animation; the contents follow in a
  // non-blocking render, so the click responds on the very next frame.
  const [ready, setReady] = useState(false)
  useEffect(() => {
    startTransition(() => setReady(true))
  }, [])

  useEffect(() => {
    if (ready) (initialFocusRef?.current ?? closeBtnRef.current)?.focus({ preventScroll: true })
  }, [ready])

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return
      // Let open menus, dialogs and inline editors handle Escape first.
      const target = e.target as HTMLElement | null
      if (target?.closest('[data-escape-local]')) return
      e.preventDefault()
      onCloseRef.current()
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [])

  return (
    <section ref={panelRef} className={`glass panel stage-card${className ? ` ${className}` : ''}`} aria-label={title}>
      <span className="scroll-progress" aria-hidden="true" />
      <div className="panel-titlebar">
        <div className="panel-title">
          <h2>{title}</h2>
          {subtitle && <p>{subtitle}</p>}
        </div>
        {headerExtra && <div className="panel-header-extra">{headerExtra}</div>}
        <button
          ref={closeBtnRef}
          type="button"
          className="icon-button"
          onClick={onClose}
          aria-label={`Close ${title}`}
          title="Close (Esc)"
        >
          <Icon name="close" />
        </button>
      </div>
      <div className="panel-body">
        {sidebar && (
          <aside className="panel-sidebar" aria-label={sidebarLabel ?? `${title} list`}>
            {ready && sidebar}
          </aside>
        )}
        <div className="panel-content" data-ready={ready}>
          {ready ? children : <div className="panel-loading" aria-hidden="true" />}
        </div>
      </div>
    </section>
  )
}

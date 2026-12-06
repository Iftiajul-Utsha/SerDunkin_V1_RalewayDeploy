import type { ShutterPhase } from '../types'

/**
 * Unlock transition: two panes of smoked glass meet in a straight line across
 * the middle of the screen, then part, the top one rising and the bottom one
 * falling, to reveal the app. Only `transform` animates, so it stays on the
 * compositor.
 */
export function ApertureShutter({ phase }: { phase: ShutterPhase }) {
  if (phase === 'idle') return null
  return (
    <div className="shutter" data-phase={phase} aria-hidden="true">
      <div className="shutter-pane shutter-top" />
      <div className="shutter-pane shutter-bottom" />
    </div>
  )
}

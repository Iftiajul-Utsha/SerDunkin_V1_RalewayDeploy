import { flushSync } from 'react-dom'

/** True when the user asked for less motion, in the app or in their system. */
export function reducedMotion(): boolean {
  return (
    document.documentElement.dataset.reduceEffects === 'true' ||
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  )
}

type VT = { finished: Promise<void>; ready: Promise<void>; updateCallbackDone: Promise<void> }
type DocWithVT = Document & { startViewTransition?: (cb: () => void) => VT }

/**
 * Apply a UI change as a morph between the old and new layout.
 *
 * Uses the View Transitions API: the browser snapshots both states and animates
 * elements that share a `view-transition-name` (the glass card) on the
 * compositor, so resizing the card costs no layout work per frame. Falls back to
 * an instant change where unsupported or when motion is reduced.
 */
let morphRun = 0

export function morph(update: () => void): void {
  const doc = document as DocWithVT
  if (!doc.startViewTransition || reducedMotion()) {
    update()
    return
  }
  const root = document.documentElement
  const run = ++morphRun
  const vt = doc.startViewTransition(() => {
    // Set after the old state is captured, so only the moving card drops its blur.
    root.dataset.morphing = 'true'
    flushSync(update)
  })
  const settle = () => {
    if (run === morphRun) delete root.dataset.morphing
  }
  vt.finished.then(settle, settle)
  // A newer switch cancels an older one; that is expected, not an error.
  const ignore = () => undefined
  vt.ready.catch(ignore)
  vt.finished.catch(ignore)
  vt.updateCallbackDone.catch(ignore)
}

/**
 * Pointer parallax: writes --px / --py (-1..1) on <html> at most once per frame.
 * CSS decides what moves and how far, so components need no JS.
 */
export function startPointerParallax(): () => void {
  // Write the variables only on the moving layer: on <html> they would invalidate the
  // styles of the whole page on every frame.
  let targets: HTMLElement[] = []
  let frame = 0
  let x = 0
  let y = 0
  const onMove = (e: PointerEvent) => {
    if (e.pointerType === 'touch') return
    x = (e.clientX / window.innerWidth) * 2 - 1
    y = (e.clientY / window.innerHeight) * 2 - 1
    if (!frame) {
      frame = requestAnimationFrame(() => {
        frame = 0
        if (reducedMotion()) return
        if (!targets.length || !targets[0].isConnected) targets = Array.from(document.querySelectorAll<HTMLElement>('.hero-parallax'))
        for (const el of targets) {
          el.style.setProperty('--px', x.toFixed(3))
          el.style.setProperty('--py', y.toFixed(3))
        }
      })
    }
  }
  window.addEventListener('pointermove', onMove, { passive: true })
  return () => {
    window.removeEventListener('pointermove', onMove)
    cancelAnimationFrame(frame)
  }
}

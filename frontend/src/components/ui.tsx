import { Fragment, memo, useId, type ReactNode } from 'react'
import { SHEET_GLYPHS } from './glyphs'
import { useApp } from '../state/AppContext'
import type { ChatMode, EventCategory } from '../types'

/* ── Icons ──────────────────────────────────────────────────────────────
   Most glyphs come from the DesignBook sheets (traced to vector, see glyphs.ts).
   The few the sheets do not have (chat bubble, mic, arrows, chevrons...) are drawn
   in the same heavy, rounded style. Everything inherits currentColor. */


type Layered = {
  /** solid shape */
  base: string
  /** area knocked out of the base (filled shape) */
  cut?: string
  /** lines knocked out of the base */
  cutStroke?: string
  /** ring "nodes" knocked out of the base */
  nodes?: Array<[number, number]>
  /** drawn on top (even-odd, so outlines and holes work) */
  over?: string
}
type Spec = { glyph: string } | { fill: string } | { stroke: string } | { layered: Layered }

/* Two-layer icons drawn for Sir Dunkin (same heavy, rounded style as the sheet glyphs). */
const LAYERED: Record<string, Layered> = {
  // A solid bubble behind an outlined one with "typing" dots: a conversation.
  chats: { base: 'M8.6 3.4a7 5.6 0 1 1-3.5 10.45L2.2 18.6l.06-7.23A7 5.6 0 0 1 8.6 3.4z', cut: 'M7.8 13.8a8 6.4 0 1 0 16 0a8 6.4 0 1 0-16 0z', over: 'M15.8 9a6.4 4.8 0 1 0 3.67 8.73L22 21.2l-.19-5.76A6.4 4.8 0 0 0 15.8 9zM11.4 13.8a4.4 2.9 0 1 0 8.8 0a4.4 2.9 0 1 0-8.8 0zM12.8 13.8a0.9 0.9 0 1 0 1.8 0a0.9 0.9 0 1 0 -1.8 0zM14.9 13.8a0.9 0.9 0 1 0 1.8 0a0.9 0.9 0 1 0 -1.8 0zM17 13.8a0.9 0.9 0 1 0 1.8 0a0.9 0.9 0 1 0 -1.8 0z' },
  // A brain with circuit traces and nodes: memory.
  brain: { base: 'M2.8 9a4.2 4.2 0 1 0 8.4 0a4.2 4.2 0 1 0 -8.4 0zM7.2 6.6a4.3 4.3 0 1 0 8.6 0a4.3 4.3 0 1 0 -8.6 0zM12.4 7.6a4.1 4.1 0 1 0 8.2 0a4.1 4.1 0 1 0 -8.2 0zM15.4 12a3.6 3.6 0 1 0 7.2 0a3.6 3.6 0 1 0 -7.2 0zM2.2 13.6a3.8 3.8 0 1 0 7.6 0a3.8 3.8 0 1 0 -7.6 0zM5.5 13a5 5 0 1 0 10 0a5 5 0 1 0 -10 0zM10.9 13a4.6 4.6 0 1 0 9.2 0a4.6 4.6 0 1 0 -9.2 0zM6.3 16.5a3.2 3.2 0 1 0 6.4 0a3.2 3.2 0 1 0 -6.4 0zM11.3 16.8a3.2 3.2 0 1 0 6.4 0a3.2 3.2 0 1 0 -6.4 0zM14.3 16.8h3.2l1.3 4.8a.8.8 0 0 1-.8 1h-1.5a.8.8 0 0 1-.8-.6z', cutStroke: 'M6.1 9.2H9l1.7-1.7V5.6M16.3 6.7v2.4l-2 2v3M7.2 14.3h2.6l1.5 1.5M19.8 12.4h-2.1l-1 1', nodes: [[5.1, 9.2], [10.7, 4.6], [16.3, 5.7], [14.3, 15.1], [6.2, 14.3], [20.8, 12.4]] },
}

const DRAWN: Record<string, Spec> = {
  chat: { fill: 'M5.5 3.5h13A3.5 3.5 0 0 1 22 7v7.5a3.5 3.5 0 0 1-3.5 3.5H12l-4.8 3.6a.6.6 0 0 1-1-.5V18H5.5A3.5 3.5 0 0 1 2 14.5V7a3.5 3.5 0 0 1 3.5-3.5z' },
  mic: { fill: 'M12 2.5A3.5 3.5 0 0 0 8.5 6v5.5a3.5 3.5 0 0 0 7 0V6A3.5 3.5 0 0 0 12 2.5zM5 11a1.2 1.2 0 0 1 2.4 0 4.6 4.6 0 0 0 9.2 0 1.2 1.2 0 0 1 2.4 0 7 7 0 0 1-5.8 6.9V20h2.1a1.2 1.2 0 0 1 0 2.4H8.7a1.2 1.2 0 0 1 0-2.4h2.1v-2.1A7 7 0 0 1 5 11z' },
  stop: { fill: 'M7.5 5h9A2.5 2.5 0 0 1 19 7.5v9a2.5 2.5 0 0 1-2.5 2.5h-9A2.5 2.5 0 0 1 5 16.5v-9A2.5 2.5 0 0 1 7.5 5z' },
  bolt: { fill: 'M13.6 2 4.5 13.2a.8.8 0 0 0 .6 1.3h5.1l-1.3 7a.5.5 0 0 0 .9.4l9.2-11.3a.8.8 0 0 0-.6-1.3h-5.1l1.3-6.9a.5.5 0 0 0-.9-.4z' },
  more: { fill: 'M5 10.2a1.9 1.9 0 1 0 0 3.8 1.9 1.9 0 0 0 0-3.8zm7 0a1.9 1.9 0 1 0 0 3.8 1.9 1.9 0 0 0 0-3.8zm7 0a1.9 1.9 0 1 0 0 3.8 1.9 1.9 0 0 0 0-3.8z' },
  plus: { stroke: 'M12 5v14M5 12h14' },
  close: { stroke: 'M6 6l12 12M18 6 6 18' },
  check: { stroke: 'm5 12.5 4.5 4.5L19 7.5' },
  chevronLeft: { stroke: 'm15 5-7 7 7 7' },
  chevronRight: { stroke: 'm9 5 7 7-7 7' },
  chevronUp: { stroke: 'm5 15 7-7 7 7' },
  chevronDown: { stroke: 'm6 9 6 6 6-6' },
  arrowUp: { stroke: 'M12 19V5M5 12l7-7 7 7' },
  arrowDown: { stroke: 'M12 5v14M19 12l-7 7-7-7' },
  refresh: { stroke: 'M19.5 12a7.5 7.5 0 1 1-2.2-5.3M19.5 4.5v4h-4' },
  link: { stroke: 'M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1' },
  collapse: { stroke: 'M10 14l-6 6M4 15v5h5M14 10l6-6M20 9V4h-5' },
  list: { stroke: 'M9 6h11M9 12h11M9 18h11M4.5 6h.01M4.5 12h.01M4.5 18h.01' },
  menu: { stroke: 'M4 7h16M4 12h16M4 17h16' },
  attach: { stroke: 'M20.5 11.2 12.3 19.4a5.2 5.2 0 0 1-7.4-7.4l8.5-8.5a3.5 3.5 0 0 1 5 5l-8.5 8.5a1.8 1.8 0 0 1-2.5-2.5l7.8-7.8' },
  eye: { stroke: 'M2.5 12s3.5-6.5 9.5-6.5S21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12zM12 9.2a2.8 2.8 0 1 0 0 5.6 2.8 2.8 0 0 0 0-5.6z' },
  key: { stroke: 'M8 10.5a4.5 4.5 0 1 0 0 9 4.5 4.5 0 0 0 0-9zM11.5 12.5 20 4M16 8l2.5 2.5' },
}

/** Logical names used across the app, mapped to sheet glyphs. */
const ALIAS: Record<string, string> = {
  research: 'searchChart',
  dump: 'bulb',
  plan: 'calendar',
  memory: 'brain',
  conversations: 'chats',
  settings: 'gear',
  speaker: 'headphones',
  sparkle: 'star',
  history: 'chats',
  digest: 'bookmarks',
  wand: 'brush',
  usage: 'pie',
  notes: 'document',
  time: 'clock',
}

export type IconName = string

export function Icon({ name, size = 18, className }: { name: IconName; size?: number; className?: string }) {
  const maskId = `m${useId().replace(/[^a-zA-Z0-9]/g, '')}`
  const drawn = DRAWN[name]
  const glyphKey = ALIAS[name] ?? name
  const spec: Spec =
    drawn ?? (LAYERED[glyphKey] ? { layered: LAYERED[glyphKey] } : SHEET_GLYPHS[glyphKey] ? { glyph: glyphKey } : { glyph: 'star' })
  return (
    <svg
      className={`icon${className ? ` ${className}` : ''}`}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      aria-hidden="true"
      focusable="false"
      {...('stroke' in spec
        ? { fill: 'none', stroke: 'currentColor', strokeWidth: 2.7, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const }
        : { fill: 'currentColor' })}
    >
      {'layered' in spec ? (
        <>
          <mask id={maskId} maskUnits="userSpaceOnUse" x="0" y="0" width="24" height="24">
            <rect width="24" height="24" fill="#fff" />
            {spec.layered.cut && <path d={spec.layered.cut} fill="#000" />}
            {spec.layered.cutStroke && (
              <path d={spec.layered.cutStroke} fill="none" stroke="#000" strokeWidth={1.15} strokeLinecap="round" strokeLinejoin="round" />
            )}
            {spec.layered.nodes?.map(([x, y]) => (
              <circle key={`${x}-${y}`} cx={x} cy={y} r={0.95} fill="none" stroke="#000" strokeWidth={1} />
            ))}
          </mask>
          <path d={spec.layered.base} mask={`url(#${maskId})`} />
          {spec.layered.over && <path d={spec.layered.over} fillRule="evenodd" />}
        </>
      ) : 'glyph' in spec ? (
        <path d={SHEET_GLYPHS[spec.glyph]} fillRule="evenodd" />
      ) : 'fill' in spec ? (
        <path d={spec.fill} />
      ) : (
        <path d={spec.stroke} />
      )}
    </svg>
  )
}

/** Every icon in one grid. Open the app at #icons to review them. */
export function IconGallery() {
  const names = [...new Set([...Object.keys(LAYERED), ...Object.keys(DRAWN), ...Object.keys(ALIAS), ...Object.keys(SHEET_GLYPHS)])]
  return (
    <div className="icon-gallery">
      {names.map((n) => (
        <figure key={n}>
          <Icon name={n} size={28} />
          <figcaption>{n}</figcaption>
        </figure>
      ))}
    </div>
  )
}

/* ── Chat modes ─────────────────────────────────────────────────────────── */

export interface ModeInfo {
  id: ChatMode
  label: string
  icon: IconName
  hint: string
  placeholder: string
  starters: string[]
}

export const CHAT_MODES: ModeInfo[] = [
  {
    id: 'chat',
    label: 'Chat',
    icon: 'chat',
    hint: 'Talk things through or ask anything.',
    placeholder: 'Message DUNK…',
    starters: ['Help me plan my week', 'Explain this simply:', 'What should I focus on today?'],
  },
  {
    id: 'research',
    label: 'Research',
    icon: 'research',
    hint: 'Paste what you found, ask questions. A report builds on the Research desk.',
    placeholder: 'Paste a link, a reel caption, notes… or ask a research question',
    starters: [
      'I saw a reel claiming…  Is it true?',
      'Compare these options for me:',
      'Summarize what I know so far about',
    ],
  },
  {
    id: 'dump',
    label: 'Brain dump',
    icon: 'dump',
    hint: 'Saved straight to Notes and tidied up. No chatter back.',
    placeholder: 'Type whatever is on your mind…',
    starters: ['Ideas for the project:', 'Things bugging me today:', 'Quick note:'],
  },
  {
    id: 'plan',
    label: 'Plan',
    icon: 'plan',
    hint: 'Add, move or check things on your calendar in plain words.',
    placeholder: 'e.g. "Dentist next Tuesday at 3pm" or "What do I have on Friday?"',
    starters: ['Block 2 hours of focus time tomorrow morning', 'Remind me to pay rent on the 1st', 'What is on my calendar this week?'],
  },
]

export const modeInfo = (id: ChatMode | undefined): ModeInfo => CHAT_MODES.find((m) => m.id === id) ?? CHAT_MODES[0]

export const EVENT_CATEGORIES: Array<{ id: EventCategory; label: string }> = [
  { id: 'event', label: 'Event' },
  { id: 'task', label: 'Task' },
  { id: 'deadline', label: 'Deadline' },
  { id: 'reminder', label: 'Reminder' },
  { id: 'focus', label: 'Focus time' },
]

/* ── Dates ──────────────────────────────────────────────────────────────── */

export function relativeDay(iso: string): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  const today = new Date()
  const startOf = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime()
  const diff = Math.round((startOf(today) - startOf(d)) / 86_400_000)
  if (diff === 0) return d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })
  if (diff === 1) return 'Yesterday'
  if (diff < 7) return d.toLocaleDateString(undefined, { weekday: 'long' })
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: d.getFullYear() === today.getFullYear() ? undefined : 'numeric' })
}

export function dayGroup(iso: string): string {
  const d = new Date(iso)
  const today = new Date()
  const startOf = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime()
  const diff = Math.round((startOf(today) - startOf(d)) / 86_400_000)
  if (diff <= 0) return 'Today'
  if (diff === 1) return 'Yesterday'
  if (diff < 7) return 'This week'
  if (diff < 31) return 'This month'
  return 'Older'
}

/* ── Markdown (small, safe subset; renders React nodes, never raw HTML) ── */

function inline(text: string, keyBase: string): ReactNode[] {
  const out: ReactNode[] = []
  const re = /(`[^`]+`)|(\*\*[^*]+\*\*)|(\*[^*\s][^*]*\*)|(\[[^\]]+\]\((https?:\/\/[^)\s]+)\))|(https?:\/\/[^\s)]+)/g
  let last = 0
  let m: RegExpExecArray | null
  let i = 0
  while ((m = re.exec(text))) {
    if (m.index > last) out.push(text.slice(last, m.index))
    const k = `${keyBase}-${i++}`
    if (m[1]) out.push(<code key={k}>{m[1].slice(1, -1)}</code>)
    else if (m[2]) out.push(<strong key={k}>{m[2].slice(2, -2)}</strong>)
    else if (m[3]) out.push(<em key={k}>{m[3].slice(1, -1)}</em>)
    else if (m[4]) {
      const label = m[4].slice(1, m[4].indexOf(']'))
      out.push(
        <a key={k} href={m[5]} target="_blank" rel="noreferrer noopener">
          {label}
        </a>,
      )
    } else if (m[6])
      out.push(
        <a key={k} href={m[6]} target="_blank" rel="noreferrer noopener">
          {m[6]}
        </a>,
      )
    last = m.index + m[0].length
  }
  if (last < text.length) out.push(text.slice(last))
  return out
}

function MarkdownView({ text, className }: { text: string; className?: string }) {
  const lines = (text || '').replace(/\r\n/g, '\n').split('\n')
  const blocks: ReactNode[] = []
  let i = 0
  let key = 0
  while (i < lines.length) {
    const line = lines[i]
    if (line.trim().startsWith('```')) {
      const body: string[] = []
      i++
      while (i < lines.length && !lines[i].trim().startsWith('```')) body.push(lines[i++])
      i++
      blocks.push(
        <pre key={key++}>
          <code>{body.join('\n')}</code>
        </pre>,
      )
      continue
    }
    const h = /^(#{1,4})\s+(.*)$/.exec(line)
    if (h) {
      const level = Math.min(h[1].length + 2, 6)
      const Tag = `h${level}` as 'h3'
      blocks.push(<Tag key={key++}>{inline(h[2], `h${key}`)}</Tag>)
      i++
      continue
    }
    if (/^\s*([-*•]|\d+[.)])\s+/.test(line)) {
      const ordered = /^\s*\d+[.)]\s+/.test(line)
      const items: string[] = []
      while (i < lines.length && /^\s*([-*•]|\d+[.)])\s+/.test(lines[i])) {
        items.push(lines[i].replace(/^\s*([-*•]|\d+[.)])\s+/, ''))
        i++
      }
      const ListTag = ordered ? 'ol' : 'ul'
      blocks.push(
        <ListTag key={key++}>
          {items.map((it, j) => (
            <li key={j}>{inline(it, `li${key}-${j}`)}</li>
          ))}
        </ListTag>,
      )
      continue
    }
    if (/^>\s?/.test(line)) {
      const quote: string[] = []
      while (i < lines.length && /^>\s?/.test(lines[i])) quote.push(lines[i++].replace(/^>\s?/, ''))
      blocks.push(<blockquote key={key++}>{inline(quote.join(' '), `q${key}`)}</blockquote>)
      continue
    }
    if (!line.trim()) {
      i++
      continue
    }
    const para: string[] = []
    while (
      i < lines.length &&
      lines[i].trim() &&
      !/^(#{1,4})\s|^\s*([-*•]|\d+[.)])\s+|^>|^```/.test(lines[i])
    ) {
      para.push(lines[i++])
    }
    blocks.push(
      <p key={key++}>
        {para.map((p, j) => (
          <Fragment key={j}>
            {j > 0 && <br />}
            {inline(p, `p${key}-${j}`)}
          </Fragment>
        ))}
      </p>,
    )
  }
  return <div className={`md${className ? ` ${className}` : ''}`}>{blocks}</div>
}

/** Picks the plain or the lightly wry wording, depending on the "Playful wording" setting. */
export function useWry() {
  const { state } = useApp()
  const on = state.settings.playful_copy !== 'false'
  return (plain: string, playful: string) => (on ? playful : plain)
}

export function EmptyState({ title, children, action, icon }: { title: string; children?: ReactNode; action?: ReactNode; icon?: IconName }) {
  return (
    <div className="empty-state">
      {icon && (
        <span className="empty-badge" aria-hidden="true">
          <Icon name={icon} size={22} />
        </span>
      )}
      <h3>{title}</h3>
      {children && <p>{children}</p>}
      {action}
    </div>
  )
}

/** Markdown is parsed once per text: re-rendering a chat does not re-parse old messages. */
export const Markdown = memo(MarkdownView)

import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { api } from '../api'
import { useApp } from '../state/AppContext'
import type { CalendarEvent, EventCategory } from '../types'
import { PanelShell } from './PanelShell'
import { EVENT_CATEGORIES, Icon, useWry } from './ui'

const WEEKDAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']

const pad = (n: number) => String(n).padStart(2, '0')
const ymd = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
const parseDay = (s: string) => {
  const [y, m, d] = s.slice(0, 10).split('-').map(Number)
  return new Date(y, m - 1, d)
}
const addDays = (d: Date, n: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n)

function monthGrid(anchor: Date): Date[] {
  const first = new Date(anchor.getFullYear(), anchor.getMonth(), 1)
  const offset = (first.getDay() + 6) % 7 // Monday-first
  const start = addDays(first, -offset)
  const last = new Date(anchor.getFullYear(), anchor.getMonth() + 1, 0)
  const cells = Math.ceil((offset + last.getDate()) / 7) * 7
  return Array.from({ length: cells }, (_, i) => addDays(start, i))
}

function timeLabel(ev: CalendarEvent): string {
  if (ev.all_day || !ev.start.includes('T')) return 'All day'
  const fmt = (s: string) =>
    new Date(s).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' }).replace(':00', '')
  return ev.end && ev.end.includes('T') ? `${fmt(ev.start)} to ${fmt(ev.end)}` : fmt(ev.start)
}

interface Draft {
  id?: string
  title: string
  category: EventCategory
  date: string
  allDay: boolean
  startTime: string
  endTime: string
  endDate: string
  location: string
  notes: string
  done: boolean
}

const emptyDraft = (date: string): Draft => ({
  title: '',
  category: 'event',
  date,
  allDay: true,
  startTime: '09:00',
  endTime: '',
  endDate: '',
  location: '',
  notes: '',
  done: false,
})

function draftFromEvent(ev: CalendarEvent): Draft {
  const timed = !ev.all_day && ev.start.includes('T')
  return {
    id: ev.id,
    title: ev.title,
    category: ev.category,
    date: ev.start.slice(0, 10),
    allDay: !timed,
    startTime: timed ? ev.start.slice(11, 16) : '09:00',
    endTime: timed && ev.end?.includes('T') ? ev.end.slice(11, 16) : '',
    endDate: ev.end && ev.end.slice(0, 10) !== ev.start.slice(0, 10) ? ev.end.slice(0, 10) : '',
    location: ev.location,
    notes: ev.notes,
    done: !!ev.done,
  }
}

export function CalendarPanel({ onClose }: { onClose: () => void }) {
  const { toast, confirm } = useApp()
  const wry = useWry()
  const [anchor, setAnchor] = useState(() => new Date())
  const [events, setEvents] = useState<CalendarEvent[]>([])
  const [filter, setFilter] = useState<EventCategory | ''>('')
  const [search, setSearch] = useState('')
  const [view, setView] = useState<'month' | 'agenda'>(() =>
    window.matchMedia('(max-width: 760px)').matches ? 'agenda' : 'month',
  )
  const [draft, setDraft] = useState<Draft | null>(null)
  const [askText, setAskText] = useState('')
  const [asking, setAsking] = useState(false)
  const [assistantReply, setAssistantReply] = useState('')
  const titleRef = useRef<HTMLInputElement>(null)

  const days = useMemo(() => monthGrid(anchor), [anchor])
  const rangeStart = ymd(days[0])
  const rangeEnd = ymd(days[days.length - 1])
  const todayKey = ymd(new Date())

  const load = async () => {
    try {
      setEvents(await api.listEvents(rangeStart, rangeEnd))
    } catch (e) {
      toast((e as Error).message, 'error')
    }
  }

  useEffect(() => {
    void load()
  }, [rangeStart, rangeEnd])

  useEffect(() => {
    if (draft) window.setTimeout(() => titleRef.current?.focus(), 0)
  }, [draft?.id, draft?.date])

  const visible = useMemo(() => {
    const q = search.trim().toLowerCase()
    return events.filter(
      (e) =>
        (!filter || e.category === filter) &&
        (!q || `${e.title} ${e.location} ${e.notes}`.toLowerCase().includes(q)),
    )
  }, [events, filter, search])

  const byDay = useMemo(() => {
    const map = new Map<string, CalendarEvent[]>()
    for (const ev of visible) {
      const start = parseDay(ev.start)
      const end = ev.end ? parseDay(ev.end) : start
      for (let d = start, n = 0; d <= end && n < 62; d = addDays(d, 1), n++) {
        const k = ymd(d)
        map.set(k, [...(map.get(k) ?? []), ev])
      }
    }
    for (const list of map.values()) {
      list.sort((a, b) => Number(b.all_day) - Number(a.all_day) || a.start.localeCompare(b.start))
    }
    return map
  }, [visible])

  const agenda = useMemo(() => {
    const monthStart = ymd(new Date(anchor.getFullYear(), anchor.getMonth(), 1))
    const monthEnd = ymd(new Date(anchor.getFullYear(), anchor.getMonth() + 1, 0))
    return [...byDay.entries()].filter(([k]) => k >= monthStart && k <= monthEnd).sort(([a], [b]) => a.localeCompare(b))
  }, [byDay, anchor])

  const shiftMonth = (n: number) => setAnchor((a) => new Date(a.getFullYear(), a.getMonth() + n, 1))

  const saveDraft = async (e: FormEvent) => {
    e.preventDefault()
    if (!draft || !draft.title.trim()) return
    const start = draft.allDay ? draft.date : `${draft.date}T${draft.startTime || '09:00'}`
    const endDay = draft.endDate || draft.date
    const end = draft.allDay
      ? draft.endDate && draft.endDate > draft.date
        ? draft.endDate
        : null
      : draft.endTime
        ? `${endDay}T${draft.endTime}`
        : null
    const payload = {
      title: draft.title.trim(),
      category: draft.category,
      start,
      end,
      all_day: draft.allDay ? 1 : 0,
      location: draft.location,
      notes: draft.notes,
      done: draft.done ? 1 : 0,
    }
    try {
      if (draft.id) await api.updateEvent(draft.id, payload)
      else await api.createEvent(payload)
      setDraft(null)
      await load()
      toast(draft.id ? 'Event updated' : 'Event added')
    } catch (err) {
      toast((err as Error).message, 'error')
    }
  }

  const deleteDraft = async () => {
    if (!draft?.id) return
    if (!await confirm(`Delete "${draft.title}"?`)) return
    try {
      await api.deleteEvent(draft.id)
      setDraft(null)
      await load()
      toast('Event deleted')
    } catch (err) {
      toast((err as Error).message, 'error')
    }
  }

  const toggleDone = async (ev: CalendarEvent) => {
    try {
      await api.updateEvent(ev.id, { done: ev.done ? 0 : 1 })
      await load()
    } catch (err) {
      toast((err as Error).message, 'error')
    }
  }

  const ask = async (e: FormEvent) => {
    e.preventDefault()
    const text = askText.trim()
    if (!text) return
    setAsking(true)
    try {
      const res = await api.calendarAssist(text)
      setAskText('')
      setAssistantReply(res.reply + (res.errors.length ? ` (Skipped: ${res.errors.join('; ')})` : ''))
      const firstNew = res.changes.find((c) => c.op === 'create')?.event
      if (firstNew) setAnchor(parseDay(firstNew.start))
      await load()
    } catch (err) {
      toast((err as Error).message, 'error')
    } finally {
      setAsking(false)
    }
  }

  const chip = (ev: CalendarEvent, compact = false) => (
    <button
      key={ev.id}
      type="button"
      className="event-chip"
      data-category={ev.category}
      data-done={String(!!ev.done)}
      onClick={(e) => {
        e.stopPropagation()
        setDraft(draftFromEvent(ev))
      }}
      title={`${ev.title}, ${timeLabel(ev)}${ev.location ? `, ${ev.location}` : ''}`}
    >
      <span className="event-chip-title">{ev.title}</span>
      {!compact && <span className="event-chip-meta">{timeLabel(ev)}</span>}
      {!compact && ev.location && <span className="event-chip-meta">{ev.location}</span>}
    </button>
  )

  const monthName = anchor.toLocaleDateString(undefined, { month: 'long' })
  const isThisMonth = anchor.getFullYear() === new Date().getFullYear() && anchor.getMonth() === new Date().getMonth()

  const headerExtra = (
    <div className="segmented" role="radiogroup" aria-label="Calendar view">
      {(['month', 'agenda'] as const).map((v) => (
        <button key={v} type="button" role="radio" aria-checked={view === v} onClick={() => setView(v)}>
          {v === 'month' ? 'Month' : 'Agenda'}
        </button>
      ))}
    </div>
  )

  return (
    <PanelShell title="Calendar" onClose={onClose} headerExtra={headerExtra} className="panel-calendar">
      <div className="cal-toolbar">
        <div className="cal-nav">
          <button type="button" className="icon-button" onClick={() => shiftMonth(-1)} aria-label="Previous month">
            <Icon name="chevronLeft" />
          </button>
          <button type="button" onClick={() => setAnchor(new Date())} disabled={isThisMonth}>
            Today
          </button>
          <button type="button" className="icon-button" onClick={() => shiftMonth(1)} aria-label="Next month">
            <Icon name="chevronRight" />
          </button>
        </div>
        <input
          type="search"
          className="cal-search"
          placeholder="Search events"
          aria-label="Search events"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        <div className="cal-filters" role="radiogroup" aria-label="Filter by type">
          <button type="button" role="radio" aria-checked={filter === ''} onClick={() => setFilter('')}>
            All
          </button>
          {EVENT_CATEGORIES.map((c) => (
            <button
              key={c.id}
              type="button"
              role="radio"
              aria-checked={filter === c.id}
              data-category={c.id}
              onClick={() => setFilter(filter === c.id ? '' : c.id)}
            >
              <span className="swatch" aria-hidden="true" />
              {c.label}
            </button>
          ))}
        </div>
        <button type="button" className="btn-primary" onClick={() => setDraft(emptyDraft(isThisMonth ? todayKey : ymd(anchor)))}>
          <Icon name="plus" size={16} />
          Add event
        </button>
      </div>

      <form className="cal-ask" onSubmit={ask}>
        <Icon name="sparkle" size={16} />
        <input
          type="text"
          placeholder='Ask the assistant: "Gym every Mon and Thu at 7am this month" or "Move the dentist to Friday"'
          aria-label="Ask the assistant to change your calendar"
          value={askText}
          onChange={(e) => setAskText(e.target.value)}
          disabled={asking}
        />
        <button type="submit" disabled={asking || !askText.trim()}>
          {asking ? 'Working…' : 'Apply'}
        </button>
      </form>
      {assistantReply && (
        <p className="cal-reply" role="status">
          {assistantReply}{' '}
          <button type="button" className="link-button" onClick={() => setAssistantReply('')}>
            Dismiss
          </button>
        </p>
      )}

      {view === 'month' ? (
        <div className="cal-month">
          <h3 className="cal-month-name">
            {monthName} <span>{anchor.getFullYear()}</span>
          </h3>
          <div className="cal-grid" role="grid" aria-label={`${monthName} ${anchor.getFullYear()}`}>
            <div className="cal-weekdays" role="row">
              {WEEKDAYS.map((d) => (
                <div key={d} role="columnheader" className="cal-weekday">
                  <span className="wd-long">{d}</span>
                  <span className="wd-short" aria-hidden="true">
                    {d.slice(0, 3)}
                  </span>
                </div>
              ))}
            </div>
            <div className="cal-cells">
              {days.map((d) => {
                const k = ymd(d)
                const list = byDay.get(k) ?? []
                const inMonth = d.getMonth() === anchor.getMonth()
                return (
                  <div
                    key={k}
                    role="gridcell"
                    className="cal-cell"
                    data-in-month={String(inMonth)}
                    data-today={String(k === todayKey)}
                    onClick={() => setDraft(emptyDraft(k))}
                  >
                    <span className="cal-num" aria-label={d.toDateString()}>
                      {d.getDate()}
                    </span>
                    <div className="cal-events">
                      {list.slice(0, 3).map((ev) => chip(ev))}
                      {list.length > 3 && (
                        <button
                          type="button"
                          className="cal-more"
                          onClick={(e) => {
                            e.stopPropagation()
                            setView('agenda')
                          }}
                        >
                          +{list.length - 3} more
                        </button>
                      )}
                    </div>
                  </div>
                )
              })}
            </div>
          </div>
        </div>
      ) : (
        <div className="cal-agenda">
          <h3 className="cal-month-name">
            {monthName} <span>{anchor.getFullYear()}</span>
          </h3>
          {agenda.length === 0 ? (
            <p className="muted">{wry('Nothing scheduled this month. Add an event or ask the assistant.', 'Nothing scheduled this month. Enjoy it while it lasts.')}</p>
          ) : (
            agenda.map(([k, list]) => {
              const d = parseDay(k)
              return (
                <section key={k} className="agenda-day" data-today={String(k === todayKey)}>
                  <div className="agenda-date">
                    <span className="cal-num">{d.getDate()}</span>
                    <span>{d.toLocaleDateString(undefined, { weekday: 'long' })}</span>
                  </div>
                  <ul>
                    {list.map((ev) => (
                      <li key={ev.id}>
                        <label className="agenda-check" title={ev.done ? 'Mark as not done' : 'Mark as done'}>
                          <input type="checkbox" checked={!!ev.done} onChange={() => void toggleDone(ev)} />
                          <span className="sr-only">Done</span>
                        </label>
                        {chip(ev)}
                      </li>
                    ))}
                  </ul>
                </section>
              )
            })
          )}
        </div>
      )}

      {draft && (
        <div className="drawer-scrim" onClick={() => setDraft(null)}>
          <form
            className="drawer"
            role="dialog"
            aria-modal="true"
            aria-label={draft.id ? 'Edit event' : 'New event'}
            onSubmit={saveDraft}
            onClick={(e) => e.stopPropagation()}
            data-escape-local
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                e.preventDefault()
                setDraft(null)
              }
            }}
          >
            <div className="drawer-head">
              <h3>{draft.id ? 'Edit event' : 'New event'}</h3>
              <button type="button" className="icon-button" onClick={() => setDraft(null)} aria-label="Close">
                <Icon name="close" />
              </button>
            </div>
            <label className="field">
              <span>Title</span>
              <input
                ref={titleRef}
                required
                value={draft.title}
                onChange={(e) => setDraft({ ...draft, title: e.target.value })}
                placeholder="What is it?"
              />
            </label>
            <div className="field">
              <span>Type</span>
              <div className="cal-filters" role="radiogroup" aria-label="Event type">
                {EVENT_CATEGORIES.map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    role="radio"
                    aria-checked={draft.category === c.id}
                    data-category={c.id}
                    onClick={() => setDraft({ ...draft, category: c.id })}
                  >
                    <span className="swatch" aria-hidden="true" />
                    {c.label}
                  </button>
                ))}
              </div>
            </div>
            <div className="field-row">
              <label className="field">
                <span>Date</span>
                <input type="date" required value={draft.date} onChange={(e) => setDraft({ ...draft, date: e.target.value })} />
              </label>
              <label className="field">
                <span>Ends (optional)</span>
                <input
                  type="date"
                  min={draft.date}
                  value={draft.endDate}
                  onChange={(e) => setDraft({ ...draft, endDate: e.target.value })}
                />
              </label>
            </div>
            <label className="switch">
              <input type="checkbox" checked={draft.allDay} onChange={(e) => setDraft({ ...draft, allDay: e.target.checked })} />
              <span>
                <strong>All day</strong>
              </span>
            </label>
            {!draft.allDay && (
              <div className="field-row">
                <label className="field">
                  <span>Starts</span>
                  <input type="time" value={draft.startTime} onChange={(e) => setDraft({ ...draft, startTime: e.target.value })} />
                </label>
                <label className="field">
                  <span>Ends</span>
                  <input type="time" value={draft.endTime} onChange={(e) => setDraft({ ...draft, endTime: e.target.value })} />
                </label>
              </div>
            )}
            <label className="field">
              <span>Place</span>
              <input value={draft.location} onChange={(e) => setDraft({ ...draft, location: e.target.value })} placeholder="Optional" />
            </label>
            <label className="field">
              <span>Notes</span>
              <textarea rows={3} value={draft.notes} onChange={(e) => setDraft({ ...draft, notes: e.target.value })} />
            </label>
            {draft.id && (
              <label className="switch">
                <input type="checkbox" checked={draft.done} onChange={(e) => setDraft({ ...draft, done: e.target.checked })} />
                <span>
                  <strong>Done</strong>
                </span>
              </label>
            )}
            <div className="drawer-actions">
              {draft.id && (
                <button type="button" className="btn-danger" onClick={() => void deleteDraft()}>
                  Delete
                </button>
              )}
              <span className="spacer" />
              <button type="button" onClick={() => setDraft(null)}>
                Cancel
              </button>
              <button type="submit" className="btn-primary" disabled={!draft.title.trim()}>
                {draft.id ? 'Save changes' : 'Add event'}
              </button>
            </div>
          </form>
        </div>
      )}
    </PanelShell>
  )
}

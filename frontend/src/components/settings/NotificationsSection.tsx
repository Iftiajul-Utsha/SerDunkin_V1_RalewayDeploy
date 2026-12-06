import { useEffect, useState } from 'react'
import { api } from '../../api'
import { disablePush, enablePush, pushState, type PushState } from '../../push'
import { useApp } from '../../state/AppContext'
import { Icon } from '../ui'
import { Section, Segmented, Toggle } from './common'

const KINDS: Array<{ key: string; title: string; description: string }> = [
  { key: 'notify_tokens', title: 'Running low on tokens', description: 'When today\'s estimated token use reaches your warning level, and when the daily limit is hit.' },
  { key: 'notify_keys', title: 'AI key limits', description: 'When a key is rate-limited, rejected or out of quota, and when every key of a provider is paused.' },
  { key: 'notify_todos', title: 'Calendar items and to-dos', description: 'Shortly before a timed item starts, and a morning reminder for all-day items.' },
  { key: 'notify_research', title: 'Research finished', description: 'When a report or a deep research run is ready.' },
]

export function NotificationsSection({
  settings,
  save,
}: {
  settings: Record<string, string>
  save: (patch: Record<string, string>, message?: string) => Promise<void>
}) {
  const { toast } = useApp()
  const [push, setPush] = useState<PushState | null>(null)
  const [devices, setDevices] = useState<number | null>(null)
  const [busy, setBusy] = useState(false)
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone

  const refresh = async () => {
    setPush(await pushState())
    try {
      setDevices((await api.pushConfig()).devices)
    } catch {
      setDevices(null)
    }
  }
  useEffect(() => {
    void refresh()
  }, [])

  const run = async (fn: () => Promise<unknown>, done: string) => {
    setBusy(true)
    try {
      await fn()
      toast(done)
    } catch (e) {
      toast((e as Error).message, 'error')
    } finally {
      setBusy(false)
      void refresh()
    }
  }

  const test = () =>
    run(async () => {
      const r = await api.sendTestNotification()
      if (!r.devices) throw new Error('No device is subscribed yet. Turn notifications on for this device first.')
      if ((r.push.sent ?? 0) === 0) throw new Error('The test could not be delivered. Check the device is online and try again.')
    }, 'Test sent. It should arrive within a few seconds.')

  const needsInstall = !!push && push.ios && !push.standalone
  const blocked = !!push && !push.supported
  const insecure = !!push && !push.secure
  const denied = push?.permission === 'denied'

  return (
    <>
      <Section
        title="When you open the app"
        description="The reliable way to be told what is unfinished. It works even if the server was asleep, because it looks at your data the moment you arrive."
      >
        <Toggle
          checked={settings.open_summary !== 'false'}
          onChange={(v) => void save({ open_summary: v ? 'true' : 'false' }, 'Saved')}
          title="Show a pop-up of unfinished items"
          description="Overdue tasks, deadlines and reminders, what is still ahead today, unread alerts, and memory suggestions to review."
        />
      </Section>

      <Section
        title="This device"
        description="Notifications are sent to each device you turn them on for. On an iPhone, they only work when Sir Dunkin is added to the Home Screen."
      >
        <div className="device-card glass-inset">
          <span className="device-icon" aria-hidden="true">
            <Icon name="bell" size={22} />
          </span>
          <div className="device-body">
            <strong>
              {!push
                ? 'Checking…'
                : push.subscribed
                  ? 'Notifications are on for this device'
                  : needsInstall
                    ? 'Add Sir Dunkin to your Home Screen first'
                    : insecure
                      ? 'This page needs HTTPS'
                      : blocked
                        ? "This browser can't receive notifications"
                        : denied
                          ? 'Notifications are blocked for this site'
                          : 'Notifications are off for this device'}
            </strong>
            <small className="muted">
              {push?.subscribed
                ? `${devices ?? 1} device${devices === 1 ? '' : 's'} will receive alerts, even when the app is closed.`
                : needsInstall
                  ? 'iOS only allows push for apps on the Home Screen. Follow the steps below, then open Sir Dunkin from its icon.'
                  : insecure
                    ? 'Browsers only allow notifications on secure (https) addresses. Open the app through your domain.'
                    : denied
                      ? 'Allow notifications for this site in your browser or iPhone Settings, then come back and press the button.'
                      : blocked
                        ? 'Try a current version of Safari, Chrome or Edge.'
                        : 'Press the button, then allow notifications when your device asks.'}
            </small>
          </div>
          <div className="row-actions">
            {push?.subscribed ? (
              <>
                <button type="button" className="btn-primary" disabled={busy} onClick={() => void test()}>
                  Send a test
                </button>
                <button type="button" disabled={busy} onClick={() => void run(disablePush, 'Notifications turned off for this device')}>
                  Turn off
                </button>
              </>
            ) : (
              <button
                type="button"
                className="btn-primary"
                disabled={busy || blocked || insecure || needsInstall || denied}
                onClick={() => void run(enablePush, 'Notifications turned on for this device')}
              >
                Turn on
              </button>
            )}
          </div>
        </div>
        <details className="advanced">
          <summary>How to get notifications on an iPhone</summary>
          <ol className="howto">
            <li>Open this app in <strong>Safari</strong> using its web address (it must start with https).</li>
            <li>Tap the <strong>Share</strong> button, then <strong>Add to Home Screen</strong>, then <strong>Add</strong>.</li>
            <li>Open Sir Dunkin from the new <strong>Home Screen icon</strong> (not from Safari).</li>
            <li>Go to Settings, Notifications, press <strong>Turn on</strong> and tap <strong>Allow</strong>.</li>
            <li>Press <strong>Send a test</strong>. It needs iOS 16.4 or newer.</li>
          </ol>
        </details>
      </Section>

      <Section title="What to tell me about" description="Alerts always appear in the bell. These switches decide which ones exist at all.">
        {KINDS.map((k) => (
          <Toggle
            key={k.key}
            checked={settings[k.key] !== 'false'}
            onChange={(v) => void save({ [k.key]: v ? 'true' : 'false' }, 'Saved')}
            title={k.title}
            description={k.description}
          />
        ))}
        <div className="pref-grid">
          <span className="pref-label">Token warning</span>
          <Segmented
            label="Warn when this share of today's tokens is used"
            value={settings.token_alert_pct || '80'}
            options={['60', '70', '80', '90'].map((n) => ({ id: n, label: `${n}%` }))}
            onChange={(v) => void save({ token_alert_pct: v }, 'Saved')}
          />
          <span className="pref-label">Heads-up before</span>
          <Segmented
            label="Minutes before a timed item"
            value={settings.todo_lead_minutes || '15'}
            options={['5', '15', '30', '60'].map((n) => ({ id: n, label: `${n} min` }))}
            onChange={(v) => void save({ todo_lead_minutes: v }, 'Saved')}
          />
          <span className="pref-label">All-day reminder</span>
          <Segmented
            label="Hour for all-day reminders"
            value={settings.todo_daily_hour || '8'}
            options={['6', '8', '9', '12'].map((n) => ({ id: n, label: `${n}:00` }))}
            onChange={(v) => void save({ todo_daily_hour: v }, 'Saved')}
          />
        </div>
      </Section>

      <Section title="Quiet hours" description="No push notifications are sent in this window. Alerts still wait in the bell.">
        <Toggle
          checked={settings.quiet_on === 'true'}
          onChange={(v) => void save({ quiet_on: v ? 'true' : 'false' }, 'Saved')}
          title="Pause push notifications at night"
        />
        <div className={`field-row${settings.quiet_on === 'true' ? '' : ' is-off'}`}>
          <label className="field">
            <span>From</span>
            <input type="time" value={settings.quiet_start || '22:00'} onChange={(e) => void save({ quiet_start: e.target.value })} />
          </label>
          <label className="field">
            <span>Until</span>
            <input type="time" value={settings.quiet_end || '07:00'} onChange={(e) => void save({ quiet_end: e.target.value })} />
          </label>
        </div>
      </Section>

      <Section
        title="Time zone"
        description="Calendar times are read in this zone, so reminders fire at the right moment even if the app runs on a server elsewhere."
      >
        <div className="inline-form">
          <code>{settings.timezone || 'Not set (the server clock is used)'}</code>
          <button
            type="button"
            className={settings.timezone === zone ? '' : 'btn-primary'}
            disabled={settings.timezone === zone}
            onClick={() => void save({ timezone: zone }, `Time zone set to ${zone}`)}
          >
            {settings.timezone === zone ? 'Matches this device' : `Use this device's (${zone})`}
          </button>
        </div>
      </Section>
    </>
  )
}

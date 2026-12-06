import { api } from './api'

/** Everything the page needs to know to offer notifications on this device. */
export interface PushState {
  supported: boolean
  secure: boolean
  ios: boolean
  standalone: boolean
  permission: NotificationPermission | 'unsupported'
  subscribed: boolean
}

export const isIOS = () =>
  /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)

export const isStandalone = () =>
  window.matchMedia('(display-mode: standalone)').matches || (navigator as unknown as { standalone?: boolean }).standalone === true

export const pushSupported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window

function keyToBytes(base64: string): Uint8Array<ArrayBuffer> {
  const padded = (base64 + '='.repeat((4 - (base64.length % 4)) % 4)).replace(/-/g, '+').replace(/_/g, '/')
  const raw = atob(padded)
  const out = new Uint8Array(new ArrayBuffer(raw.length))
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i)
  return out
}

/** Register the service worker (needed for push and for installing to the Home Screen). */
export async function registerServiceWorker(): Promise<ServiceWorkerRegistration | null> {
  if (!('serviceWorker' in navigator) || !window.isSecureContext) return null
  try {
    return await navigator.serviceWorker.register('/sw.js')
  } catch {
    return null
  }
}

export async function pushState(): Promise<PushState> {
  const supported = pushSupported()
  let subscribed = false
  if (supported && window.isSecureContext) {
    try {
      const reg = await navigator.serviceWorker.getRegistration()
      subscribed = !!(await reg?.pushManager.getSubscription())
    } catch {
      subscribed = false
    }
  }
  return {
    supported,
    secure: window.isSecureContext,
    ios: isIOS(),
    standalone: isStandalone(),
    permission: 'Notification' in window ? Notification.permission : 'unsupported',
    subscribed,
  }
}

/** Ask permission (must be called from a click), subscribe this device, and tell the server. */
export async function enablePush(): Promise<void> {
  if (!pushSupported()) throw new Error("This browser can't receive push notifications.")
  const permission = await Notification.requestPermission()
  if (permission !== 'granted') throw new Error('Notifications are blocked for this site. Allow them in your device settings, then try again.')
  const reg = (await registerServiceWorker()) ?? (await navigator.serviceWorker.ready)
  await navigator.serviceWorker.ready
  const cfg = await api.pushConfig()
  let sub = await reg.pushManager.getSubscription()
  if (sub) {
    // A subscription made with an older server key cannot receive our messages: replace it.
    const current = sub.options.applicationServerKey ? new Uint8Array(sub.options.applicationServerKey) : null
    const wanted = keyToBytes(cfg.public_key)
    if (!current || current.length !== wanted.length || current.some((b, i) => b !== wanted[i])) {
      await sub.unsubscribe()
      sub = null
    }
  }
  sub ??= await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyToBytes(cfg.public_key) })
  await api.pushSubscribe(sub.toJSON(), navigator.userAgent)
}

export async function disablePush(): Promise<void> {
  const reg = await navigator.serviceWorker.getRegistration()
  const sub = await reg?.pushManager.getSubscription()
  if (sub) {
    await api.pushUnsubscribe(sub.endpoint).catch(() => undefined)
    await sub.unsubscribe()
  }
}

/** Show the unread count on the Home Screen icon where the platform allows it. */
export function setAppBadge(count: number): void {
  const nav = navigator as unknown as { setAppBadge?: (n?: number) => Promise<void>; clearAppBadge?: () => Promise<void> }
  if (count > 0) void nav.setAppBadge?.(count).catch(() => undefined)
  else void nav.clearAppBadge?.().catch(() => undefined)
}

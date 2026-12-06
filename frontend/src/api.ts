import type {
  CalendarEvent,
  ChatMode,
  ConnectionInfo,
  DigestItem,
  HealthResult,
  MemoryItem,
  MemoryOverview,
  Message,
  NotificationItem,
  ModelInfo,
  NoteItem,
  CustomProvider,
  ProviderKey,
  ResearchDetail,
  ResearchItem,
  ProvidersOverview,
  RouterOverview,
  ResearchSource,
  Skill,
  Session,
  SessionFile,
  SessionFileSummary,
  AttachmentMeta,
  AttentionSummary,
  LabResult,
  LabState,
} from './types'

let onUnauthorized: (() => void) | null = null

export function setUnauthorizedHandler(fn: () => void) {
  onUnauthorized = fn
}

async function req<T>(url: string, init?: RequestInit): Promise<T> {
  const resp = await fetch(url, {
    credentials: 'same-origin',
    ...init,
    headers: {
      ...(init?.body && !(init.body instanceof FormData) ? { 'Content-Type': 'application/json' } : {}),
      ...(init?.headers || {}),
    },
  })
  if (resp.status === 401 && !url.startsWith('/api/auth/')) {
    onUnauthorized?.()
    throw new Error('Authentication required')
  }
  if (!resp.ok) {
    let detail = `HTTP ${resp.status}`
    try {
      const data = await resp.json()
      detail = data.detail || data.error || detail
    } catch {
      // ignore
    }
    const err = new Error(detail) as Error & { status?: number; retryAfter?: number }
    err.status = resp.status
    const ra = resp.headers.get('Retry-After')
    if (ra) err.retryAfter = Number(ra)
    throw err
  }
  return resp.json() as Promise<T>
}

export const api = {
  authStatus: () => req<{ authenticated: boolean }>('/api/auth/status'),

  login: async (password: string) => {
    const resp = await fetch('/api/auth/login', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password }),
    })
    const data = await resp.json().catch(() => ({}))
    return { status: resp.status, ...data } as {
      status: number
      ok?: boolean
      detail?: string
      attempts?: number
      remaining?: number
      retryAfter?: number
    }
  },

  logout: () => req<{ ok: boolean }>('/api/auth/logout', { method: 'POST' }),

  changePassword: (current: string, newPassword: string) =>
    req<{ ok: boolean }>('/api/auth/change-password', {
      method: 'POST',
      body: JSON.stringify({ current, new: newPassword }),
    }),

  connections: () =>
    req<{ connections: ConnectionInfo[]; models: ModelInfo[] }>('/api/connections'),

  updateConnections: (patch: {
    nvidia?: string
    elevenlabs?: string
    gemini?: string
    elevenlabs_voice_id?: string
  }) =>
    req<{ connections: ConnectionInfo[]; models: ModelInfo[] }>('/api/connections', {
      method: 'PUT',
      body: JSON.stringify(patch),
    }),

  voiceWsUrl: (sessionId: string | null, memoryEnabled = true) => {
    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:'
    const params = new URLSearchParams()
    if (sessionId) params.set('session_id', sessionId)
    params.set('memory', String(memoryEnabled))
    return `${proto}//${window.location.host}/ws/voice?${params.toString()}`
  },

  getSettings: () => req<Record<string, string>>('/api/settings'),

  putSettings: (patch: Record<string, string>) =>
    req<Record<string, string>>('/api/settings', {
      method: 'PUT',
      body: JSON.stringify(patch),
    }),

  listSessions: (q = '') =>
    req<Session[]>(`/api/sessions${q ? `?q=${encodeURIComponent(q)}` : ''}`),

  createSession: (title?: string) =>
    req<Session>('/api/sessions', {
      method: 'POST',
      body: JSON.stringify({ title }),
    }),

  renameSession: (id: string, title: string) =>
    req<Session>(`/api/sessions/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify({ title }),
    }),

  deleteSession: (id: string) =>
    req<{ ok: boolean }>(`/api/sessions/${encodeURIComponent(id)}`, { method: 'DELETE' }),

  getMessages: (sessionId: string) =>
    req<Message[]>(`/api/sessions/${encodeURIComponent(sessionId)}/messages`),

  streamChat: async (
    payload: {
      session_id: string | null
      message: string
      memory_enabled: boolean
      thinking: boolean
      model_id?: string
      mode?: ChatMode
      research_id?: string | null
      deep?: boolean
      attachments?: string[]
    },
    signal: AbortSignal,
    onEvent: (event: string, data: Record<string, unknown>) => void,
  ) => {
    const resp = await fetch('/api/chat', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal,
    })
    if (resp.status === 401) {
      onUnauthorized?.()
      throw new Error('Authentication required')
    }
    if (!resp.ok || !resp.body) {
      const data = await resp.json().catch(() => ({}))
      throw new Error(data.detail || `HTTP ${resp.status}`)
    }
    const reader = resp.body.getReader()
    const decoder = new TextDecoder()
    let buffer = ''
    while (true) {
      const { value, done } = await reader.read()
      if (done) break
      buffer += decoder.decode(value, { stream: true })
      const blocks = buffer.split('\n\n')
      buffer = blocks.pop() || ''
      for (const block of blocks) {
        let evName = 'message'
        let evData = '{}'
        for (const line of block.split('\n')) {
          if (line.startsWith('event:')) evName = line.slice(6).trim()
          else if (line.startsWith('data:')) evData = line.slice(5).trim()
        }
        try {
          onEvent(evName, JSON.parse(evData))
        } catch {
          // ignore malformed SSE chunk
        }
      }
    }
  },

  speak: async (text: string): Promise<Blob> => {
    const resp = await fetch('/api/speak', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text }),
    })
    if (resp.status === 401) {
      onUnauthorized?.()
      throw new Error('Authentication required')
    }
    if (!resp.ok) {
      const data = await resp.json().catch(() => ({}))
      throw new Error(data.detail || `HTTP ${resp.status}`)
    }
    return resp.blob()
  },

  listMemories: (params: { q?: string; category?: string; status?: string } = {}) => {
    const sp = new URLSearchParams()
    if (params.q) sp.set('q', params.q)
    if (params.category) sp.set('category', params.category)
    if (params.status) sp.set('status', params.status)
    const qs = sp.toString()
    return req<MemoryItem[]>(`/api/memories${qs ? `?${qs}` : ''}`)
  },

  createMemory: (data: { text: string; category?: string; pinned?: boolean }) =>
    req<MemoryItem>('/api/memories', { method: 'POST', body: JSON.stringify(data) }),

  updateMemory: (id: string, data: Partial<{ text: string; category: string; pinned: boolean }>) =>
    req<MemoryItem>(`/api/memories/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(data),
    }),

  labStatus: () => req<{ state: LabState; results: LabResult[] }>('/api/lab'),
  labRun: (models?: string[]) => req<{ state: LabState }>('/api/lab/run', { method: 'POST', body: JSON.stringify({ models, voice: true }) }),
  labDropFailed: () => req<{ removed: string[] }>('/api/lab/drop-failed', { method: 'POST', body: '{}' }),
  labRestore: () => req<{ ok: boolean }>('/api/lab/restore', { method: 'POST', body: '{}' }),
  uploadAttachment: (name: string, mime: string, data: string) =>
    req<AttachmentMeta>('/api/attachments', { method: 'POST', body: JSON.stringify({ name, mime, data }) }),
  deleteAttachment: (id: string) => req<{ ok: boolean }>(`/api/attachments/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  attachmentUrl: (id: string) => `/api/attachments/${encodeURIComponent(id)}`,
  deleteMemory: (id: string) =>
    req<{ ok: boolean }>(`/api/memories/${encodeURIComponent(id)}`, { method: 'DELETE' }),

  approveMemory: (id: string) =>
    req<MemoryItem>(`/api/memories/${encodeURIComponent(id)}/approve`, { method: 'POST' }),

  rejectMemory: (id: string) =>
    req<{ ok: boolean }>(`/api/memories/${encodeURIComponent(id)}/reject`, { method: 'POST' }),

  exportMemories: () => req<MemoryItem[]>('/api/memories/export'),

  importMemories: (items: unknown[]) =>
    req<{ imported: number }>('/api/memories/import', {
      method: 'POST',
      body: JSON.stringify(items),
    }),

  clearMemories: () =>
    req<{ ok: boolean }>('/api/memories', {
      method: 'DELETE',
      body: JSON.stringify({ confirm: 'DELETE' }),
    }),

  usageReport: (days = 30) =>
    req<{
      days: number
      by_provider: Array<{ provider: string; unit_type: string; calls: number; ok_calls: number; total_units: number }>
      by_day: Array<{ day: string; provider: string; unit_type: string; calls: number; total_units: number }>
      elevenlabs_allowance_chars: number
    }>(`/api/reports/usage?days=${days}`),

  latencyReport: () =>
    req<{
      averages: Array<{ provider: string; calls: number; avg_first_ms: number | null; avg_total_ms: number | null }>
      recent: Array<{
        id: string
        ts: string
        provider: string
        kind: string
        ok: number
        http_status: number | null
        first_ms: number | null
        total_ms: number | null
        units: number
        unit_type: string
      }>
    }>('/api/reports/latency'),

  healthCheck: (text?: string) =>
    req<{ results: HealthResult[] }>('/api/health/check', {
      method: 'POST',
      body: JSON.stringify({ text }),
    }),

  createDigest: (period: 'day' | 'week') =>
    req<DigestItem>('/api/digests', {
      method: 'POST',
      body: JSON.stringify({ period }),
    }),

  listDigests: () => req<DigestItem[]>('/api/digests'),

  exportDigestText: async (id: string, format: 'md' | 'json') => {
    const resp = await fetch(`/api/digests/${encodeURIComponent(id)}/export?format=${format}`, {
      credentials: 'same-origin',
    })
    if (resp.status === 401) {
      onUnauthorized?.()
      throw new Error('Authentication required')
    }
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`)
    return resp.text()
  },

  exportAll: () => req<Record<string, unknown>>('/api/export'),

  importAll: (payload: unknown) =>
    req<{ ok: boolean; counts: Record<string, number> }>('/api/import', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  clearAllData: () =>
    req<{ ok: boolean }>('/api/data', {
      method: 'DELETE',
      body: JSON.stringify({ confirm: 'DELETE' }),
    }),

  // AI providers & key pools
  providers: () => req<ProvidersOverview>('/api/providers'),
  addProviderKey: (provider: string, key: string, label = '') =>
    req<ProviderKey>(`/api/providers/${encodeURIComponent(provider)}/keys`, {
      method: 'POST',
      body: JSON.stringify({ key, label }),
    }),
  updateProviderKey: (id: string, patch: { label?: string; reset?: boolean; move?: number }) =>
    req<{ ok: boolean }>(`/api/providers/keys/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify(patch) }),
  deleteProviderKey: (id: string) =>
    req<{ ok: boolean }>(`/api/providers/keys/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  testProviderKey: (id: string) =>
    req<{ ok: boolean; ms?: number; preview: string | null; error: string | null }>(
      `/api/providers/keys/${encodeURIComponent(id)}/test`,
      { method: 'POST' },
    ),
  createCustomProvider: (data: { name: string; base_url: string; models?: string[]; needs_key: boolean; key?: string }) =>
    req<CustomProvider>('/api/providers/custom', { method: 'POST', body: JSON.stringify(data) }),
  updateCustomProvider: (id: string, patch: Partial<{ name: string; base_url: string; models: string[]; needs_key: boolean }>) =>
    req<CustomProvider>(`/api/providers/custom/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify(patch) }),
  deleteCustomProvider: (id: string) =>
    req<{ ok: boolean }>(`/api/providers/custom/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  remoteModels: (id: string) => req<{ models: string[] }>(`/api/providers/custom/${encodeURIComponent(id)}/models`),

  routerOverview: () => req<RouterOverview>('/api/router/overview'),
  deepResearch: (id: string) =>
    req<{ models: Record<string, string>; papers: number; subquestions: string[] }>(
      `/api/research/${encodeURIComponent(id)}/deep`,
      { method: 'POST' },
    ),

  // Notifications & push
  attention: () => req<AttentionSummary>('/api/attention'),
  notifications: (limit = 40) => req<{ items: NotificationItem[]; unread: number }>(`/api/notifications?limit=${limit}`),
  markNotificationsRead: (ids?: string[]) =>
    req<{ ok: boolean; unread: number }>('/api/notifications/read', {
      method: 'POST',
      body: JSON.stringify(ids ? { ids } : { all: true }),
    }),
  clearNotifications: () => req<{ ok: boolean }>('/api/notifications', { method: 'DELETE' }),
  pushConfig: () => req<{ public_key: string; devices: number; subject: string }>('/api/push/config'),
  pushSubscribe: (subscription: PushSubscriptionJSON, user_agent: string) =>
    req<{ ok: boolean; devices: number }>('/api/push/subscribe', {
      method: 'POST',
      body: JSON.stringify({ subscription, user_agent }),
    }),
  pushUnsubscribe: (endpoint: string) =>
    req<{ ok: boolean; devices: number }>('/api/push/unsubscribe', { method: 'POST', body: JSON.stringify({ endpoint }) }),
  sendTestNotification: () =>
    req<{ ok: boolean; push: { sent?: number; failed?: number; gone?: number }; devices: number }>('/api/notifications/test', { method: 'POST' }),

  // Skills
  listSkills: () => req<Skill[]>('/api/skills'),
  createSkill: (data: Partial<Omit<Skill, 'modes'>> & { modes?: string | string[] }) =>
    req<Skill>('/api/skills', { method: 'POST', body: JSON.stringify(data) }),
  updateSkill: (id: string, patch: Partial<Omit<Skill, 'modes'>> & { modes?: string | string[] }) =>
    req<Skill>(`/api/skills/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify(patch) }),
  deleteSkill: (id: string) => req<{ ok: boolean }>(`/api/skills/${encodeURIComponent(id)}`, { method: 'DELETE' }),

  // Research desk
  listResearch: (q = '') => req<ResearchItem[]>(`/api/research${q ? `?q=${encodeURIComponent(q)}` : ''}`),
  createResearch: (title: string, question = '') =>
    req<ResearchItem>('/api/research', { method: 'POST', body: JSON.stringify({ title, question }) }),
  getResearch: (id: string) => req<ResearchDetail>(`/api/research/${encodeURIComponent(id)}`),
  updateResearch: (id: string, patch: Partial<Pick<ResearchItem, 'title' | 'question' | 'status'>>) =>
    req<ResearchItem>(`/api/research/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify(patch) }),
  deleteResearch: (id: string) =>
    req<{ ok: boolean }>(`/api/research/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  addResearchSource: (id: string, data: { content?: string; url?: string; kind?: string }) =>
    req<ResearchSource>(`/api/research/${encodeURIComponent(id)}/sources`, {
      method: 'POST',
      body: JSON.stringify(data),
    }),
  deleteResearchSource: (id: string, sourceId: string) =>
    req<{ ok: boolean }>(`/api/research/${encodeURIComponent(id)}/sources/${encodeURIComponent(sourceId)}`, {
      method: 'DELETE',
    }),
  writeResearchReport: (id: string) =>
    req<ResearchItem>(`/api/research/${encodeURIComponent(id)}/report`, { method: 'POST' }),

  searchScholarly: (q: string) =>
    req<{ query: string; results: Array<{ title: string; year: string; source: string; peer_reviewed: boolean; citation: string; url: string | null }> }>(
      '/api/research/search',
      { method: 'POST', body: JSON.stringify({ q }) },
    ),

  // Notes
  listNotes: (q = '') => req<NoteItem[]>(`/api/notes${q ? `?q=${encodeURIComponent(q)}` : ''}`),
  createNote: (content: string) => req<NoteItem>('/api/notes', { method: 'POST', body: JSON.stringify({ content }) }),
  updateNote: (id: string, patch: Partial<Pick<NoteItem, 'title' | 'content' | 'tags'>>) =>
    req<NoteItem>(`/api/notes/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify(patch) }),
  deleteNote: (id: string) => req<{ ok: boolean }>(`/api/notes/${encodeURIComponent(id)}`, { method: 'DELETE' }),

  // Calendar
  listEvents: (start: string, end: string) =>
    req<CalendarEvent[]>(`/api/events?start=${encodeURIComponent(start)}&end=${encodeURIComponent(end)}`),
  createEvent: (data: Partial<CalendarEvent>) =>
    req<CalendarEvent>('/api/events', { method: 'POST', body: JSON.stringify(data) }),
  updateEvent: (id: string, patch: Partial<CalendarEvent>) =>
    req<CalendarEvent>(`/api/events/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify(patch) }),
  deleteEvent: (id: string) => req<{ ok: boolean }>(`/api/events/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  calendarAssist: (text: string) =>
    req<{ reply: string; changes: Array<{ op: string; event: CalendarEvent }>; errors: string[] }>(
      '/api/calendar/assist',
      { method: 'POST', body: JSON.stringify({ text }) },
    ),

  // Memory overview & session files
  memoryOverview: () => req<MemoryOverview>('/api/memory/overview'),
  writeProfileSummary: () =>
    req<{ profile: string; profile_at: string }>('/api/memory/profile', { method: 'POST' }),
  listSessionFiles: (q = '') =>
    req<SessionFileSummary[]>(`/api/memory/sessions${q ? `?q=${encodeURIComponent(q)}` : ''}`),
  getSessionFile: (id: string) => req<SessionFile>(`/api/memory/sessions/${encodeURIComponent(id)}`),
  writeSessionFile: (id: string) =>
    req<{ id: string; memory_doc: string; memory_doc_at: string }>(`/api/memory/sessions/${encodeURIComponent(id)}`, {
      method: 'POST',
    }),
}

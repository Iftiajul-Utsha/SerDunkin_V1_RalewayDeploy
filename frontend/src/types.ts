export type AppState = 'locked' | 'unlocked'
export type PanelId = '' | 'chat' | 'research' | 'calendar' | 'memory' | 'digest' | 'settings'
export type ChatMode = 'chat' | 'research' | 'dump' | 'plan'
export type ShutterPhase = 'idle' | 'closing' | 'opening'
export type ObjectState = 'idle' | 'listening' | 'thinking' | 'speaking'

export interface Session {
  id: string
  title: string
  summary: string
  mode?: ChatMode
  research_id?: string | null
  created_at: string
  updated_at: string
}

export interface Message {
  id: string
  session_id: string
  role: 'user' | 'assistant'
  content: string
  source: 'text' | 'voice'
  first_token_ms: number | null
  total_ms: number | null
  truncated: number
  mode?: ChatMode
  created_at: string
  reasoning?: string
  /** JSON list of AttachmentMeta, as stored by the server */
  attachments?: string
}

export interface LabState {
  running: boolean
  done: number
  total: number
  current: string
  started_at: string | null
  finished_at: string | null
}

export interface LabResult {
  model_id: string
  label: string
  provider: string
  status: 'ok' | 'limited' | 'failed' | 'skipped'
  error: string
  latency_ms: number | null
  first_token_ms: number | null
  tokens_per_s: number | null
  iq_score: number | null
  iq_detail: Array<{ id: string; skill: string; ok: boolean; answer: string; ms?: number; error?: string }>
  vision: number | null
  context_tokens: number | null
  max_output_tokens: number | null
  limits: Record<string, unknown> & { headers?: Record<string, string>; published?: string }
  ran_at: string
}

export interface AttachmentMeta {
  id: string
  name: string
  mime: string
  kind: 'image' | 'pdf' | 'text'
  size: number
  pages?: number
  chars?: number
}

export interface MemoryItem {
  id: string
  text: string
  category: 'profile' | 'preferences' | 'projects' | 'other'
  pinned: number
  source: 'manual' | 'auto'
  status: 'active' | 'pending'
  session_id?: string | null
  created_at: string
  updated_at: string
}

export interface ConnectionInfo {
  provider: string
  status: 'loaded' | 'missing'
  masked: string
}

export interface ModelInfo {
  id: string
  label: string
  provider: string
  vision?: boolean
  provider_name?: string
  provider_id?: string
}

export interface HealthResult {
  provider: string
  ok: boolean
  httpStatus: number | null
  firstByteMs: number | null
  totalMs: number | null
  preview: string | null
  error: string | null
  audioBase64: string | null
  audioMime: string | null
}

export interface DigestItem {
  id: string
  period: 'day' | 'week'
  range_start: string
  range_end: string
  content: string
  created_at: string
}

export interface ToastItem {
  id: string
  message: string
  kind: 'info' | 'error'
}

export interface ResearchItem {
  id: string
  title: string
  question: string
  status: 'collecting' | 'ready' | 'archived'
  report: string
  report_at: string | null
  created_at: string
  updated_at: string
  source_count?: number
  chat_count?: number
}

export interface ResearchSource {
  id: string
  research_id: string
  kind: 'note' | 'link' | 'quote' | 'paper'
  content: string
  url: string
  created_at: string
}

export interface ResearchDetail extends ResearchItem {
  sources: ResearchSource[]
  chats: Array<{ id: string; title: string; updated_at: string; message_count: number }>
}

export interface NoteItem {
  id: string
  title: string
  content: string
  tidy: string
  tags: string
  session_id: string | null
  created_at: string
  updated_at: string
}

export type EventCategory = 'event' | 'task' | 'deadline' | 'reminder' | 'focus'

export interface CalendarEvent {
  id: string
  title: string
  start: string
  end: string | null
  all_day: number
  category: EventCategory
  location: string
  notes: string
  done: number
  source: 'manual' | 'ai'
  session_id: string | null
  created_at: string
  updated_at: string
}

export interface MemoryOverview {
  counts: Record<string, number>
  total: number
  pending: number
  pinned: MemoryItem[]
  recent: MemoryItem[]
  session_files: number
  sessions: number
  notes: number
  profile: string
  profile_at: string
}

export interface SessionFileSummary {
  id: string
  title: string
  mode: ChatMode
  summary: string
  memory_doc_at: string | null
  created_at: string
  updated_at: string
  message_count: number
  fact_count: number
  excerpt: string
}

export interface SessionFile extends Session {
  memory_doc: string
  memory_doc_at: string | null
  message_count: number
  facts: MemoryItem[]
  notes: NoteItem[]
  events: CalendarEvent[]
}

export interface ProviderKey {
  id: string
  label: string
  masked: string
  source: 'env' | 'saved'
  status: 'ok' | 'untested' | 'limited' | 'invalid'
  paused_until: string | null
  last_error: string
  last_used_at: string | null
}

export interface BuiltinProvider {
  id: 'gemini' | 'nvidia'
  name: string
  key_url: string
  env_var: string
  keys: ProviderKey[]
}

export interface CustomProvider {
  id: string
  name: string
  base_url: string
  models: string[]
  needs_key: boolean
  keys: ProviderKey[]
}

export interface ProviderPreset {
  id: string
  name: string
  base_url: string
  key_url: string
  needs_key: boolean
  hint: string
}

export interface ProvidersOverview {
  builtin: BuiltinProvider[]
  custom: CustomProvider[]
  presets: ProviderPreset[]
  models: ModelInfo[]
}

export interface Skill {
  id: string
  name: string
  instructions: string
  trigger: 'always' | 'modes' | 'keywords'
  modes: string
  keywords: string
  enabled: number
  position: number
  created_at: string
  updated_at: string
}

export interface RouterTask {
  id: string
  label: string
  description: string
  tier: 'fast' | 'balanced' | 'strong'
  optional: boolean
  value: string
  next_model: string | null
  explicit: boolean
}

export interface RouterModel {
  id: string
  label: string
  provider_name: string
  usable: boolean
  excluded: boolean
  speed: number
  strength: number
  vision: boolean
  recent_calls: number
}

export interface RouterOverview {
  tasks: RouterTask[]
  models: RouterModel[]
  usage: {
    used: number
    budget: number
    pct: number | null
    week: number
    by_model: Array<{ model: string; prompt: number; completion: number; calls: number }>
    by_task: Array<{ task: string; tokens: number; calls: number }>
  }
}

export interface AttentionItem {
  id: string
  title: string
  start: string
  all_day: number
  category: string
  location: string
}

export interface AttentionSummary {
  overdue: AttentionItem[]
  overdue_total: number
  today: AttentionItem[]
  today_total: number
  unread: number
  pending_memories: number
  total: number
  enabled: boolean
}

export interface NotificationItem {
  id: string
  kind: 'tokens' | 'keys' | 'todos' | 'research' | 'system'
  title: string
  body: string
  level: 'info' | 'warn' | 'success' | 'error'
  link: string
  created_at: string
  read_at: string | null
}

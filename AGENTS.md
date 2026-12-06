# Agent Guide

Read this file and `README.md` before changing the project. The running app is a
local-first React frontend served by a FastAPI backend.

## Project Map

- `main.py` — FastAPI app, auth and host/origin checks, REST routes, `/ws/voice`,
  SSE chat streaming, static frontend serving, and startup.
- `providers.py` — NVIDIA Nemotron and Gemini chat clients, the shared model
  registry, provider health checks, Gemini Live, and optional ElevenLabs TTS.
- `db.py` — SQLite schema, defaults, and persistence. The default database is
  `data/assistant.db`; this directory is local application data.
- `prompts.py` — chat prompt/context assembly, memory retrieval, and background
  summary/memory extraction.
- `auth.py`, `safety.py`, `reports.py` — authentication, input safety, and
  reporting helpers (plus backup export/import of every table).
- `workspace.py` — Research desk, notes (brain dumps), calendar events and the
  calendar assistant, memory overview and per-session memory files.
- `notify.py` — alerts (bell inbox + Web Push), scheduler loop, `/api/notifications*`
  and `/api/push/*`. Emit alerts only through `notify.emit(..., dedupe=...)`.
- `modelrouter.py`, `keypool.py`, `scholar.py`, `deepresearch.py` — task routing/Auto,
  key pool and failover, scholarly search, multi-step deep research.
- `attachments.py` — chat file uploads (images/PDF/text), extraction, `sees_images`.
- `benchmark.py` — Model lab: live per-model speed/IQ/vision/limits tests and "remove failed".
- `deps.py` — shared `json_body` dependency and JSON-from-model-reply parsing.
- Chat modes: `POST /api/chat` takes `mode` = `chat | research | dump | plan`.
  Research links the session to a research item and refreshes its report after
  each reply; dump saves a note with no model reply; plan asks the model for
  JSON calendar actions and applies them.
- `frontend/src/App.tsx` — React application composition and top-level routing.
- `frontend/src/api.ts` and `frontend/src/types.ts` — browser/server API
  contract and shared frontend types.
- `frontend/src/components/` — Chat, Research desk, Calendar, Memory,
  Settings (with `UsageReports` embedded), `ApertureShutter` (unlock
  animation), and `ui.tsx` (icons, chat-mode definitions, Markdown renderer).
- `frontend/src/state/AppContext.tsx` — shared application state.
- `frontend/src/push.ts`, `components/NotificationCenter.tsx`,
  `components/settings/NotificationsSection.tsx`, `public/sw.js` — notifications/PWA.
  Icons: `components/glyphs.ts` (generated) + `Icon` in `ui.tsx`. Never use
  `window.confirm/alert/prompt`; use `useApp().confirm`.
- Performance rules: never set frequently changing CSS variables on `<html>`; never
  resize the WebGL canvas on UI state changes; page switches go through `morph()`
  (one transition, contents render after the frame via `PanelShell`).
- `docs/DEPLOY.md` — domain, HTTPS, iPhone Home Screen and env vars.
- `frontend/src/voice/` — microphone/WebSocket session behavior.
- `scripts/smoke_test.py` — HTTP integration smoke test for a running server.
- `tests/` — offline check scripts (`run_all.py`, see `tests/README.md`), all on throwaway databases.
- `docs/HANDOFF.md` — status, decisions, live setup and prioritised backlog: read first, update last.

The backend serves the production frontend from `frontend/dist`. Rebuild it
after frontend changes before validating through `python main.py`.

## Important Flows

- Text chat: `ChatPanel` → `api.streamChat` → `POST /api/chat` →
  `prompts.build_chat_messages` → `providers.stream_chat` → SSE events.
- Model IDs come from `providers.AVAILABLE_MODELS`, returned by
  `GET /api/connections`. Keep that registry, `providers.DEFAULT_CHAT_MODEL`,
  and `db.DEFAULT_SETTINGS["chat_model"]` consistent when changing defaults.
- Provider errors are sent as SSE `error` events and shown to the user. Do not
  silently switch to another model or return a mock/success-shaped reply when a
  live provider fails. Exception: the model **"Auto"** (and tasks set to `auto`,
  see `modelrouter.py`) is explicitly a pool, so it may fall back to the next
  suitable model and says so with a `notice`. A specific model the user picked
  is never swapped.
- `POST /api/health/check` verifies Gemini and NVIDIA text-chat access. A
  configured key only means a value is present; it does not prove that the
  provider accepts it.
- Microphone conversations use the separate `/ws/voice` path. ElevenLabs is
  used only for optional speech playback and is excluded from chat health
  checks.
- SQLite persistence and migrations/default seeding are managed in `db.py`.
  Avoid editing or clearing `data/assistant.db` during development unless the
  task explicitly requires it.

## Local Development and Checks

From the repository root in PowerShell:

```powershell
.\.venv\Scripts\python.exe main.py
```

In another terminal, build and type-check the frontend:

```powershell
Set-Location frontend
npm run build
```

For the API smoke workflow, start the backend with `MOCK_PROVIDERS=1` and a
test-only `APP_PASSWORD`, then run:

```powershell
.\.venv\Scripts\python.exe scripts\smoke_test.py http://127.0.0.1:3000 <test-password>
```

Run the offline suites before finishing any backend change, and add a `tests/check_*.py`
for new logic:

```powershell
.\.venv\Scripts\python.exe tests\run_all.py
```

Run the smoke test against a disposable local database/server when possible:
it creates sessions and usage records. Mock-mode success proves application
routing only; it does not verify external provider credentials.

## Working agreements

- Update `docs/HANDOFF.md` (status table, decision log, update log, backlog) before finishing any task that
  changes features, architecture, UX decisions, tests or known issues.
- Edit source with the Edit tool, not shell heredocs (escape sequences get expanded on Windows).
- The owner logs in themselves; never type or read their password. Never read `.env` values.
- **The owner spends no money on any project:** suggest only free, preferably open-source options (trials and credits are not free long-term).
- Hosting decided (2026-12-07): Railway free tier + SQLite on a volume at `/app/data`, no reliance on push/reminders (the on-open pop-up is the alert path). See `docs/HANDOFF.md` section 10 before suggesting platforms.

## Secrets and External Services

- Never read out, paste into documentation, log, or commit `.env` values.
  `.env`, `data/`, virtual environments, `node_modules/`, and build output are
  ignored by `.gitignore`.
- Use `.env.example` for variable names and empty templates only. Runtime keys
  are `NVIDIA_API_KEY` and `GOOGLE_API_KEY`; `ELEVENLABS_API_KEY` is optional
  and only needed for speech playback.
- Real provider checks make external requests and can consume quota. Use the
  Settings connection test or a short direct check when live verification is
  explicitly needed. Report provider errors as blockers; do not claim a live
  integration works based only on key presence or mock tests.
- Keep health checks aligned with actual text-chat providers. Do not add
  ElevenLabs to the chat provider test workflow unless the requested scope
  explicitly changes.

# Sir Dunkin: Project Handoff

> **Repository layout (GitHub repo version 1):** this copy of the handoff lives in `docs/`. The app is at the repo
> root (no `WebApp/` folder any more): `main.py` and the other backend files, `frontend/`, `tests/`, `scripts/`,
> `Dockerfile`. Older log entries below were written before the move and may still say `WebApp/`; read that as
> "the repo root". `Designnnn-main/` (an unrelated landing-page template) and `DesignBook for Dunk/` (the source icon
> sheets) were left out of this repo on purpose and stay in the original project folder.

> **For any AI (or human) picking this project up.** Read this whole file, then
> `CLAUDE.md` and `AGENTS.md`. This file is the source of truth for the
> vision, decisions, current state and next steps. **Update it before you finish
> any task that changes features, architecture, UX decisions, tests or known
> issues.** Never put secrets or real personal data in it.

Last updated: 2026-12-07 (phase 4: icons, forged glass, notifications, attachments, Model lab,
smoothness pass; hosting choice pending).

## 0. Orientation in five minutes

| I want to... | Go to |
| --- | --- |
| understand what this is and why | section 1 |
| run it, test it, find files | sections 2 and 3, `tests/README.md` |
| know what works and what does not | sections 4, 7 and 9 |
| know why something was decided | section 5 (decision log) |
| see the owner's live setup (which model does what) | section 8 |
| know what to do next | section 10 (prioritised backlog) |
| deploy it | section 10 "Hosting decision" and `docs/DEPLOY.md` |
| explain it to a non-technical person | `GUIDE.md` |

Documents: `HANDOFF.md` (this), `GUIDE.md` (plain-language manual and roadmap), `CLAUDE.md`
(rules for Claude Code), `AGENTS.md` (agent guide, invariants), `README.md` (setup),
`docs/DEPLOY.md` (hosting, HTTPS, iPhone push), `tests/README.md` (checks).

---

## 1. Vision

**Names.** The product is **Sir Dunkin**. The assistant itself is nicknamed **DUNK** ("DUNK is ready",
"Message DUNK"). Use "Sir Dunkin" for the app (title, manifest, lock screen, notifications) and "DUNK" when the
assistant is the one speaking or being spoken to. Internal identifiers deliberately keep the old spelling so nothing
breaks: the folder name, `serdunkin_session` cookie, `serdunkin.*` loggers, `serdunkin-frontend` package and the
`serdunkin` preview name.

Sir Dunkin is a **personal, local-first AI assistant web app** for one user. It
talks to AI model providers through their APIs, and its job is to help the user
**collect everything they come across each day and organise it so it is easy to
reuse later**: research found on social media (reels, posts), loose thoughts,
facts about themselves, plans and deadlines.

Principles that drive decisions:

1. **Capture without friction.** One box on the home screen; the user picks the
   *kind* of conversation (Chat, Research, Brain dump, Plan) and the app does the
   organising. Files can be attached (images, PDFs, text).
2. **Organised output, not just chat logs.** Chats turn into reports, notes,
   calendar events and per-conversation memory files.
3. **Personal and tunable.** Tone, length, "about me", and reusable Skills
   shape every reply. (Plugins are planned for later, not built.)
4. **Resilient and cheap.** Several API keys per provider with automatic failover; any
   OpenAI-compatible provider can be added; each kind of task goes to a suitable model so free
   quotas last (Auto routing, per-task models with backup, token budget).
5. **Calm, smooth, glassy UI.** Everything floats as translucent glass over a
   live red-scanned 3D object. It must stay fast on a normal laptop.
6. **Private.** Local-first, password-locked, secrets stay on the machine. It can be put
   behind HTTPS on a domain (see `docs/DEPLOY.md`), still single-user.
7. **Proactive.** A bell and optional phone push tell the user about due items, low tokens,
   key limits and finished research.

The owner is a student/developer iterating on a draft; expect
big changes and prefer professional, current best practice over preserving the
draft. **Standing rule from the owner: spend no money on any project; use free and, where possible, open-source tools for everything (hosting, database, services).** Trials and credits (Railway's 30-day credit, Azure for Students credit) do not count as free long-term. A custom domain may be added later.

## 2. Stack, run, test

- **Backend:** Python 3.14 venv, FastAPI + uvicorn, SQLite (WAL, FTS5), httpx, pywebpush, pypdf.
  Binds `HOST:PORT` (default `127.0.0.1:3000`, falls back to 3001-3020).
- **Frontend:** React 18 + Vite + TypeScript, plain CSS (no UI library), WebGL background.
  Built to `frontend/dist`, served by FastAPI.
- **Providers:** Gemini, NVIDIA (built in), any OpenAI-compatible service (custom; the owner uses
  OpenRouter), ElevenLabs (optional speech), Gemini Live (voice over WebSocket).

Run (PowerShell, from the repo root):

```powershell
.\.venv\Scripts\python.exe main.py            # app at http://127.0.0.1:3000
cd frontend; npm run build                     # after ANY frontend change (the server serves dist/)
```

Environment variables (`.env`; names only, **never read or print values**):

| Variable | Meaning |
| --- | --- |
| `APP_PASSWORD` | first run only: hashed into the database as the login password |
| `NVIDIA_API_KEY`, `GOOGLE_API_KEY` | provider keys (more keys can be added in the UI) |
| `ELEVENLABS_API_KEY`, `ELEVENLABS_VOICE_ID` | optional speech playback |
| `MOCK_PROVIDERS` | `1` = canned replies, no external calls (tests only) |
| `HOST`, `PORT` | bind address (default `127.0.0.1`, first free port from 3000) |
| `PUBLIC_HOSTS` | comma-separated public host names to accept (Host/Origin checks) |
| `TRUST_PROXY` | `1` behind a reverse proxy (client IP, secure cookies) |
| `VAPID_SUBJECT` | contact URL for Web Push (defaults from `PUBLIC_HOSTS`) |
| `NO_BROWSER` | `1` = do not open a browser tab at start |

Tests (always on a **throwaway DB**, never `data/assistant.db`):

```powershell
.\.venv\Scripts\python.exe tests\run_all.py          # 10 offline suites, about 3 minutes, all pass (2026-12-07)
.\.venv\Scripts\python.exe tests\run_all.py --live   # also the live scholarly-search check
cd frontend; npm run build                              # type-checks and builds the frontend
```

`tests/README.md` lists what each script proves. `scripts/smoke_test.py` is the older HTTP smoke test
(start the server with `MOCK_PROVIDERS=1`). `tests/run_test_server.py` starts a mock server on a temp
DB for looking at the UI (test password `smoke-test-pw`). `.claude/launch.json` defines the
`serdunkin` preview server (port 3000). There is **no frontend unit test suite** and no CI yet.

Secrets: keys added in the UI are stored in SQLite (`provider_keys`), shown masked, excluded from
backups. `.env` and `data/` are git-ignored.

## 3. Architecture map

Backend (the repo root):

| File | Responsibility |
| --- | --- |
| `main.py` | App, middleware (Host/Origin, security headers), auth routes, settings, sessions, **chat endpoint (SSE) with modes and attachments**, memories, digests, import/export, `/ws/voice`, static files, `/sw.js`, manifest, icons, startup (`HOST/PORT/NO_BROWSER`) |
| `providers.py` | Model registry (`list_models`, `get_chat_model`), requests for Gemini and OpenAI-compatible APIs incl. **images**, streaming + one-shot calls **with key failover**, Auto routing entry (`stream_chat`), key test, remote model listing, ElevenLabs, health checks |
| `keypool.py` | Key pools (env + saved), cooldowns (rate 60 s, daily/billing 1 h, invalid 6 h), failover order, masking, custom providers CRUD, presets, key-limit alerts |
| `modelrouter.py` | 14 tasks with tiers, per-task setting `task_<id>` (`auto` / `default` / model id / `prefer:<model>`), Auto scoring and load spreading, token accounting (`token_usage`), daily budget, token saver |
| `agentcfg.py` | Routes for providers/keys/custom providers, Skills, router overview |
| `workspace.py` | Research desk, notes, calendar + AI calendar assistant, memory overview, per-session memory files |
| `scholar.py`, `deepresearch.py` | OpenAlex/Crossref/arXiv/PubMed search with abstracts; multi-step deep research |
| `prompts.py` | System prompt assembly: persona, personalization, skills, structured protocol, memories (FTS5), summary, history window |
| `attachments.py` | Uploads (images, PDF text via pypdf, text files), limits, prompt text block, image parts, `sees_images`, purge |
| `benchmark.py` | **Model lab**: latency, tokens/s, 8-question probe, image test, context/limits, voice tests, drop/hide failed |
| `notify.py` | Alerts (bell inbox + Web Push/VAPID), scheduler loop (30 s), due items, token alerts, quiet hours, routes |
| `db.py` | Schema, idempotent migrations, FTS triggers, default settings, `USER_SETTINGS` whitelist |
| `auth.py` | scrypt password, hashed persistent sessions (12 h idle / 7 d), rate limit, Host/Origin, proxy-aware helpers |
| `reports.py` | Usage reports, backup export/import (workspace tables + skills; **not** keys or uploads), clear data |
| `safety.py`, `deps.py` | Secret detection; `json_body` and JSON-from-model-reply parsing |

Frontend (`frontend/src/`):

| Path | Responsibility |
| --- | --- |
| `App.tsx` | Shell: persistent background, header nav (Conversations, Research desk, Calendar, Memory, Daily Digest), pages, mobile tab bar, shutter, `#icons` gallery |
| `state/AppContext.tsx` | Global state, page switching with `morph`, `startChat`, unlock, in-app `confirm()` |
| `motion.ts` | `morph()` (one View Transition, drops blur while moving), pointer parallax (writes only on `.hero-parallax`) |
| `components/HomeChat.tsx` | **Home glass card**: composer (paperclip, drag, paste, mic) that expands into the chat |
| `components/Attachments.tsx` | Upload hook, tray, message file chips |
| `components/PanelShell.tsx` | Page frame; contents render after the first frame (`startTransition`) |
| `components/*Panel.tsx` | Conversations, Research, Calendar, Memory, Digest (placeholder), Settings |
| `components/settings/*` | Personalize, Skills, Research, Tasks (task models and tokens), Providers, Model lab, Notifications |
| `components/NotificationCenter.tsx`, `push.ts`, `public/sw.js`, `manifest.webmanifest` | Bell, toasts, Web Push, PWA |
| `components/HeroObject.tsx`, `ApertureShutter.tsx`, `LockedScreen.tsx` | WebGL background (fixed canvas size), unlock shutter, lock screen |
| `components/ui.tsx`, `glyphs.ts` | `Icon` (sheet glyphs + two-layer `chats`/`brain` + drawn icons), chat modes, Markdown (memoised), `useWry`, `EmptyState` |
| `styles/theme.css`, `styles/layout.css` | Tokens, glass, motion; layout and every component |

Data model (SQLite, `data/assistant.db`): `sessions` (+mode, research_id, memory_doc, summary_upto),
`messages` (+mode, attachments JSON), `memories` (FTS5 via triggers), `research_items`,
`research_sources`, `notes`, `events`, `skills`, `custom_providers`, `provider_keys`, `settings`,
`usage_log`, `token_usage`, `digests`, `notifications`, `push_subscriptions`, `auth_sessions`,
`attachments`, `model_benchmarks`. Other files in `data/`: `uploads/` (attachment files),
`vapid_private.pem` (Web Push identity: back it up, never commit it).

## 4. Feature status

| Area | Status | Notes |
| --- | --- | --- |
| Lock, sessions, rate limit, headers | Done | Persistent hashed sessions; Host/Origin allow-list incl. `PUBLIC_HOSTS` |
| Unlock shutter | Done | Two straight glass panes; skipped under reduced motion |
| Home card chat, 4 modes | Done | Chat, Research, Brain dump (no model reply), Plan (calendar JSON actions) |
| Attachments | Done | Images, PDFs (text only), text/code; 6 files x 10 MB; stored in `data/uploads/`; not in JSON backups; images only to models that can see |
| Conversations / Research desk / Calendar / Memory | Done | See `GUIDE.md` for behaviour |
| On-open pop-up of unfinished items | Done | `GET /api/attention`, `AttentionPopup.tsx`; the main alert path while hosted on a sleeping free tier |
| Daily Digest | **Placeholder** | Nav item + "Coming soon" page; feature not designed |
| Personalization, Skills | Done | |
| Providers, keys, failover, custom providers | Done | Click-to-pick free-model suggestions for OpenRouter-style providers |
| Task models and tokens | Done | Auto, per-task model with backup (`prefer:`), daily budget, token saver, structured prompts |
| Research: scholarly + deep research | Done | OpenAlex/Crossref/arXiv/PubMed; no post-hoc citation checker |
| Model lab | Done, live run done once | Latency, speed, 8-question probe, vision, limits; voice tests; "Remove failed" |
| Notifications (bell + push) | Done, **iPhone push untested** | Scheduler, quiet hours, per-kind switches; needs HTTPS + Home Screen on iOS |
| Icons, forged glass, playful wording | Done | Icon gallery at `#icons`; `playful_copy` setting |
| Voice (Gemini Live) | Works, parked | First Gemini key only, no mid-call failover; ElevenLabs optional |
| Plugins | Not started (by design) | Skills are the interim mechanism |
| Automated tests | 10 offline suites in `tests/` | No frontend tests, no CI |
| Git | **Not initialised** | Not a git repo yet |
| Deployment | Docker image ready and tested; **decided: Railway free tier + SQLite on a volume** (not yet deployed) | `Dockerfile` + `.dockerignore`, see `docs/DEPLOY.md` section 9 and section 10 "Hosting decision" |

## 5. Decision log (what, why)

| Date | Decision | Why |
| --- | --- | --- |
| 2026-12 | Chat happens **inside the home glass card**; nav "Conversations" is only a list | User explicitly asked: no redirect to a chat page; card grows to a sensible size, not full screen |
| 2026-12 | All pages are floating translucent glass cards (max 1120 px, capped height), background object visible through them | User asked that no page fill 100% and the red object stays slightly visible |
| 2026-12 | One persistent WebGL canvas for lock screen and app; cheaper "backdrop" mode (0.6 DPR, 20 fps) behind cards | Smoothness; blur hides the detail anyway |
| 2026-12 | Page and card changes use **View Transitions** (`morph`) with fallback to instant | Compositor-driven resize, near-zero layout cost; `prefers-reduced-motion` respected |
| 2026-12 | Shutter = two straight translucent glass panes, no iris | User asked for a minimal straight-line shutter in glass |
| 2026-12 | Four chat modes; Brain dump saves a note and **does not call the model for a reply** | Dumping must never be interrupted; organising happens in the background |
| 2026-12 | Research mode auto-creates a topic from the first message and refreshes its report after each reply | "Dump and research" flow from reels/posts; costs extra model calls (documented) |
| 2026-12 | Background jobs use the user's default model and its provider's key pool; never switch provider silently | `AGENTS.md` rule: no silent fallback to a different model |
| 2026-12 | Key failover only on 401/402/403/429 (and Gemini "API key invalid"); other errors are shown | Rotating on real errors would hide bugs and burn keys |
| 2026-12 | Saved keys live in SQLite, masked in API, excluded from export; `.env` key is treated as key #1 and cannot be deleted from the UI | Keeps secrets local and simple; one place to manage keys |
| 2026-12 | Custom providers use the OpenAI-compatible `/chat/completions` format only | Covers OpenRouter/Groq/Ollama/etc. with one code path |
| 2026-12 | Skills (instructions + trigger) instead of plugins for personalization now | User: plugins later; skills give most of the value cheaply |
| 2026-12 | Route handlers without awaits are plain `def`; DB work in async handlers goes through `asyncio.to_thread` | Keeps SQLite/scrypt off the event loop |
| 2026-12 | FTS5 index maintained by DB triggers, rebuilt at startup | Removes hand-written sync bugs |
| 2026-12 | Sessions expire (12 h idle / 7 d), password change revokes other sessions | Security review finding |
| 2026-12 | Settings whitelist `db.USER_SETTINGS` used by API and import | Import must never overwrite `password_hash` or unknown keys |
| 2026-12-06 | Icons are vector-traced from the user's DesignBook sheets, not an icon font | User wants these exact icons everywhere; SVG paths keep colour/size control and no extra requests |
| 2026-12-06 | Active state = forged glass with a faint red underglow, not solid red | User: reddish is good, but subtler and richer |
| 2026-12-06 | Humour is local (copy + icons), no external GIF/sticker hosts; one switch turns it off | Privacy, offline, tiny; professional by default |
| 2026-12-06 | Notifications: bell inbox is the source of truth, push is an extra delivery channel with dedupe keys | Alerts must never be lost or repeated; push can be blocked or unsupported |
| 2026-12-06 | Push needs HTTPS + Home Screen on iPhone; subscribe only accepts https endpoints | iOS rules; stops junk subscriptions |
| 2026-12-06 | Research reports notify only when the user asked for the report, not on every auto-refresh | Avoids alert spam from background refreshes |
| 2026-12-06 | Provider models are picked by clicking suggestions (auto-loaded, free first), not typed | User request: choose from suggestions one by one |
| 2026-12-06 | Attachments upload first (JSON base64), message carries ids; text extracted once at upload | Instant send, no multipart dependency, prompt stays small (24k chars per message) |
| 2026-12-06 | A specific model that cannot see images gets a clear error instead of being swapped; Auto filters to vision models | AGENTS rule: never silently swap a chosen model |
| 2026-12-06 | Model lab marks "failed" only for real failures (errors, no quota at all); keyless providers are "skipped", short-term 429s are "limited" | A missing key or a busy minute must not delete a good model |
| 2026-12-07 | Product name "Sir Dunkin", assistant nickname "DUNK"; internal ids keep `serdunkin` | Owner's naming. Renaming the cookie or loggers would only log people out or break log filters. A stored persona is upgraded to the DUNK persona only if it is still the untouched old default (`db.init_db`) |
| 2026-12-07 | `index.html` is `no-cache`; `/assets/*` are immutable for a year | After an update browsers kept the old page (seen in the preview pane); hashed asset names make long caching safe |
| 2026-12-07 | Per-task model choices default to "with backup" (`prefer:`) | Free quotas run out daily; a chosen model must not take a task down with it. Plain ids still mean "only this model" |
| 2026-12-07 | The WebGL background keeps one canvas size; behind glass it only lowers its frame rate | Resizing the canvas reallocated the GPU buffer (~30 ms) on every page switch |
| 2026-12-07 | While a card morphs, it drops its live blur for a solid glass tint (`html[data-morphing]`); morph 0.4 s | Re-blurring under a moving card is the main GPU cost on integrated graphics |
| 2026-12-07 | Pages render their frame first and their contents in a non-blocking `startTransition` | The click responds on the next frame instead of after the whole page renders |
| 2026-12-06 | Login sessions persisted (hashed tokens) | Restarts (deploys) must not log the user out |
| 2026-12 | Reports page removed; usage/latency/health/digests live in Settings → Usage & reports | User request |

## 6. Journey (how it got here)

1. **Start:** a draft app: password lock, chat sessions (SSE), FTS5 memories,
   reports, settings, Gemini Live voice, a WebGL hero with a camera-iris unlock.
2. **Review and skills setup:** project `CLAUDE.md` and `.claude/settings.json`
   created; skills chosen (superpowers, frontend-design, code-review, security-review,
   run, dataviz, skill-creator). A review listed bugs and improvements.
3. **Bug-fix round 1:** memory-extraction JSON parsing, background jobs follow the
   chosen provider, larger history window + incremental summaries, FTS triggers,
   async/threadpool fixes, background task references.
4. **Bug-fix round 2:** session expiry and revocation, import settings whitelist.
5. **Workspace + redesign v1:** chat modes, Research desk, Calendar, Memory
   overview/session files/notes, Settings reorganised, command palette, mobile tab bar,
   slow camera-iris unlock.
6. **Phase 3:** glass redesign (home card chat,
   glass pages, straight-pane shutter), Skills + personalization, multi-key
   failover + custom providers, motion/parallax, performance tuning.
7. **Phase 4:** icons from the DesignBook sheets, forged glass, notifications and PWA, attachments, Model lab,
   per-task models with backup, smoothness pass, hosting research.

## 7. Current phase

**Phase 4 (polish, notifications, attachments, Model lab, smoothness) is implemented, type-checked,
built, browser-checked (desktop and 375 px) and covered by 10 offline suites (all pass).**
What is left before calling it final: choose a host and deploy (then test iPhone push), the
`noindex` marker, `git init`, and the backlog in section 10.

## 8. The owner's live setup (no secrets)

State of the owner's own instance on 2026-12-07, so a new session does not have to rediscover it:

- **Providers:** NVIDIA (several working keys), Gemini (works but free tier is tight), OpenRouter as a
  custom provider (free key; **all `:free` models share one small daily allowance**, "free-models-per-day";
  buying 10 credits raises it to 1,000/day), a Groq entry the owner is to remove (its key expired).
- **17 models in rotation** (2 NVIDIA, Gemini 4 Hydrogen, 14 via OpenRouter). Hidden after the lab run:
  Gemini 4 Carbon and Neon (no free quota on the key; "Show hidden models" restores them);
  `openrouter/pareto-code` was removed (paid-only routing).
- **Default chat model:** Auto. **Task models** (all with backup on):

| Task | Model |
| --- | --- |
| Everyday chat, Plan/calendar | DeepSeek V4.1 Flash (OpenRouter) |
| Research chat, Deep research plan | DeepSeek V4 Pro (OpenRouter) |
| Research reports, Deep research final write-up | Nemotron 3 Ultra 550B (OpenRouter) |
| Notes, search phrases, summaries, memory suggestions | Nemotron 3.5 Lightning (NVIDIA) |
| Deep research reading, session memory, profile, digests | Nemotron 3 Nano Omni (NVIDIA) |

- **Lab numbers (2026-12-06):** fastest first word Nemotron 3.5 Super VL (OR) 0.38 s, DeepSeek V4.1 Flash
  0.39 s, Lightning (NVIDIA) 0.50 s; slowest Gemini 4 Hydrogen 3.1 s; fastest writer DeepSeek V4.1 Flash
  183 tok/s; 12 models scored 100% (the probe is too easy). Models that cannot see images: both
  Lightning versions and Ultra 550B. Voice: Gemini Live connect 1.1 s and first audio 0.39 s; ElevenLabs
  first audio 1.8 s.
- Demo data (ids starting `demo-`) was imported earlier; remove through the delete routes if unwanted.

## 9. Conventions and gotchas

- Frontend: plain CSS tokens in `theme.css`; icons through `Icon`; no raw HTML rendering.
- **Never use `window.confirm/alert/prompt`** (the preview pane suppresses them); use `useApp().confirm`.
- Motion: animate `transform`/`opacity`; page changes go through `morph()`; respect reduced motion.
  Performance rules: never write fast-changing CSS variables on `<html>`; never resize the WebGL canvas
  on UI state; keep one view transition per change.
- Writing: sentence case, plain verbs, errors say what to do next; no secrets in logs or UI.
- Backend: new tables/columns via idempotent migrations in `db.init_db()`; new user settings go in
  `DEFAULT_SETTINGS` and `USER_SETTINGS`; new workspace tables go in `reports._WORKSPACE_TABLES`; alerts
  only via `notify.emit(..., dedupe=...)`; a chosen model is never silently swapped (only Auto and
  `prefer:` may fall back, with a notice).
- Add a `tests/check_*.py` for new backend logic and run `tests/run_all.py` before finishing.
- Windows/PowerShell: when patching files through shell heredocs, `\n` escapes can turn into real newlines
  (this broke `main.py` once). Prefer the Edit tool for source edits.
- The preview pane only opens servers declared in `.claude/launch.json` and slows pages when unfocused;
  use a real Chromium (Playwright) for timing. The AI never types the owner's password: the owner logs in.
- Restarting the server keeps logins (sessions are stored), but a fresh test server needs a login.

### Known issues and limits

- Home background textures load from `postimg.cc` (procedural fallback if blocked).
- No recurring calendar events; per-call usage logging is synchronous SQLite (small cost).
- Token counts are estimates (about 3.6 characters per token); the router's recent-call load is in memory.
- Gemini Live uses the first Gemini key; scanned PDFs (no text) cannot be read; Brain dump and Plan take
  text files only; attachments are not part of JSON backups.
- No `noindex` marker; no citation checker; the Model lab probe is too easy; during the 0.4 s page morph an
  integrated GPU renders about 30 fps.
- Not verified: iPhone push, Safari/Firefox, accessibility, long-run smoothness on low-end hardware.
- `scratch_out.txt` is a stray server log (safe to delete); `Designnnn-main/` is an unrelated
  landing-page template (keep out of the app; separate repo later).

## 10. Next steps (prioritised backlog)

**Hosting decision: Railway free tier + SQLite on a volume at `/app/data` (decided 2026-12-07, not yet deployed; follow `3-DEPLOY-ON-RAILWAY.md`). Alternatives researched earlier:** Vercel alone is unsuitable: ephemeral files, no
long-running scheduler (reminders, push), no WebSocket (voice), time limits. Researched 2026-12-07
(details and links in `docs/DEPLOY.md` section 7 and 8):

1. **Oracle Cloud Always Free VM**: always on, own disk, $0, needs a phone and a real credit/debit card
   (not charged); ARM allowance cut to 2 OCPU / 12 GB; idle ARM VMs can be reclaimed; signups are sometimes
   rejected or out of capacity.
2. **Own PC / Pi + Tailscale Funnel** (free HTTPS address, beta, non-commercial, bandwidth cap): no card, but
   the machine must stay on and awake.
3. **Google Cloud e2-micro** always-free VM (US regions only, 1 GB egress/month, card required).
4. Not recommended: Render/Railway/Hugging Face free tiers (they sleep, so no reminders/push; Render free also
   wipes files). Paid fallback: Railway Hobby (~$5-8) or Render Starter + disk (~$7.25).
5. Whatever host: app needs a persistent `data/` folder, `HOST=0.0.0.0`, `PORT`, `NO_BROWSER=1`,
   `TRUST_PROXY=1`, `PUBLIC_HOSTS`, `VAPID_SUBJECT`. If a platform mounts a volume elsewhere, add a
   `DATA_DIR` setting first (not built).

**P0, before going public**
1. Pick a host and deploy over HTTPS; test iPhone push (Add to Home Screen, Settings > Notifications).
2. Add `noindex` (meta tag and `X-Robots-Tag` header).
3. `git init`, check `.gitignore` (`.env`, `data/`, `.venv/`, `node_modules/`, `frontend/dist/` are ignored), first commit.
4. Delete `scratch_out.txt`; decide where `Designnnn-main/` lives.

**P1, quality**
5. Make the Model lab probe harder (it cannot separate the top 12); re-run for Gemini Hydrogen and the
   OpenRouter models cut short by the daily allowance, a few models at a time.
6. Citation verification pass for reports; "update reports manually" setting; recurring calendar events.
7. Self-host the background textures; accessibility pass (contrast on glass, focus, screen readers);
   test Safari/Firefox; reduce the morph cost on integrated GPUs.
8. Voice: pipeline mode (browser speech-to-text, the normal chat path, browser or Kokoro text-to-speech);
   Gemini Live key failover.
9. ~~On-open attention summary~~ **done 2026-12-07** (see update log).
10. Daily Digest: design and build (what goes in it, when it is generated, notification).
11. Exact token numbers from provider usage fields; persist router load; OCR for scanned PDFs;
    include attachments in backups.

**P2, roadmap**
11. Semantic search ("ask my notes") with embeddings; web page and PDF ingestion into research sources.
12. Email or Telegram as a backup notification channel.
13. GitHub repo layout (`backend/`, `frontend/`, `docs/`, `tests/`), CI (build + `run_all.py`), landing page
    for SEO and portfolio (see `GUIDE.md` section 7).
14. Postgres (only if multi-user, several instances or vector search is needed): data layer is
    SQLite-specific (WAL, FTS5 + triggers, `INSERT OR IGNORE/REPLACE`, `PRAGMA`, `sqlite3.Row`; about 140 call
    sites in 14 files), so budget 1-2 days; move uploads to object storage and the VAPID key to an env var.
15. Plugins (deferred by the owner): a safe, permissioned plugin API on top of Skills.

## 11. Update log (newest first)

- 2026-12-07 (decision: Railway free tier + SQLite; on-open pop-up built). **Owner decided:** deploy on Railway's free tier, keep SQLite on a
  volume mounted at `/app/data`, and do **not** rely on reminders or iPhone push (a sleeping free service cannot send them). The reliable alert is
  now a **pop-up when the app is opened**: `notify.build_attention()` + `GET /api/attention` (overdue tasks/deadlines/reminders, items still ahead today,
  unread alerts, pending memory suggestions; computed from the data in the user's time zone, so it is right even after the server slept; plain
  meetings that passed are not "overdue"; all-day items are late only after their day ends; capped at 8 per list with exact totals). Frontend
  `AttentionPopup.tsx` shows it once after unlock and again after 30+ minutes away; buttons open the calendar or memory; Settings, Notifications,
  "When you open the app" switches it off (`open_summary`). **Verified:** `tests/check_attention.py` (14 checks) and **12/12 suites pass**; live in the app
  (desktop, with the real calendar) and on a 375 px screen with made-up late items on a throwaway server; both repo copies are byte-identical in code.
  Push/reminders remain built and optional (they work whenever the server happens to be awake).

- 2026-12-07 (Supabase research, nothing built, owner undecided). Wrote `docs/8-SUPABASE-EXPLAINED.md` in the repo folder from Supabase's official
  pages: runs on AWS (region fixed at creation; Mumbai or Singapore nearest the owner); Free = 2 active projects, 500 MB database, 1 GB storage
  (50 MB per file), 5 GB egress, **no backups**, **paused after 1 week of inactivity**, no custom domain/SLA. A long-running backend should use the
  **session pooler** (IPv4; the free direct connection is IPv6-only; Render/Vercel/GitHub Actions are IPv4-only). Keep RLS on (no policies) and never expose the
  secret key. **Code impact measured:** 14 files, 128 `get_conn()` uses, 188 `conn.execute`, 19 tables, about 60 SQLite-specific spots (OR IGNORE/REPLACE 8,
  PRAGMA 4, executescript 3, date functions ~21, LIKE 7, GROUP BY 6, FTS5 in 2 queries + triggers, rowid 4); uploads and the VAPID key need a new home;
  tests need a throwaway Postgres. Estimate 1-2 days. A `?`-to-`%s` wrapper around `db.get_conn()` would keep most statements unchanged.

- 2026-12-07 (rename to Sir Dunkin / DUNK). Visible app name is now "Sir Dunkin" (logo `Sir`+`Dunkin`, page title,
  manifest, apple title, lock screen "Welcome to Sir Dunkin's Playground", Lock label, notification title in `sw.js`,
  digest export, server banner, download file names `sir-dunkin-*.json`); the assistant speaks as "DUNK" (home kicker
  "DUNK is ready", composer "Message DUNK…", settings texts, key-switch alert, default persona "You are DUNK ...").
  Migration: an untouched old default persona becomes the DUNK persona on start. **Bug found while checking:**
  browsers kept serving an old cached `index.html` after a rebuild (no cache headers), so updates could look like they
  had not applied; fixed with `Cache-Control: no-cache` on `/` and immutable caching for hashed `/assets/*`. New
  `tests/check_branding.py` (5 checks) and 2 cache checks in `check_notify` (now 23); **11/11 suites pass**.

- 2026-12-07 (Dockerfile). Added `Dockerfile` (multi-stage: Node 22 builds `frontend/dist`, Python 3.14-slim runs
  `main.py`; `HOST=0.0.0.0`, `NO_BROWSER=1`; data in `/app/data`) and `.dockerignore` (keeps `.env`, `data/`, `.venv/`,
  tests, docs out). **Built and run locally (Docker 29.7.2):** 299 MB image, no `.env`/`.db`/`.pem` inside; `GET /` 200,
  login, mock chat, `/api/push/config`, manifest and `sw.js` work; the database and VAPID key persisted in a named volume
  across `docker restart`, container re-creation and a brand-new volume; the login cookie survived 4 restarts and a
  re-created container. An early 401 after the first restart was a **test artifact, not an app bug**: that shell had
  `MSYS_NO_PATHCONV=1`, so Windows curl wrote and read the cookie file at different paths and sent no cookie. Re-run with a
  plain relative cookie file: login, chat and the same cookie after a restart all work (verified again from the repo folder).
  Lesson: when curl-testing from Git Bash, use a relative cookie file and do not set `MSYS_NO_PATHCONV`.
  Railway steps and variables are in `docs/DEPLOY.md` section 9. Not tested: a real Railway/Render deploy.

- 2026-12-07 (sleeping host + "alerts when I open the app" idea, researched, nothing built). Owner does not need
  background push; alerts on opening the app are enough, so a sleeping free host is acceptable if data persists.
  **Code check:** on wake `notify.run_scheduler` runs `check_due` immediately, but (a) timed items whose start passed
  more than 5 minutes ago are never alerted and all-day items only on their own day, so overdue/unfinished items are
  missed after a sleep; (b) `NotificationCenter` deliberately does not toast items that already exist on first load,
  so opening the app shows only a badge, no popup. **Needed (small, host-independent):** an on-open "needs attention"
  summary (overdue unfinished events, today's items, unread alerts) shown as a popup after unlock.
  **GitHub Actions as a pinger/cron:** not needed for this design. Findings: schedules are UTC cron, delayed at busy
  times (GitHub docs), 5-minute minimum and auto-disable after 60 days without repo activity (third-party sources,
  billing docs say scheduled workflows may be disabled automatically), and using Actions only to ping a site is a
  Terms-of-Service gray area. **Data must persist:** Railway Free has a 0.5 GB volume (SQLite survives; terms contradict
  between sources, confirm at signup); Render free wipes files, so it would need an external DB. **Supabase Free:**
  Postgres 500 MB, 1 GB file storage (50 MB per file), no automatic backups, **pauses after 1 week of inactivity**
  (restorable from the dashboard for up to a year); moving to it is the 1-2 day Postgres job in section 10. MongoDB
  would be a larger rewrite with no benefit. UptimeRobot free (50 monitors, 5-minute checks) is a simpler pinger than
  Actions but its free-plan commercial-use terms are disputed.

- 2026-12-07 (documentation and tests moved into the repo). Rewrote this file's orientation, architecture,
  status, live-setup, conventions and backlog sections; refreshed `README.md`, `AGENTS.md`, `CLAUDE.md`,
  `DEPLOY.md`, `GUIDE.md` and `.env.example`. **Moved the check scripts out of the temp scratchpad into
  `tests/`** with `run_all.py` and a README (10 offline suites, all pass: agentcfg, attach,
  auth_import, delete_key, fixes, lab, notify, prefer, router, workspace; `check_scholar` is live-only).
  Researched free hosting (Oracle Always Free, Tailscale Funnel, Google e2-micro; free tiers of Render,
  Railway, Hugging Face, Fly.io and Koyeb sleep or are unclear): see section 10.

- 2026-12-07 (hosting research). Vercel alone is unsuitable (ephemeral files, no long-running scheduler, no WebSocket
  for voice, time limits). Researched Render and Railway from their official pages (summary in `docs/DEPLOY.md` §7).
  Neither free tier is right for real use: both sleep (scheduler and push stop; Render free also wipes files and its
  free Postgres expires after 30 days). Railway Free allows a 0.5 GB volume, so SQLite would persist there, but it still
  sleeps. Recommended: Railway Hobby or Render Starter + disk. Data layer is SQLite-specific (WAL, FTS5 + triggers,
  `INSERT OR IGNORE/REPLACE`, `PRAGMA`, `sqlite3.Row`) at ~140 call sites in 14 files; moving to Postgres is a
  1-2 day job (psycopg, `ON CONFLICT`, tsvector instead of FTS5, uploads and VAPID key out of `data/`). Not started.
  Not yet done: a `DATA_DIR` env var so the data folder can sit on a mounted volume; `noindex`.

- 2026-12-07 (tasks set, new icons, Digest, header, smoothness). **Task models** set from the lab (all with
  backup): chat + plan → DeepSeek V4.1 Flash (OR); research chat + deep plan → DeepSeek V4 Pro (OR); research
  report + deep cross-check → Nemotron 3 Ultra 550B (OR); notes, search phrases, summaries, memory
  suggestions → Nemotron 3.5 Lightning (NVIDIA); deep reading, session memory, profile, digests → Nemotron 3
  Nano Omni (NVIDIA). **Icons:** new two-layer icons drawn in `ui.tsx` (`LAYERED`): `chats` (solid bubble
  behind an outlined bubble with dots) for Conversations, `brain` (brain with circuit traces and ring nodes)
  for Memory; `digest` → bookmarks glyph. **Daily Digest** nav item/page (placeholder). **Header:** actions
  were 2.4 px apart with 36/37 px mixed heights and a badge overflowing the bell; mobile Settings button was
  41×33. Now 36×36 everywhere, even gaps, badge inside. **Bug:** the mobile dock grid had 5 fixed columns, so
  a 6th tab wrapped; it now uses auto columns. **Smoothness (measured in Chromium on this machine's AMD
  integrated GPU):** (1) page switches blocked 24-77 ms inside the click; root cause the hero `resize()`
  reallocating the WebGL buffer whenever "backdrop" mode toggled → fixed size, now 1-6 ms; (2) pages render
  their contents after the frame (`PanelShell` + `startTransition`); (3) `Markdown` memoised so old messages
  are not re-parsed; (4) pointer parallax wrote `--px/--py` on `<html>` (whole-page style recalc per frame,
  ~470 ms per 2 s of mouse movement) → written only on `.hero-parallax` (~100 ms); (5) `hashchange` and
  `popstate` both fired a morph → one transition per change; cancelled transitions no longer throw
  "Uncaught (in promise)"; (6) shorter morph and no live blur while the card moves (~20% fewer janky frames).
  Typing 0 janky frames; idle 0 style recalcs. **Still open:** during the 0.4 s morph this GPU renders about
  30 fps; removing the morph or the glass would be the only bigger win.

- 2026-12-06 (first live Model lab run, 20 models + 2 voice). Fastest first word: Nemotron 3.5 Super VL (OR)
  376 ms, DeepSeek V4.1 Flash (OR) 388 ms, DeepSeek Flash latest (OR) 473 ms, Nemotron 3.5 Lightning (NVIDIA)
  498 ms; slowest: Gemini 4 Hydrogen 3.1 s. Fastest writing: DeepSeek V4.1 Flash 183 tok/s. Reasoning probe:
  12 models 100% (probe too easy to separate the top), Nano Omni (NVIDIA) 88%, Lightning (NVIDIA) 75%.
  Removed as failed: Gemini 4 Carbon and Neon (no free quota on the key), openrouter/pareto-code (routes only
  to paid models). Lightning (OR) and openrouter/free were kept: they failed only because the run used up the
  OpenRouter free daily allowance ("free-models-per-day"). Fix made: first-word test now allows 600 tokens
  (64 made reasoning models look empty). Voice: Gemini Live connect 1.1 s, first audio 385 ms; ElevenLabs
  first audio 1.8 s (character quota not readable with this key). **Lesson:** a full run costs ~11 requests per
  model; on a free OpenRouter key run it for a few models at a time.

- 2026-12-06 (attachments + model lab). **Attachments:** `attachments.py` (table `attachments`, column
  `messages.attachments` JSON, routes `POST/GET/DELETE /api/attachments`, signature checks for images/PDF,
  size/type limits, `purge` on session delete and delete-all), `main.py` chat endpoint (`attachments` ids;
  text folded into the prompt; images passed as Gemini `inline_data` / OpenAI `image_url` parts; Dump/Plan
  take text files only), `providers._build_request` multimodal parts, `list_models` adds `vision`. Frontend:
  `components/Attachments.tsx` (upload hook, tray, message chips), composer paperclip/drop/paste,
  "sees images" in the model picker. **Model lab:** `benchmark.py` + table `model_benchmarks`, routes
  `/api/lab`, `/api/lab/run`, `/api/lab/drop-failed`, `/api/lab/restore`; UI `settings/ModelLabSection.tsx`
  with sort (smartest, fastest reply, fastest writing, biggest memory), per-model "Good for" suggestions,
  answers and limits detail, voice cards. **Verified offline:** `check_attach.py` 21 checks, `check_lab.py`
  20 checks (fake provider: scoring, latency, vision, headers, context, 404 -> failed, 429 classification,
  drop/hide), all earlier suites; browser on a mock server: tray, thumbnails, sent message chips, lab page.
  **Not yet done:** the live lab run on the owner's real keys (needs the owner logged in; run it from
  Settings → Model lab). Scores are a quick 8-question probe, not a standard benchmark.

- 2026-12-06 (click-to-pick models + guide). `ProvidersSection.tsx` `ModelEditor` rewritten: loads the
  provider's `/models` list on open (`api.remoteModels`), shows free (`:free`) models as toggle chips
  (`aria-pressed`, check icon when added), optional filter, "Free only" switch, "Show all N", error + retry;
  manual ID entry moved under a `details`. Styles `.pick-list`, `.chip-add.is-on`, `.free-head`.
  Verified in the browser on a throw-away server against OpenRouter's public list (12 free models, add and
  remove by click); `tsc` + build clean. Wrote `GUIDE.md` for non-technical readers with the roadmap.
  **Open items noted in the guide:** app should send `noindex` if ever exposed publicly (not done); repo
  layout split, tests and CI are proposals, not done; stray `scratch_out.txt` should be removed.

- 2026-12-06 (icons, forged glass, notifications, deployment). **Built:** DesignBook icons traced to
  SVG (`glyphs.ts`, `ui.tsx` `Icon`/`ALIAS`/`DRAWN`; gallery `#icons`); forged-glass active states and a
  floating glass dock on mobile (`layout.css`, `--noise`, `--ember`); playful copy (`useWry`, setting
  `playful_copy`) and sticker-style `EmptyState icon`; notification system (`notify.py`: `emit` with dedupe,
  `check_due` with time zone, `check_tokens`, key-limit hook in `keypool.py`, research/deep-research
  alerts, Web Push via `pywebpush`, quiet hours, routes `/api/notifications*`, `/api/push/*`); frontend
  `NotificationCenter.tsx`, `settings/NotificationsSection.tsx`, `push.ts`, `public/sw.js`,
  `manifest.webmanifest`, generated app icons; deployment env vars and persistent hashed sessions;
  `main.py` startup unpacks `_find_and_bind()` as `(sock, port, host)` and honours `NO_BROWSER`.
  **Bugs found and fixed while verifying:** startup crashed (3-value return unpacked as 2); TS error for
  the push key `Uint8Array` type; notification popover was see-through on mobile (now opaque + blur).
  **Verified:** `tsc -b` and `npm run build` clean; `check_notify.py` (21 checks: dedupe, switches,
  due items in Asia/Dhaka, quiet hours, token alerts, push delivery 201 and 410 cleanup against a local
  fake endpoint, https-only subscribe, security headers, session survives restart); browser: bell, badge,
  popover, Settings → Notifications, mobile dock, desktop active nav.
  **Not verified:** real iPhone/Safari push; Firefox/Safari rendering; real provider calls.
  **Complete drawbacks list:** see the final message of this session (summarised in section 9 and 10).

- 2026-12-06 (delete buttons, root cause): User still could not remove the Groq provider. Removing a
  whole provider (and 8 other delete actions: conversations, notes, facts, "delete all facts", research
  topics, skills, calendar events, "delete all data") used the browser `window.confirm`, which the
  embedded browser pane suppresses, so the click did nothing. Fix: an in-app confirmation dialog.
  `useApp().confirm(message, confirmLabel?)` returns a Promise<boolean>; `components/ConfirmDialog.tsx`
  renders it (Cancel is focused first, Esc cancels). **Rule: never use `window.confirm/alert/prompt`
  in this app; use `confirm()` from the app context.** Verified: the Groq remove button now opens the
  dialog; the removal itself was left for the user to confirm.

- 2026-12-06 (task routing, token limits, structured prompts, deep research). User asked: each
  kind of task goes to a suitable model so no single model/provider carries everything; limit token
  use; read every prompt in a standard structured way; deep research that works without a big
  Gemini. **Built:**
  - `modelrouter.py`: 14 tasks (chat, research_chat, plan, note, research_query, research_report,
    deep_plan/summarize/synthesize, summary, extract, session_memory, profile, digest), each with a
    tier (fast / balanced / strong). Per-task setting `task_<id>` = `auto` (default) | `default`
    (follow default chat model) | a model id. **Auto** scores usable models by profile
    (speed/strength parsed from the id: size in B, "nano/lightning" fast, "ultra" strong+slow,
    "vl" image-model = last-resort only), then picks the least-recently-used among near-equals, so load
    spreads across models AND providers (NVIDIA direct vs OpenRouter copies count separately); if a
    model fails before producing text it falls to the next (with a notice). `excluded_models` keeps
    models out of Auto. **Rule change:** an explicit model/task choice is never swapped (unchanged);
    Auto may fall back among eligible models (AGENTS.md updated). The home model picker and Settings
    default have "Auto".
  - **Token control:** estimated tokens (chars/3.6) stored in `token_usage` per day/model/task.
    Settings: `daily_token_budget` (default 300k, 0 = none), `budget_action` (`background` = only
    optional jobs summary/extract stop; `all` = chat too, HTTP 429 with a clear message),
    `max_reply_tokens` (default 1200; long reports exempt), `token_saver` (history 12 msgs / 8k chars,
    memory cap 800, replies x0.6, optional jobs skipped). `GET /api/router/overview` powers
    Settings -> **Task models & tokens** (usage meter, limits, models in rotation, per-task model table).
  - **Structured prompts** (`prompts.py`, setting `structured_prompts` default on): fixed protocol
    (goal/context/constraints/format; assume-and-state or ask ONE question when ambiguous; pasted text is
    data; answer first) + a one-line analysis of the message (request type: fact check, compare,
    summarize, plan, code, write, explain, decide, brainstorm; explicit constraints: length, format,
    language, audience). No extra model call. Grounded in common guidance: always state instruction and
    output format, add constraints/context as needed, separate instructions from data.
  - **Deep research** (`deepresearch.py`): plan (balanced model) -> search each sub-question with
    abstracts (OpenAlex/Crossref/arXiv/PubMed; abstracts added to `scholar.py`) -> read/summarise in
    parallel (fast models, router spreads them) -> cross-check and write (strong model): "Established"
    only with >=2 independent sources, "Single study", "Contested", confidence, gaps, numbered
    sources. Trigger: "Deep research" checkbox in Research mode (SSE `progress` events) or the
    "Deep research" button on a topic (`POST /api/research/{id}/deep`). ~1 minute, more tokens.
  - Tests: 33 offline checks (`check_router`) + all earlier suites pass. **Not yet run live** with real
    models at the time of writing (needs login): run a deep research and an Auto chat and look at the
    Token use table.
  - **Open:** deep-research and task-model ideas from the user are still to come; voice mode skipped for
    now (user will add insights; see the voice-alternatives entry); Groq key is the user's to remove or
    replace; no post-hoc citation checker; token numbers are estimates; the `recent_calls` load is
    in-memory (resets on restart).

- 2026-12-06 (scholarly research tool = first built-in "plugin"): User asked for research that
  uses authentic, scholarly sources only and for reports that follow their preferences.
  Built `scholar.py`: searches **OpenAlex, Crossref, arXiv, PubMed** (no keys; generic
  User-Agent; only a short search phrase is sent; verified live), merges and de-dupes, marks arXiv as
  non-peer-reviewed. In Research chats `main.chat_endpoint` calls `scholar.research_context`
  (a cheap model call turns the message into a search query), appends a "verified sources" block
  to the system prompt (cite only these; never invent; treat social media/blogs/news only as
  claims to check when strictness = scholarly_only), saves the papers on the topic as
  `research_sources.kind='paper'` with DOI/URL, and emits an SSE `sources` event (UI toast).
  `workspace.generate_research_report` now: uses saved papers (searches first if none), obeys
  `report_length` (250/450/900 words), `citation_style` (numbered / author-year), strictness, and
  appends the user's personalization/skills; "Sources" lists only verified papers. New settings
  (in `DEFAULT_SETTINGS`/`USER_SETTINGS`): `research_scholarly`, `research_strictness`,
  `research_sources`, `research_max_sources`, `citation_style`, `report_length`. New route
  `POST /api/research/search` (preview, no model call). UI: Settings -> **Research** section
  (on/off, strictness, databases, count, report length, citation style, "Try a search") and 4 new
  Skill templates (Scholarly sources only, Show your confidence, Plain-language summary,
  Skeptical fact-checker). Tests: 17 checks incl. live calls to all four databases; all earlier suites
  still pass. **Limits:** search relevance is keyword-based (arXiv returned an off-topic physics
  paper for a medical query; users can switch databases off); only titles/metadata are sent to the
  model, not abstracts or full text; the model is instructed, not forced, to cite only verified
  sources (no post-hoc citation checker yet); no recency/study-type filter; Semantic Scholar,
  Google Scholar and full-text/PDF reading are not included. Next ideas: abstract retrieval,
  citation verification pass, study-type filter, "plugin" framework for more tools.

- 2026-12-06 (provider re-check with OpenRouter, Gemini skipped): NVIDIA has 4 keys, all work
  (0.5-0.7 s test). OpenRouter (custom provider, base `https://openrouter.ai/api/v1`, key works)
  has 4 `:free` models: nemotron-3-nano-omni-30b-a3b-reasoning, nemotron-3.5-lightning,
  nemotron-3-ultra-550b-a55b, nemotron-3.5-super-vl. All 4 passed 3/3 (reasoning, scheduling,
  JSON) with correct answers, including the 3.75 h scheduling trap. Total times: Nano Omni 1.2-2.8 s,
  Super VL 1.8-14.4 s, Lightning 4.5-7.9 s, Ultra 550B 1.7-11.7 s. "First token" in `done`
  counts reasoning tokens, so it looks fast (~0.4-0.7 s) even when total time is long; compare
  total time. Groq was added with 1 key but **no models**, and Groq reports that key as
  `expired_api_key` (needs a new key, then models via "Browse models"). Gemini: skipped (free
  quota). OpenRouter free tier is rate-limited per day; keep tests small.

- 2026-12-06 (key deletion fix): User could not delete API keys. Cause: keys from `.env` had no
  delete button (the API deliberately refused), and removal used `window.confirm`, which an
  embedded browser pane may suppress. Fix: any key can now be removed in Settings -> AI
  providers with an inline "Yes, remove / Keep" confirm; removing an `.env` key also deletes
  only that variable's line from `.env` and from the running process
  (`keypool.remove_env_key`). Tested on throwaway data. **Known follow-up:** other screens
  (delete conversation, memory, note, skill, data) still use native `window.confirm`; replace
  them with an inline/modal confirm if a pane suppresses pop-ups.

- 2026-12-06 (voice alternatives research, nothing built): Today's voice = Gemini Live over
  `/ws/voice` (needs a Gemini key; the owner's free key is rate-limited and the owner wants to
  skip Gemini) + optional ElevenLabs playback. Researched options (web, vendor-heavy sources,
  verify prices before relying): (a) **pipeline voice mode** = speech-to-text -> the existing
  `/api/chat` path (so NVIDIA, memory, skills and personalization all apply) -> text-to-speech;
  STT choices: browser `SpeechRecognition` (free, no key, Chrome/Edge), Groq Whisper (free tier,
  ~2,000 req/day, 20/min per third-party), NVIDIA Riva/Parakeet and Nemotron streaming ASR
  (trial endpoints, gRPC); TTS choices: browser `speechSynthesis` (free, quality varies by OS),
  Kokoro in-browser (Apache-2.0, WebGPU/WASM, best free quality), Piper (fast, many voices),
  NVIDIA Magpie TTS free endpoint (trial terms), ElevenLabs (already wired). (b) paid
  speech-to-speech: OpenAI Realtime (about $0.02-0.07/min per a third-party), Gemini Live
  (one source: $0.005/min in, $0.018/min out), AssemblyAI, Deepgram, xAI Grok Voice, Azure
  Voice Live, Amazon Nova Sonic. Recommended next build: pipeline voice mode with browser STT +
  Kokoro/browser TTS first, optional Groq Whisper, keep Gemini Live as an optional premium path.

- 2026-12-06 (benchmark, feature sweep, demo data):
  - **Provider benchmark** (5 task types, auto-scored, via the app's `/api/chat`, default
    settings, no "think longer"): NVIDIA **Nemotron 3 Nano Omni 5/5**, ~0.4-0.6 s first token,
    0.8-1.2 s total. NVIDIA **Nemotron 3.5 Lightning 4/5** (failed the "do 3.75 h of tasks fit
    in 3 h?" check), same speed. **Gemini 4 Hydrogen 4/5** (JSON task returned no text),
    slow: 4.5-8.6 s first token. **Gemini 4 Carbon and Neon: not measurable**, Google returns
    429 "free-tier input token quota exceeded" for them on this key (possibly zero free
    allowance). The Gemini free key also rate-limits after ~5-10 rapid calls.
  - **Bug fixed:** `keypool._classify` paused a key for 1 h on any 429 mentioning "quota"
    (Google says that for per-minute limits too). Now only "per day / billing / credits"
    messages get the long pause; others 60 s. Takes effect after a server restart. (Restart
    logs everyone out: sessions are in memory.)
  - **Bug fixed:** mobile calendar agenda hid event times; now shown.
  - **Full live feature sweep with the real NVIDIA model: 27/27 passed** (auth, settings, chat with
    memory recall, research topic + auto report + linked chat, brain dump + note organising,
    plan mode event creation, calendar assistant update, manual report, memory profile,
    session memory file, daily digest, FTS/session/note search, memory CRUD, secret filter,
    session rename/delete, export contents, bad-mode rejection, skills, masked provider keys).
    Not testable by an AI: microphone/voice, ElevenLabs speech (no key tested).
  - **Demo data loaded into the real app DB** via `POST /api/import` so every feature has
    content. All demo IDs start with `demo-`: sessions `demo-s-*` (6, all four modes),
    research `demo-r1..r3` (+ sources `demo-rs*`), notes `demo-n*` (5), events `demo-e-*` (14,
    relative to the load date, 2026-12-06), memories `demo-f*` (8, two pending), skills `demo-k*`
    (3, one disabled), digest `demo-d1` (no delete route). Remove with the API:
    `DELETE /api/sessions/{id}`, `/api/research/{id}`, `/api/notes/{id}`, `/api/events/{id}`,
    `/api/memories/{id}`, `/api/skills/{id}` for each `demo-` id. The user's own Dec-5 chats are
    untouched. The sweep also created one real daily digest and refreshed the memory profile.
  - **Icons:** deliberately postponed. The user will supply an icon library later; icons are
    inline SVG paths in `components/ui.tsx` (`PATHS` / `<Icon name>`), so swapping is one file.

- 2026-12-06 (later still): User added a 2nd NVIDIA key (works). Through the app API the two
  NVIDIA models were compared on 3 tiny prompts: both ~0.45 s first token, both answered the
  bat-and-ball question correctly ($0.05); both wrongly said 3.75 h of tasks "fit" in 3 h
  (planning arithmetic is weak without "Think longer"). Omni (reasoning, default) is terser;
  Lightning writes fuller formatted answers and was slower once (5.4 s). Tiny sample, not a
  ranking. **Open request from the user (voice): choose a different model/provider per task**
  (e.g. chat vs research reports vs plan vs summaries). Not built: background jobs all use the
  single default model today. Build as a "Task models" section in Settings → AI providers,
  with a per-task override stored in `settings` (add keys to `DEFAULT_SETTINGS` and
  `USER_SETTINGS`) and `complete_once(kind=...)` / chat mode resolving the model from it.

- 2026-12-06 (later): **Live provider check done** (real keys from `.env`, throwaway DB,
  `MOCK_PROVIDERS` is off in `.env`). NVIDIA works (one-shot and streaming, ~0.5 s).
  Gemini key works (streaming and one-shot) but Google returned a transient 503
  "high demand" once, empty text once (thinking tokens ate a 64-token cap), and
  429 free-tier rate limits after ~10 rapid calls. Fixes: `complete_once` retries
  the same key on 500/502/503/504 (1.5 s, 3 s) and Gemini always gets
  `maxOutputTokens >= 1024`. Lesson: add a second Gemini key (failover is built) and
  do not hammer the free tier in tests. Mock mode code is kept on purpose for
  `scripts/smoke_test.py`; it only activates when `MOCK_PROVIDERS=1`.

- 2026-12-06: Created this handoff. Phase 3 implemented: glass home card chat,
  glass pages, straight shutter, Skills/personalization, key pools and custom
  providers, parallax and scroll motion, performance changes.

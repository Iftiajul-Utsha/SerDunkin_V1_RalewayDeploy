# Offline checks

Plain Python scripts (no pytest needed) that start the app's code against a **throwaway
database** in a temp folder. They never touch `data/assistant.db`, `.env` or your real keys.

```powershell
# from 
.\.venv\Scripts\python.exe tests\run_all.py            # every offline suite, about 3 minutes
.\.venv\Scripts\python.exe tests\run_all.py attach lab # only scripts whose name contains these words
.\.venv\Scripts\python.exe tests\run_all.py --live     # also check_scholar (needs internet)
.\.venv\Scripts\python.exe tests\check_router.py .     # one script; first argument = the repo folder
```

A script passes when it exits 0 and prints no `[FAIL]` / `FAILURES` line.

| Script | What it proves |
| --- | --- |
| `check_auth_import` | login, session expiry, import settings whitelist, invalid chat model rejected |
| `check_fixes` | earlier bug fixes (background tasks held and released, key cooldowns, etc.) |
| `check_workspace` | chat modes, research desk, notes, calendar, memory files, delete routes |
| `check_agentcfg` | providers, keys, custom providers, skills, personalization |
| `check_delete_key` | removing keys (including `.env` keys) |
| `check_router` | model profiles, Auto routing, token budget, structured prompts, deep research, backup import |
| `check_prefer` | `prefer:<model>` task values: first choice, then backup with a notice |
| `check_notify` | alerts, dedupe, due items, quiet hours, token alerts, Web Push against a fake endpoint, security headers, persistent sessions |
| `check_attach` | uploads (text, PDF, image), limits and rejections, prompt building, Gemini/OpenAI image parts, cleanup |
| `check_lab` | Model lab against a fake provider: scoring, latency, vision, headers, context, failure handling, drop/hide failed |
| `check_branding` | app is "Sir Dunkin", assistant is "DUNK", persona migration never overwrites a custom persona |
| `check_attention` | the on-open "needs attention" summary: overdue vs today, time zones, caps, switch, route |
| `check_scholar` | **live**: OpenAlex, Crossref, arXiv, PubMed search and merge |

## Throwaway server for looking at the UI

```powershell
.\.venv\Scripts\python.exe tests\run_test_server.py . 3100   # mock providers, temp DB, test password "smoke-test-pw"
```

Add a `launch.json` entry that runs it if you want it in the preview pane. Mock mode proves
routing and UI only; it does not prove any provider key works.

## Not covered (ideas)

Real provider calls (use Settings → Model lab), real iPhone push, browsers other than Chromium,
accessibility, load. Frontend has no unit tests; `npm run build` type-checks it.

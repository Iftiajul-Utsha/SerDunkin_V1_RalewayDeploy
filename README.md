# Sir Dunkin

> Repository: **SerDunkin_V1_RalewayDeploy**. First draft of deployment (Railway free tier).

**Sir Dunkin** is a personal AI assistant web app. Its assistant goes by the nickname **DUNK**.
You talk to DUNK, and it helps you think, research, plan your days and remember things. It keeps
your chats, notes, calendar and memories in one database that you own, behind a password.

What it does: chat, research with scholarly sources, brain-dump notes, a calendar the AI can edit in plain words,
memory, file attachments (pictures, PDFs, text), a pop-up of unfinished items when you open it, reminders in a bell, a **Model lab** that tests every AI model you
add, and per-task model choices so free quotas last longer.

*Version 1 of the repository. Single user. Data lives in SQLite (a single file).*

---

## Start here (in this order)

| Step | File | What you get |
| --- | --- | --- |
| 1 | [`docs/1-RUN-ON-YOUR-COMPUTER.md`](docs/1-RUN-ON-YOUR-COMPUTER.md) | The app running on your own computer |
| 2 | [`docs/2-PUT-IT-ON-GITHUB.md`](docs/2-PUT-IT-ON-GITHUB.md) | This folder safely stored on GitHub (without leaking keys) |
| 3 | [`docs/3-DEPLOY-ON-RAILWAY.md`](docs/3-DEPLOY-ON-RAILWAY.md) | The app on the internet through Railway |
| 3b | [`docs/4-FREE-OPTIONS-ORACLE-OR-YOUR-PC.md`](docs/4-FREE-OPTIONS-ORACLE-OR-YOUR-PC.md) | Zero-cost alternatives to Railway |
| 4 | [`docs/5-FIRST-DAY-CHECKLIST.md`](docs/5-FIRST-DAY-CHECKLIST.md) | A list to try every feature and note what works |
| ? | [`docs/6-IF-SOMETHING-GOES-WRONG.md`](docs/6-IF-SOMETHING-GOES-WRONG.md) | Common problems and their fixes |
| later | [`docs/7-WHAT-COMES-NEXT.md`](docs/7-WHAT-COMES-NEXT.md) | Open decisions (Supabase "second brain", search engines, licence) |
| info | [`docs/8-SUPABASE-EXPLAINED.md`](docs/8-SUPABASE-EXPLAINED.md) | Everything about Supabase for a beginner: where it runs, free limits, what would change |

Bigger picture: [`docs/GUIDE.md`](docs/GUIDE.md) (plain-language manual), [`docs/HANDOFF.md`](docs/HANDOFF.md)
(status, decisions, to-do list for whoever continues the work), [`docs/DEPLOY.md`](docs/DEPLOY.md) (technical hosting notes),
[`AGENTS.md`](AGENTS.md) and [`CLAUDE.md`](CLAUDE.md) (rules for AI coding helpers).

## The 60-second version

```powershell
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r requirements.txt
Copy-Item .env.example .env        # then open .env and fill in APP_PASSWORD and at least one API key
cd frontend; npm install; npm run build; cd ..
python main.py                     # open http://127.0.0.1:3000
```

## What is in this folder

```
README.md                 this file
AGENTS.md, CLAUDE.md      rules for AI coding helpers
Dockerfile                builds the whole app into one container (used by Railway and others)
.dockerignore             keeps secrets and junk out of that container
.gitignore                keeps secrets and junk out of GitHub
.env.example              the list of settings (names only, no secrets)
requirements.txt          Python packages
*.py                      the backend (server, database, AI providers, notifications, Model lab, ...)
frontend/                 the screen you see (React). `src/` is the code, `public/` has icons and the web manifest
tests/                    10+ self-checks that run on a throwaway database (`python tests/run_all.py`)
scripts/                  an extra smoke test
docs/                     all the instructions and project notes
```

## What was left out of this folder, and why

| Left out | Why |
| --- | --- |
| `.env` | Holds your passwords and API keys. **Never upload it.** You create your own from `.env.example`. |
| `data/` | Your real database, uploaded files and push key. Private, and created automatically. |
| `.venv/`, `node_modules/`, `frontend/dist/` | Rebuilt by the commands above, so they do not belong in GitHub. |
| `DesignBook for Dunk/` | The original icon sheets. The icons are already traced into the code. Keep them in your own files. |
| `Designnnn-main/` | An unrelated landing-page template. Keep it in its own folder or its own repository. |
| `scratch_out.txt`, `.claude/` | Local leftovers and your personal editor settings. |

## Safety rules (please read once)

1. **Never put an API key or password in a file that goes to GitHub.** Keys go into `.env` (on your computer) or into
   the hosting site's "Variables" page.
2. Keep the GitHub repository **Private** until you have decided you want it public.
3. If a key is ever uploaded by accident, **delete the key at its provider and make a new one.** Deleting the file
   from GitHub is not enough, because GitHub keeps history.

## Licence

None chosen yet. Without a licence, others may not reuse the code. Choose one before making the repository public
(see `docs/7-WHAT-COMES-NEXT.md`).

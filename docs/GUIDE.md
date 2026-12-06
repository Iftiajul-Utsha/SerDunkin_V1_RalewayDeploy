# Sir Dunkin: the plain-language guide

*Written so anyone can follow it. Lines marked **Tech:** are short notes for people who want the details.*

---

## 1. What is Sir Dunkin?

*Sir Dunkin is the app. Its assistant goes by the nickname **DUNK**.*

Sir Dunkin is **your private AI assistant that lives in a web page**. You talk to it, and it
helps you think, research, plan your days and remember things. It runs on your own computer
(or your own small server), protected by a password. Your notes, chats and calendar are stored
in one file you own, not in somebody else's cloud.

Think of it as a **personal desk with a smart helper sitting beside it**:

| On the desk | What it does |
| --- | --- |
| **Chat** | Ask anything, like a normal AI chat |
| **Research desk** | Collects topics and sources, and writes careful, referenced reports |
| **Brain dump** | Throw thoughts in quickly. They are saved as notes with no interruptions |
| **Plan** | Say "Gym every Monday at 7" and the calendar updates itself |
| **Calendar** | Month and agenda views; the assistant can add, move and clear items |
| **Memory** | What Sir Dunkin has learned about you, shown as readable summaries and files |
| **Attachments** | Add pictures, PDFs and text files to a message (paperclip, drag in, or paste) |
| **Model lab** | Tests all your AI models: speed, smarts, image reading, limits; removes broken ones |
| **Daily Digest** | A daily summary page (coming soon) |
| **Pop-up on open** | When you open the app, a small card lists what is unfinished (overdue tasks, today's items) |
| **Bell** | Alerts: a to-do is due, tokens are running low, research is finished |
| **Settings** | Models, keys, notifications, appearance, your data |

**Tech:** FastAPI (Python) backend + React/Vite/TypeScript frontend, SQLite database
(with full-text search), streaming chat over SSE.

---

## 2. Why use it? (Benefits)

- **Private:** data stays in a local database. Passwords are hashed; keys are masked.
- **Cheap or free:** it can use free AI models and rotates between several so no single free
  quota runs dry.
- **Organised:** everything you dump in ends up searchable, in order.
- **Trustworthy research:** reports cite real papers from scholarly databases and label how
  strong the evidence is. It does not invent sources.
- **Proactive:** it nudges you (bell and phone notifications) instead of waiting to be asked.
- **Works like an app on your phone:** add it to your iPhone Home Screen.
- **Yours to shape:** tone, length, instructions and "skills" (saved instructions) personalise it.
- **Light humour, switchable:** a dry, professional sense of humour you can turn off.

---

## 3. Using it day to day

1. **Unlock.** Open the page, type your passphrase, watch the glass shutter open.
2. **Pick a mode** on the home card: *Chat*, *Research*, *Brain dump* or *Plan*, then type or
   press the mic.
3. **Pick a model** (or leave it on **Auto**, which chooses a suitable one and spreads the load).
4. **Check the bell** for alerts. Tap one to jump to the right page.
5. **Open Memory** now and then to see what it remembers; delete anything you do not want kept.
6. **Settings → Usage** shows how many tokens you used (tokens are the "words" AI is billed in).

Helpful shortcuts: `Ctrl K` opens the quick command search.

---

## 4. First-time setup (about 10 minutes)

1. Install Python and Node.js. In the project folder, copy `.env.example` to `.env` and fill:
   - `APP_PASSWORD`: your passphrase (used once to create the lock).
   - `NVIDIA_API_KEY` and/or `GOOGLE_API_KEY`: AI keys (free tiers exist).
2. Build the screen once: `cd frontend`, then `npm install`, then `npm run build`.
3. Start it: `.\.venv\Scripts\python.exe main.py`. A browser tab opens.
4. Never share `.env` or the `data` folder. They hold your secrets and your life.

### Adding more AI models (OpenRouter and others), no typing
Settings → **AI providers** → add **OpenRouter** → paste its key → the list of **free models
appears by itself**. Click a model to add it; click again to remove it. Use the filter box to
search, or untick "Free only" to see paid ones. (Typing a model ID is still available, hidden
under "Add a model by its ID instead".)

### Attaching files
Press the **paperclip** (or drag files onto the message box, or paste a screenshot). Up to 6 files,
10 MB each: images, PDFs and text/code files. Pictures need a model that can see; the model list
marks those "sees images", and **Auto** picks one for you. PDFs that are scans (no selectable
text) can't be read; attach page screenshots instead.

### Choosing models with the Model lab
Settings → **Model lab** → **Test all models**. A few minutes later every model has:
*First word* (how fast it starts), *Writing speed*, *Intelligence* (8 quick questions),
*Images* (can it see), *Context* (how much it can read at once) and its **limits**
(requests and tokens left, daily quotas). "Good for" suggests jobs for it. Press
**Remove failed** to clear broken models. Use the results in *Task models & tokens* to give
each job the right model. Leave **Backup** ticked: if that model is busy or out of free
requests, Sir Dunkin uses the next suitable one and tells you.

### Turning on phone notifications (iPhone)
Needs the app online over **HTTPS** (see section 7). Then: open it in Safari, **Share → Add to
Home Screen**, open it from the new icon, **Settings → Notifications → Turn on → Allow**, then
**Send a test**. iOS 16.4 or newer is required.

---

## 5. Key ideas explained simply

- **API key:** a password that lets Sir Dunkin use an AI company's brain. Keep it secret.
- **Model:** one particular AI brain. Bigger is smarter and slower; smaller is quick.
- **Free tier / quota:** free AI has daily limits. Sir Dunkin switches to a backup key or model
  when one is full (it tells you when it does).
- **Auto:** Sir Dunkin picks the right model per task (quick for notes, strong for reports).
- **Token saver:** keeps answers short to stretch your free allowance.
- **Deep research:** it splits a question into parts, searches papers, reads them in parallel
  and cross-checks before writing.
- **Skill:** a saved instruction such as "always answer in bullet points when I plan".

**Tech:** `modelrouter.py` (task tiers, Auto), `keypool.py` (failover, cooldowns),
`scholar.py` + `deepresearch.py`, `prompts.py`, `notify.py`.

---

## 6. Safety and privacy in short

- One password, brute-force limited; login sessions are stored hashed and expire.
- Only a trusted address can talk to the app (host/origin checks). Security headers are on.
- Provider errors are shown honestly. A model you choose is never swapped silently (only
  **Auto** may fall back, and it says so).
- Backups are a JSON export (Settings → Data) that never includes your keys or password.

---

## 7. Where this project goes next

Small steps, in a sensible order. Each line is one idea.

### A. Put it online (deployment), at no cost
Ordinary hosting sites' free plans put the app to sleep, so reminders and phone alerts stop.
Vercel alone cannot run it (no permanent files, no always-on scheduler, no voice connection).
Free routes that keep it awake, best first:
1. **Oracle Cloud "Always Free" server**: always on, own disk, $0. Needs a phone number and a real
   credit/debit card (not charged). Sometimes rejects signups or is out of capacity.
2. **Your own computer (or a Raspberry Pi) plus Tailscale Funnel**: free HTTPS address, no card. The
   computer must stay on.
3. **Google Cloud's always-free small server**: needs a card; US regions only.
Paid fallback if free fails: Railway Hobby (about $5-8 a month) or Render Starter plus a disk (about $7.25).
Details, limits and links: **`docs/DEPLOY.md`** (sections 7 and 8). Whatever you pick, test iPhone push once.

### B. GitHub and repo hygiene
- Run `git init` and commit. `.gitignore` already hides `.env`, `data/`, `node_modules/`, builds.
- Suggested layout: `backend/` (Python files), `frontend/`, `docs/` (GUIDE, DEPLOY, HANDOFF),
  `tests/`, `scripts/`. Move the stray `scratch_out.txt` out and delete the unrelated
  `Designnnn-main/` template (or keep it as a separate repo for a landing page).
- Add `README` screenshots, a licence, and `.env.example` only (no real keys, ever).
- Add GitHub Actions: build the frontend and run the tests on every push.
- Before making it public, search history for secrets. A private repo is the safe default.

### C. SEO and discoverability
The app itself is private (behind a lock), so keep it out of search engines (`noindex`). SEO
belongs on a **separate public landing page**: clear title and description, Open Graph preview
image, fast loading, sitemap, one clear call to action. The `Designnnn-main` template is a
ready starting point for that page.

### D. Showcasing it (portfolio)
- A 60-second screen recording: unlock shutter, chat, research report, calendar by voice, bell.
- A case-study page: the problem, the decisions (see `HANDOFF.md`), the stack, what you learned.
- Honest "what is verified" notes and a live demo with **demo data** and a throw-away password.
- Pin the repo, add topics (`fastapi`, `react`, `ai-assistant`, `pwa`), and link it from your CV.

### E. A "second brain" and a bigger database
- **Now:** SQLite with full-text search is plenty for one person.
- **Next:** semantic search (embeddings via `sqlite-vec`) so you can ask "what did I note about X?"
- **Then:** import web pages, PDFs, bookmarks and email into research sources; tag, link and
  summarise them automatically; a weekly digest.
- **If it grows:** move to PostgreSQL + `pgvector`, with automatic daily backups.

### F. Other improvements worth doing
| Area | Idea |
| --- | --- |
| Quality | Add real automated tests; a citation checker for reports |
| Calendar | Recurring events; two-way sync with Google or Apple Calendar |
| Voice | Finish the voice mode with failover across keys |
| Notifications | Email or Telegram as a backup channel; digest of the day |
| Models | Measure token use exactly from provider responses; per-model cost view |
| Look | Self-host the background textures; accessibility and contrast audit |
| Platform | Test Safari, Firefox and a real iPhone; offline mode for notes |
| Plugins | A safe plugin system built on Skills (deliberately postponed) |
| Multi-user | Accounts and per-user data (only if it ever stops being personal) |

---

## 8. Where to look for help

- **What is built, what was decided, what is next:** `HANDOFF.md`
- **How to deploy and use on iPhone:** `docs/DEPLOY.md`
- **Rules for developers and AI helpers:** `CLAUDE.md`, `AGENTS.md`
- **Run checks:** `python tests/run_all.py` (10 offline suites, about 3 minutes) and `cd frontend; npm run build`
- **How the checks work:** `tests/README.md`

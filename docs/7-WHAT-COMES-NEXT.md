# 7. What comes next (open decisions)

Short notes on things that are not done yet. The full prioritised list is in `HANDOFF.md`, section 10.

## A. SQLite or Supabase? (decided: SQLite on Railway's free tier for now)

You chose to stay on SQLite and deploy on Railway's free tier. Supabase stays an option for later; the comparison below is kept for that day.


You said you plan a "second brain" (one store for everything your AI tools collect) in Supabase later. This repo (version 1)
uses **SQLite**: one file in `data/`. That is simplest to deploy (Railway volume, your PC, Oracle).

| | Stay on SQLite for now | Move to Supabase (Postgres) before going live |
| --- | --- | --- |
| Work | none | about 1 to 2 days of careful changes |
| Deploy anywhere | needs a disk that survives (volume) | the app can run on hosts without a disk, but uploads need cloud storage |
| Data migration later | yes, with real data | none (no data yet) |
| Free-plan catch | the host's volume rules | Supabase free projects **pause after 1 week of inactivity**, 500 MB database, 1 GB file storage, no automatic backups |
| Risk | low | things can break quietly, so all test suites must be re-run |

What a move would change: the database code in `db.py` and every place that runs SQL (about 140 places in 14 files) becomes Postgres;
the memory search (SQLite FTS5) becomes Postgres full-text search; uploads (`data/uploads/`) move to Supabase Storage; the push key
(`data/vapid_private.pem`) becomes a setting; a `DATABASE_URL` setting is added. A second-brain feature (embedding search over your notes) fits
Postgres's vector extension well.

Recommendation: decide this **before** the first real data exists. If the second brain is a firm plan, moving first costs less than moving later.
If not sure, go live on SQLite now and migrate when the second brain starts.

## B. Small things still to do
- [ ] **Search engines:** add a `noindex` marker so Google does not list the login page once the app is public.
- [x] **Pop-up when you open the app:** done. Shows overdue and unfinished items, today's items, unread alerts and memory suggestions.
- [ ] **Daily Digest page:** currently "Coming soon".
- [ ] Make the Model lab's 8 test questions harder (many models score 100%).
- [ ] Self-host the background pictures (they load from an outside site) and test on Safari and Firefox.

## C. Before making the repository public
- [ ] Choose a **licence** (for example MIT if you are happy for anyone to reuse it). Add a `LICENSE` file.
- [ ] Add screenshots to the README.
- [ ] Search the history for secrets one more time. If unsure, keep it private or start a fresh repository.
- [ ] Decide what to show of your private notes and chats: none of that is in the repository, only the code.

## D. Later ideas
Recurring calendar events, a voice mode that works with free tools, email or Telegram alerts, a landing page for portfolio and search engines,
automatic checks on every push (GitHub Actions), and a plugin system. See `HANDOFF.md`, section 10.

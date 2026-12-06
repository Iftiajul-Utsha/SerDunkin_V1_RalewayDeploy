# 8. Supabase explained (for someone who knows nothing about it)

Status: **not decided and nothing has been built.** This file is information to help you decide.
Facts come from Supabase's own pages read on 2026-12-07 (most show no date) plus measurements of this app's code.
Free tiers change: confirm numbers on [supabase.com/pricing](https://supabase.com/pricing) before you rely on them.

---

## 1. What Supabase is, in plain words

Supabase is a company that rents you a **ready-made database in the cloud**, plus some extras around it:

| Part | What it is | Do we need it? |
| --- | --- | --- |
| **Database** | **PostgreSQL ("Postgres")**, a very popular open-source database. It replaces the single file `assistant.db` | **Yes, this is the point** |
| **Storage** | A place for files (pictures, PDFs) | Yes, for uploaded attachments (or keep files in the database instead) |
| Auth, Realtime, Edge Functions | Logins for your users, live updates, small cloud functions | No. The app has its own password login |
| **Dashboard** | A website where you see tables, run SQL, look at data | Very handy |

Think of it as: **"Postgres, hosted for you, with a nice control panel."** Your app talks to it over the internet instead of reading a file.

## 2. Where does it run?

- In **Supabase's own cloud**, on **Amazon Web Services (AWS)** data centres. (Supabase's regions page uses AWS region names.)
- **You pick one region when you create a project, and cannot change it later.** Choices: US (North Virginia, Ohio, Oregon, N. California),
  Canada, Ireland, London, Paris, Frankfurt, Zurich, Stockholm, **Mumbai (ap-south-1)**, **Singapore (ap-southeast-1)**, Tokyo, Seoul,
  Sydney, São Paulo. **For you (Bangladesh), Mumbai or Singapore are the closest.**
- Why it matters: every question the app asks the database is a round trip over the internet. Put the app's host in the **same region** as the
  database, otherwise pages feel slower than with a local file.
- You can also **self-host Supabase** on your own server with Docker (its docs say this is the recommended way). Caveats from those docs: one project
  only, no managed backups, community support only, and you maintain it. If you ever had your own server anyway, plain Postgres in Docker is simpler.
  (The self-hosting page I read did not state the licence. Check the project's GitHub page if "open source" matters to you.)

## 3. The free plan (what you get for $0)

From Supabase's pricing and billing pages:

| Item | Free plan | What it means for Sir Dunkin |
| --- | --- | --- |
| Projects | **2 active** (paused ones do not count) | One is enough |
| **Database size** | **500 MB** per project (shared CPU, 500 MB RAM) | Your database is about **0.3 MB** now. Text chats and notes use very little. 500 MB is room for a very large amount of text |
| **File storage** | **1 GB total, 50 MB per file** | The app already limits uploads to 10 MB per file |
| Bandwidth (egress) | 5 GB (plus 5 GB cached) | Plenty for one user |
| Requests | "Unlimited" API requests | n/a (the app talks to Postgres directly) |
| Monthly active users | 50,000 | Not used |
| **Backups** | **None** (no daily backups, no point-in-time recovery, no downloadable backup) | **You must keep your own backups.** Supabase suggests exporting with its CLI `db dump` |
| **Pausing** | **Paused after 1 week of inactivity** ("low activity in a 7-day period") | See section 4 |
| Custom domain, uptime guarantee, email support | Not included. Community support only | Fine for personal use |
| What happens at 500 MB | **Not stated** on the pages I read | Watch your size in the dashboard |
| Connection limits on Free | **Not stated** on the pages I read | The app needs only a few connections |
| Card needed to sign up | **Not stated** on the pages I read | Check at sign-up |

Supabase does not call the free plan "not for production" in so many words, but it says paid plans are never paused and that Pro is needed to
"guarantee" this.

## 4. The pausing rule (the biggest catch)

If you do not use the project for about a week, Supabase **pauses** it. The app would then fail until you press **Restore** in the dashboard.

- The data is kept while paused. How long a paused project can be restored is **not stated** on the pages I read (third-party articles say up to a year).
- The official pages describe **no free way to prevent pausing** other than upgrading to a paid plan. (Third parties say a few database calls a day count
  as activity; I could not confirm that officially.)
- Because the scheduler in this app runs only while the server is up, a sleeping app would **not** keep the database awake. Using the app at least
  every few days is the practical fix.
- **Plan for it:** show a clear message when the database is paused, and keep your own backups (section 7).

## 5. How the app would connect (and a trap)

A long-running server like Sir Dunkin connects with a **connection string** (a long address + username + password). Supabase offers three kinds:

| Kind | Port | Network | Use it when |
| --- | --- | --- | --- |
| **Direct** | 5432 | **IPv6 only on the free plan** | The app runs on a machine that has IPv6 |
| **Session pooler** | 5432 | **IPv4 and IPv6, on every plan** | **Most hosts.** Works like direct, fully featured |
| Transaction pooler | 6543 | IPv4 | Serverless only. No prepared statements and no session features |

The trap: Supabase's own page lists **Render, Vercel and GitHub Actions as IPv4-only**, so on those you must use the **session pooler**, not the "direct" address.
The IPv4 add-on is paid, so it is off the table for you. The session pooler's username has the project ID in it (`postgres.<project-ref>`), and the host is copied from
Supabase's "Connect" dialog, not made up. **Choose session mode for Sir Dunkin.**

## 6. Security: the one thing to get right

Supabase also builds a public web API for your tables automatically. If a table is reachable through it and **Row Level Security (RLS) is off**, anyone holding the
public ("anon" / "publishable") key can read and write it. Sir Dunkin would never use that API; it connects straight to Postgres from the server.
Safe setup:

1. Turn **RLS on for every table** with **no policies** (this denies the public API completely), or keep the tables in a schema that is not exposed.
2. **Never put the secret / service key or the database password in the website code or in GitHub.** They belong only in the host's environment variables.
3. The publishable key is safe to expose, but the app does not need it at all.

## 7. Backups (because Free has none)

- Use the app's **Settings, Your data, export** regularly (chats, notes, calendar, memories; not keys, not uploaded files).
- Better: a scheduled `pg_dump` / `supabase db dump` saved somewhere you control. Add this to the plan if you proceed.

## 8. What would have to change in Sir Dunkin

I measured the code. The database layer is **small and centralised**, which is good news. Almost everything goes through one function, `db.get_conn()`.

| Measure | Number |
| --- | --- |
| Files that touch the database | 14 |
| Places that open a connection (`get_conn`) | 128 |
| SQL statements run (`conn.execute`) | 188 |
| Tables | 19 |
| SQLite-only features to translate | about 60 spots (listed below) |

**A. Database driver and connection (new code, central)**
- Replace Python's built-in SQLite with **psycopg 3** (open source) and a **connection pool** (a reusable set of open connections, because opening a fresh one for each of the 128 calls would be slow over the internet).
- Keep the same `with db.get_conn() as conn: conn.execute(...)` style by writing a thin wrapper. It converts the `?` placeholders (about 220 lines use them) to Postgres's `%s` automatically and returns rows you can read by column name, so most of the 188 statements need no edit.
- New setting `DATABASE_URL` (the session-pooler string). No more WAL setting.

**B. SQL that must be rewritten by hand**

| SQLite feature | Where | Postgres replacement |
| --- | --- | --- |
| `INSERT OR IGNORE` | 2 | `INSERT ... ON CONFLICT DO NOTHING` |
| `INSERT OR REPLACE` | 6 | `INSERT ... ON CONFLICT (key) DO UPDATE` |
| `PRAGMA ...` (foreign keys, WAL, table info) | 4 | remove, or ask `information_schema` |
| `executescript` (many statements at once) | 3 | run statements one by one |
| `ALTER TABLE ... ADD COLUMN` migrations | a handful | `ADD COLUMN IF NOT EXISTS` |
| Date functions `datetime()`, `strftime()`, `date()` | about 21 | Postgres `now()`, `to_char()`, date maths. (Timestamps are stored as plain text today and can stay that way.) |
| `LIKE` (case-insensitive in SQLite) | 7 | `ILIKE` |
| `GROUP BY` (SQLite is relaxed) | 6 | must list or aggregate every selected column |
| Error types (`sqlite3.IntegrityError` ...) | 6 | psycopg's errors |
| Row/ID details (`rowid`) | 4 | add real ID columns or drop |

**C. Memory search (small, clear)**
Today: a SQLite "FTS5" search table plus triggers, used in 2 queries (`main.py`, `prompts.py`).
New: add a `tsvector` column to `memories` with a **GIN index**, and search with `websearch_to_tsquery(...) @@ ...` ordered by `ts_rank`. The triggers and rebuild code go away.

**D. Uploaded files (`attachments.py`)**
Two choices, both free:
1. **Supabase Storage** (1 GB, 50 MB per file): the server uploads with the secret key and gives you the file back when you open the message. More code, a second service.
2. **Keep files in the database** as binary data: no extra service, but they share the 500 MB database limit. Fine for a personal app at 10 MB per file.

**E. The push key (`vapid_private.pem`)**
Today a file in `data/`. Change to an environment variable (or a database row), generated once. Anyone who turns on push on a device again must press Turn on once.

**F. Tests**
The 11 check scripts build a throwaway SQLite database. They would need a throwaway Postgres: for example a local **Postgres in Docker** (you have Docker) or a temporary schema. Decide whether to keep SQLite as a second, supported mode (keeps tests and local use simple, but you maintain two dialects) or go Postgres-only.

**G. Your existing data**
Only demo data exists today. Export a JSON backup from Settings and import it after the move, or just start fresh. Doing the move **before real data exists** is the cheapest time.

**Honest effort:** about **1 to 2 days** of careful work, then a full test run. Things that can break quietly: case-sensitivity in searches, `GROUP BY` rules, date handling, and a slower feel from network round trips.

## 9. Where the app itself would run

Supabase holds the **data only**. The app still needs a computer to run on. The benefit: with the database and files in Supabase, that computer needs **no disk**, so
free hosts that wipe files become acceptable.

| Combination (all $0) | Catches |
| --- | --- |
| Supabase + Render free | Render sleeps (about a minute to wake) and is "not for production". Use the **session pooler** (Render is IPv4-only) |
| Supabase + Oracle Always Free VM | Always on; Oracle's card and capacity issues |
| Supabase + your own PC | The PC must be on |

## 10. The "second brain" later

Supabase includes the **pgvector** extension (`create extension vector with schema extensions;`), which stores **embeddings** (number lists that capture meaning)
and finds similar items. That is how "ask my notes" or "what did I save about X?" would work. Indexes: HNSW or IVFFlat. You also need a free way to create embeddings
(for example an open-source model on your own machine); that is a separate small project.

## 11. Words you will meet

| Word | Meaning |
| --- | --- |
| Project | One Supabase database (plus its extras) |
| Region | Which AWS data centre it sits in (fixed at creation) |
| Connection string / `DATABASE_URL` | The address + user + password the app uses to reach the database |
| Pooler | A middleman that shares a few database connections among many callers |
| RLS (Row Level Security) | Rules on a table saying who may read or write. "On with no rules" means nobody through the public API |
| Publishable / anon key | A key that is safe in a web page. Gives only what the rules allow |
| Secret / service_role key | A master key. Server only, never in a browser or GitHub |
| Extension | An add-on module for Postgres (such as `vector`) |
| Dashboard | Supabase's website for your project: Table Editor, SQL Editor, Storage, Settings |

## 12. If you decide to go ahead: first steps (no code yet)

1. Create a free account at [supabase.com](https://supabase.com/) (sign in with GitHub).
2. **New project:** choose the organisation, a name (`sir-dunkin`), a **strong database password (save it in your password manager)**, and the **region: Mumbai or Singapore**.
3. Wait a couple of minutes. Open **Connect** and copy the **Session pooler** connection string. Put it in `.env` as `DATABASE_URL` (never in GitHub).
4. Dashboard, **Database, Extensions**: later enable `vector` if you want the second brain.
5. Ask for the code changes in section 8, in this order: driver and wrapper, SQL fixes, memory search, uploads, push key, tests.

## 13. Decision guide (no pressure)

- **Choose Supabase** if the second brain is a firm plan, you want a host with no disk, and you accept the weekly-use rule and keeping your own backups.
- **Stay on SQLite** (Oracle free server, or your own PC) if you want the least work and nothing to pause. You can still move later; it just means moving real data.
- Self-hosting Supabase or plain Postgres on an Oracle VM keeps everything open source and free, but then you do not need Supabase's cloud at all.

Sources: [Supabase pricing](https://supabase.com/pricing), [billing](https://supabase.com/docs/guides/platform/billing-on-supabase),
[storage limits](https://supabase.com/docs/guides/storage/uploads/file-limits), [backups](https://supabase.com/docs/guides/platform/backups),
[going to production](https://supabase.com/docs/guides/deployment/going-into-prod),
[connecting to Postgres](https://supabase.com/docs/guides/database/connecting-to-postgres),
[IPv4/IPv6](https://supabase.com/docs/guides/troubleshooting/supabase--your-network-ipv4-and-ipv6-compatibility-cHe3BP),
[regions](https://supabase.com/docs/guides/platform/regions), [pgvector](https://supabase.com/docs/guides/database/extensions/pgvector),
[full-text search](https://supabase.com/docs/guides/database/full-text-search), [self-hosting](https://supabase.com/docs/guides/self-hosting),
[Row Level Security](https://supabase.com/docs/guides/database/postgres/row-level-security), [API keys](https://supabase.com/docs/guides/api/api-keys).

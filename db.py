"""SQLite database layer (WAL mode, auto-created at data/assistant.db)."""

from __future__ import annotations

import os
import sqlite3
import uuid
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Generator

DB_PATH = Path(__file__).parent / "data" / "assistant.db"

OLD_DEFAULT_PERSONA = "You are a helpful personal assistant. Be concise and conversational."
DEFAULT_PERSONA = (
    "You are DUNK, the personal assistant inside Sir Dunkin (DUNK is your nickname; Sir Dunkin is the app). "
    "Be concise and conversational."
)

DEFAULT_SETTINGS: dict[str, str] = {
    "persona": DEFAULT_PERSONA,
    "thinking_default": "false",
    "auto_speak": "false",
    "auto_suggest_memories": "false",
    "auto_summarize": "false",
    "auto_lock_minutes": "0",
    "chat_model": "nvidia/nemotron-3-nano-omni-30b-a3b-reasoning",
    "elevenlabs_voice_id": os.getenv("ELEVENLABS_VOICE_ID", "") or "pNInz6obpgDQGcFmaJgB",
    "elevenlabs_allowance_chars": "20000",
    "reduce_effects": "false",
    # Personalization
    "pref_name": "",
    "pref_tone": "balanced",
    "pref_length": "balanced",
    "pref_format": "auto",
    "pref_language": "",
    "about_me": "",
    "response_instructions": "",
    # Research
    "research_scholarly": "true",
    "research_strictness": "scholarly_only",
    "research_sources": "openalex,crossref,arxiv,pubmed",
    "research_max_sources": "6",
    "citation_style": "numbered",
    "report_length": "standard",
    # Task routing, tokens, prompt structure
    "task_chat": "auto",
    "task_research_chat": "auto",
    "task_plan": "auto",
    "task_note": "auto",
    "task_research_query": "auto",
    "task_research_report": "auto",
    "task_deep_plan": "auto",
    "task_deep_summarize": "auto",
    "task_deep_synthesize": "auto",
    "task_summary": "auto",
    "task_extract": "auto",
    "task_session_memory": "auto",
    "task_profile": "auto",
    "task_digest": "auto",
    "excluded_models": "",
    "disabled_models": "",
    "daily_token_budget": "300000",
    "budget_action": "background",
    "max_reply_tokens": "1200",
    "token_saver": "false",
    "structured_prompts": "true",
    # Notifications
    "notify_tokens": "true",
    "notify_keys": "true",
    "notify_todos": "true",
    "notify_research": "true",
    "open_summary": "true",
    "token_alert_pct": "80",
    "todo_lead_minutes": "15",
    "todo_daily_hour": "8",
    "quiet_on": "false",
    "quiet_start": "22:00",
    "quiet_end": "07:00",
    "timezone": "",
    "playful_copy": "true",
}

# Settings the user may change through the API or a data import. Anything else
# in the settings table (e.g. password_hash) is internal and never accepted.
USER_SETTINGS: frozenset[str] = frozenset({
    "persona",
    "thinking_default",
    "auto_speak",
    "auto_suggest_memories",
    "auto_summarize",
    "auto_lock_minutes",
    "elevenlabs_voice_id",
    "elevenlabs_allowance_chars",
    "reduce_effects",
    "chat_model",
    "pref_name",
    "pref_tone",
    "pref_length",
    "pref_format",
    "pref_language",
    "about_me",
    "response_instructions",
    "research_scholarly",
    "research_strictness",
    "research_sources",
    "research_max_sources",
    "citation_style",
    "report_length",
    "task_chat",
    "task_research_chat",
    "task_plan",
    "task_note",
    "task_research_query",
    "task_research_report",
    "task_deep_plan",
    "task_deep_summarize",
    "task_deep_synthesize",
    "task_summary",
    "task_extract",
    "task_session_memory",
    "task_profile",
    "task_digest",
    "excluded_models",
    "disabled_models",
    "daily_token_budget",
    "budget_action",
    "max_reply_tokens",
    "token_saver",
    "structured_prompts",
    "notify_tokens",
    "notify_keys",
    "notify_todos",
    "notify_research",
    "open_summary",
    "token_alert_pct",
    "todo_lead_minutes",
    "todo_daily_hour",
    "quiet_on",
    "quiet_start",
    "quiet_end",
    "timezone",
    "playful_copy",
})

_FTS5_AVAILABLE: bool | None = None


def now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def new_id() -> str:
    return str(uuid.uuid4())


def _connect() -> sqlite3.Connection:
    DB_PATH.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(str(DB_PATH), check_same_thread=False, timeout=15.0)
    conn.row_factory = sqlite3.Row
    # journal_mode=WAL is persistent, so it is set once in init_db().
    conn.execute("PRAGMA foreign_keys=ON;")
    return conn


@contextmanager
def get_conn() -> Generator[sqlite3.Connection, None, None]:
    conn = _connect()
    try:
        yield conn
        conn.commit()
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()


def init_db() -> None:
    """Create tables, FTS5 index (if supported), and default settings."""
    global _FTS5_AVAILABLE
    with get_conn() as conn:
        conn.execute("PRAGMA journal_mode=WAL;")
        conn.executescript(
            """
            CREATE TABLE IF NOT EXISTS sessions (
                id TEXT PRIMARY KEY,
                title TEXT NOT NULL,
                summary TEXT NOT NULL DEFAULT '',
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS messages (
                id TEXT PRIMARY KEY,
                session_id TEXT NOT NULL,
                role TEXT NOT NULL,
                content TEXT NOT NULL,
                source TEXT NOT NULL DEFAULT 'text',
                first_token_ms REAL,
                total_ms REAL,
                truncated INTEGER NOT NULL DEFAULT 0,
                created_at TEXT NOT NULL,
                FOREIGN KEY (session_id) REFERENCES sessions(id) ON DELETE CASCADE
            );

            CREATE INDEX IF NOT EXISTS idx_messages_session_created
                ON messages(session_id, created_at);

            CREATE TABLE IF NOT EXISTS memories (
                id TEXT PRIMARY KEY,
                text TEXT NOT NULL,
                category TEXT NOT NULL DEFAULT 'other',
                pinned INTEGER NOT NULL DEFAULT 0,
                source TEXT NOT NULL DEFAULT 'manual',
                status TEXT NOT NULL DEFAULT 'active',
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS settings (
                key TEXT PRIMARY KEY,
                value TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS usage_log (
                id TEXT PRIMARY KEY,
                ts TEXT NOT NULL,
                provider TEXT NOT NULL,
                kind TEXT NOT NULL,
                ok INTEGER NOT NULL,
                http_status INTEGER,
                first_ms REAL,
                total_ms REAL,
                units REAL NOT NULL DEFAULT 0,
                unit_type TEXT NOT NULL DEFAULT 'requests',
                session_id TEXT
            );

            CREATE INDEX IF NOT EXISTS idx_usage_log_ts
                ON usage_log(ts);

            CREATE TABLE IF NOT EXISTS digests (
                id TEXT PRIMARY KEY,
                period TEXT NOT NULL,
                range_start TEXT NOT NULL,
                range_end TEXT NOT NULL,
                content TEXT NOT NULL,
                created_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS research_items (
                id TEXT PRIMARY KEY,
                title TEXT NOT NULL,
                question TEXT NOT NULL DEFAULT '',
                status TEXT NOT NULL DEFAULT 'collecting',
                report TEXT NOT NULL DEFAULT '',
                report_at TEXT,
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS research_sources (
                id TEXT PRIMARY KEY,
                research_id TEXT NOT NULL,
                kind TEXT NOT NULL DEFAULT 'note',
                content TEXT NOT NULL,
                url TEXT NOT NULL DEFAULT '',
                created_at TEXT NOT NULL,
                FOREIGN KEY (research_id) REFERENCES research_items(id) ON DELETE CASCADE
            );

            CREATE INDEX IF NOT EXISTS idx_research_sources_item
                ON research_sources(research_id, created_at);

            CREATE TABLE IF NOT EXISTS notes (
                id TEXT PRIMARY KEY,
                title TEXT NOT NULL DEFAULT '',
                content TEXT NOT NULL,
                tidy TEXT NOT NULL DEFAULT '',
                tags TEXT NOT NULL DEFAULT '',
                session_id TEXT,
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS events (
                id TEXT PRIMARY KEY,
                title TEXT NOT NULL,
                start TEXT NOT NULL,
                end TEXT,
                all_day INTEGER NOT NULL DEFAULT 1,
                category TEXT NOT NULL DEFAULT 'event',
                location TEXT NOT NULL DEFAULT '',
                notes TEXT NOT NULL DEFAULT '',
                done INTEGER NOT NULL DEFAULT 0,
                source TEXT NOT NULL DEFAULT 'manual',
                session_id TEXT,
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL
            );

            CREATE INDEX IF NOT EXISTS idx_events_start ON events(start);

            CREATE TABLE IF NOT EXISTS custom_providers (
                id TEXT PRIMARY KEY,
                name TEXT NOT NULL,
                base_url TEXT NOT NULL,
                models TEXT NOT NULL DEFAULT '[]',
                needs_key INTEGER NOT NULL DEFAULT 1,
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS provider_keys (
                id TEXT PRIMARY KEY,
                provider TEXT NOT NULL,
                label TEXT NOT NULL DEFAULT '',
                secret TEXT NOT NULL,
                status TEXT NOT NULL DEFAULT 'untested',
                last_error TEXT NOT NULL DEFAULT '',
                cooldown_until TEXT,
                last_used_at TEXT,
                position INTEGER NOT NULL DEFAULT 0,
                created_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS notifications (
                id TEXT PRIMARY KEY,
                kind TEXT NOT NULL,
                title TEXT NOT NULL,
                body TEXT NOT NULL DEFAULT '',
                level TEXT NOT NULL DEFAULT 'info',
                link TEXT NOT NULL DEFAULT '',
                dedupe_key TEXT UNIQUE,
                pushed INTEGER NOT NULL DEFAULT 0,
                created_at TEXT NOT NULL,
                read_at TEXT
            );

            CREATE INDEX IF NOT EXISTS idx_notifications_created ON notifications(created_at);

            CREATE TABLE IF NOT EXISTS push_subscriptions (
                endpoint TEXT PRIMARY KEY,
                p256dh TEXT NOT NULL,
                auth TEXT NOT NULL,
                user_agent TEXT NOT NULL DEFAULT '',
                created_at TEXT NOT NULL,
                last_ok_at TEXT
            );

            CREATE TABLE IF NOT EXISTS auth_sessions (
                token_hash TEXT PRIMARY KEY,
                created_at REAL NOT NULL,
                last_seen REAL NOT NULL
            );

            CREATE TABLE IF NOT EXISTS token_usage (
                day TEXT NOT NULL,
                model TEXT NOT NULL,
                task TEXT NOT NULL,
                prompt_tokens INTEGER NOT NULL DEFAULT 0,
                completion_tokens INTEGER NOT NULL DEFAULT 0,
                calls INTEGER NOT NULL DEFAULT 0,
                PRIMARY KEY (day, model, task)
            );

            CREATE TABLE IF NOT EXISTS skills (
                id TEXT PRIMARY KEY,
                name TEXT NOT NULL,
                instructions TEXT NOT NULL,
                trigger TEXT NOT NULL DEFAULT 'always',
                modes TEXT NOT NULL DEFAULT '',
                keywords TEXT NOT NULL DEFAULT '',
                enabled INTEGER NOT NULL DEFAULT 1,
                position INTEGER NOT NULL DEFAULT 0,
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL
            );
            """
        )

        # Migrations for databases created by older versions
        for table, column, decl in (
            ("sessions", "summary_upto", "INTEGER NOT NULL DEFAULT 0"),
            ("sessions", "mode", "TEXT NOT NULL DEFAULT 'chat'"),
            ("sessions", "research_id", "TEXT"),
            ("sessions", "memory_doc", "TEXT NOT NULL DEFAULT ''"),
            ("sessions", "memory_doc_at", "TEXT"),
            ("messages", "mode", "TEXT NOT NULL DEFAULT 'chat'"),
            ("memories", "session_id", "TEXT"),
        ):
            cols = {r["name"] for r in conn.execute(f"PRAGMA table_info({table})").fetchall()}
            if column not in cols:
                conn.execute(f"ALTER TABLE {table} ADD COLUMN {column} {decl}")

        # FTS5 index over memories, kept in sync by triggers so no code path
        # has to remember to update it. The insert trigger deletes first so
        # INSERT OR REPLACE (used by import) can't leave a stale duplicate.
        try:
            conn.executescript(
                """
                CREATE VIRTUAL TABLE IF NOT EXISTS memories_fts USING fts5(
                    memory_id UNINDEXED,
                    text
                );

                CREATE TRIGGER IF NOT EXISTS memories_fts_ai AFTER INSERT ON memories BEGIN
                    DELETE FROM memories_fts WHERE memory_id = new.id;
                    INSERT INTO memories_fts(memory_id, text) VALUES (new.id, new.text);
                END;

                CREATE TRIGGER IF NOT EXISTS memories_fts_ad AFTER DELETE ON memories BEGIN
                    DELETE FROM memories_fts WHERE memory_id = old.id;
                END;

                CREATE TRIGGER IF NOT EXISTS memories_fts_au AFTER UPDATE OF text ON memories BEGIN
                    DELETE FROM memories_fts WHERE memory_id = old.id;
                    INSERT INTO memories_fts(memory_id, text) VALUES (new.id, new.text);
                END;
                """
            )
            # Rebuild once per startup: cheap for a personal memory store, and it
            # repairs any drift left by older versions that synced by hand.
            conn.execute("DELETE FROM memories_fts")
            conn.execute(
                "INSERT INTO memories_fts(memory_id, text) SELECT id, text FROM memories"
            )
            _FTS5_AVAILABLE = True
        except sqlite3.OperationalError:
            _FTS5_AVAILABLE = False

        # Seed default settings (do not overwrite existing values)
        for k, v in DEFAULT_SETTINGS.items():
            conn.execute(
                "INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)",
                (k, v),
            )

        # The assistant is called DUNK. Only a persona that was never customised (still the old
        # default text) is updated; anything the user wrote is left alone.
        conn.execute("UPDATE settings SET value = ? WHERE key = 'persona' AND value = ?",
                     (DEFAULT_PERSONA, OLD_DEFAULT_PERSONA))

        # Model lab results (benchmark.py): one row per model, replaced on each run.
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS model_benchmarks (
                model_id TEXT PRIMARY KEY,
                label TEXT NOT NULL,
                provider TEXT NOT NULL,
                status TEXT NOT NULL,
                error TEXT NOT NULL DEFAULT '',
                latency_ms REAL,
                first_token_ms REAL,
                tokens_per_s REAL,
                iq_score REAL,
                iq_detail TEXT NOT NULL DEFAULT '[]',
                vision INTEGER,
                context_tokens INTEGER,
                max_output_tokens INTEGER,
                limits TEXT NOT NULL DEFAULT '{}',
                ran_at TEXT NOT NULL
            )
            """
        )

    import attachments  # noqa: PLC0415 (avoids a circular import at module load)

    attachments.init_table()


def fts5_available() -> bool:
    if _FTS5_AVAILABLE is None:
        init_db()
    return bool(_FTS5_AVAILABLE)


def get_setting(key: str, default: str | None = None) -> str | None:
    with get_conn() as conn:
        row = conn.execute(
            "SELECT value FROM settings WHERE key = ?", (key,)
        ).fetchone()
        return row["value"] if row else default


def set_setting(key: str, value: str) -> None:
    with get_conn() as conn:
        conn.execute(
            "INSERT INTO settings (key, value) VALUES (?, ?) "
            "ON CONFLICT(key) DO UPDATE SET value = excluded.value",
            (key, value),
        )


def get_all_settings() -> dict[str, Any]:
    with get_conn() as conn:
        rows = conn.execute("SELECT key, value FROM settings").fetchall()
    out: dict[str, Any] = {}
    for r in rows:
        k, v = r["key"], r["value"]
        if k == "password_hash":
            continue
        out[k] = v
    return out


def log_usage(
    provider: str,
    kind: str,
    ok: bool,
    http_status: int | None,
    first_ms: float | None,
    total_ms: float | None,
    units: float = 1.0,
    unit_type: str = "requests",
    session_id: str | None = None,
) -> None:
    with get_conn() as conn:
        conn.execute(
            """
            INSERT INTO usage_log
                (id, ts, provider, kind, ok, http_status, first_ms, total_ms, units, unit_type, session_id)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                new_id(),
                now_iso(),
                provider,
                kind,
                1 if ok else 0,
                http_status,
                round(first_ms, 1) if first_ms is not None else None,
                round(total_ms, 1) if total_ms is not None else None,
                units,
                unit_type,
                session_id,
            ),
        )

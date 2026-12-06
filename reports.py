"""Usage reports, latency reports, digests, and full data export/import/clear."""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
from typing import Any

import db
import modelrouter
import providers
import safety


def get_usage_report(days: int = 30) -> dict[str, Any]:
    cutoff = (datetime.now(timezone.utc) - timedelta(days=days)).isoformat()
    with db.get_conn() as conn:
        by_provider = [
            dict(r)
            for r in conn.execute(
                """
                SELECT provider, unit_type,
                       COUNT(*) AS calls,
                       SUM(CASE WHEN ok = 1 THEN 1 ELSE 0 END) AS ok_calls,
                       COALESCE(SUM(units), 0) AS total_units
                FROM usage_log
                WHERE ts >= ?
                GROUP BY provider, unit_type
                """,
                (cutoff,),
            ).fetchall()
        ]
        by_day = [
            dict(r)
            for r in conn.execute(
                """
                SELECT substr(ts, 1, 10) AS day,
                       provider,
                       unit_type,
                       COUNT(*) AS calls,
                       COALESCE(SUM(units), 0) AS total_units
                FROM usage_log
                WHERE ts >= ?
                GROUP BY day, provider, unit_type
                ORDER BY day DESC, provider ASC
                """,
                (cutoff,),
            ).fetchall()
        ]
    allowance = int(db.get_setting("elevenlabs_allowance_chars", "20000") or "20000")
    return {
        "days": days,
        "by_provider": by_provider,
        "by_day": by_day,
        "elevenlabs_allowance_chars": allowance,
    }


def get_latency_report() -> dict[str, Any]:
    with db.get_conn() as conn:
        averages = [
            dict(r)
            for r in conn.execute(
                """
                SELECT provider,
                       COUNT(*) AS calls,
                       ROUND(AVG(first_ms), 1) AS avg_first_ms,
                       ROUND(AVG(total_ms), 1) AS avg_total_ms
                FROM usage_log
                WHERE ok = 1
                GROUP BY provider
                """
            ).fetchall()
        ]
        recent = [
            dict(r)
            for r in conn.execute(
                """
                SELECT id, ts, provider, kind, ok, http_status, first_ms, total_ms, units, unit_type
                FROM usage_log
                ORDER BY ts DESC
                LIMIT 20
                """
            ).fetchall()
        ]
    return {"averages": averages, "recent": recent}


# Workspace tables included in backup/restore, with the columns accepted on import.
_WORKSPACE_TABLES: dict[str, tuple[str, ...]] = {
    "research_items": ("id", "title", "question", "status", "report", "report_at", "created_at", "updated_at"),
    "research_sources": ("id", "research_id", "kind", "content", "url", "created_at"),
    "notes": ("id", "title", "content", "tidy", "tags", "session_id", "created_at", "updated_at"),
    "events": ("id", "title", "start", "end", "all_day", "category", "location", "notes", "done",
               "source", "session_id", "created_at", "updated_at"),
    "skills": ("id", "name", "instructions", "trigger", "modes", "keywords", "enabled", "position",
               "created_at", "updated_at"),
}


def _import_workspace_rows(conn, payload: dict[str, Any], counts: dict[str, int]) -> None:
    now = db.now_iso()
    for table, cols in _WORKSPACE_TABLES.items():
        rows = payload.get(table, [])
        if not isinstance(rows, list):
            raise ValueError(f"{table} must be an array.")
        n = 0
        for row in rows:
            if not isinstance(row, dict) or not row.get("id"):
                continue
            values = {c: row.get(c) for c in cols if c in row}
            values.setdefault("created_at", now)
            if "updated_at" in cols:
                values.setdefault("updated_at", now)
            names = ", ".join(values)
            marks = ", ".join("?" for _ in values)
            try:
                conn.execute(f"INSERT OR REPLACE INTO {table} ({names}) VALUES ({marks})", list(values.values()))
                n += 1
            except Exception:
                continue  # skip rows missing required fields
        counts[table] = n


def export_all_data() -> dict[str, Any]:
    with db.get_conn() as conn:
        return {
            "exported_at": db.now_iso(),
            "sessions": [dict(r) for r in conn.execute("SELECT * FROM sessions").fetchall()],
            "messages": [dict(r) for r in conn.execute("SELECT * FROM messages").fetchall()],
            "memories": [dict(r) for r in conn.execute("SELECT * FROM memories").fetchall()],
            "settings": db.get_all_settings(),
            "digests": [dict(r) for r in conn.execute("SELECT * FROM digests").fetchall()],
            **{t: [dict(r) for r in conn.execute(f"SELECT * FROM {t}").fetchall()] for t in _WORKSPACE_TABLES},
        }


def import_all_data(payload: dict[str, Any]) -> dict[str, int]:
    if not isinstance(payload, dict):
        raise ValueError("Import payload must be a JSON object.")
    sessions = payload.get("sessions", [])
    messages = payload.get("messages", [])
    memories = payload.get("memories", [])
    digests = payload.get("digests", [])
    settings = payload.get("settings", {})

    if not all(isinstance(x, list) for x in (sessions, messages, memories, digests)):
        raise ValueError("sessions, messages, memories, and digests must be arrays.")
    if not isinstance(settings, dict):
        raise ValueError("settings must be an object.")

    # Validate memories with secret filter before touching DB
    for m in memories:
        if not isinstance(m, dict) or "text" not in m:
            raise ValueError("Each memory must be an object with 'text'.")
        safety.check_memory_safe(str(m["text"]))

    # Only user-editable settings are imported; unknown keys (including
    # password_hash) and unsupported chat models are skipped, not applied.
    clean_settings: dict[str, str] = {}
    skipped_settings = 0
    for k, v in settings.items():
        key = str(k)
        if key not in db.USER_SETTINGS or isinstance(v, (dict, list)) or v is None:
            skipped_settings += 1
            continue
        if key == "chat_model" and str(v) != "auto":
            try:
                providers.get_chat_model(str(v))
            except ValueError:
                skipped_settings += 1
                continue
        if key.startswith("task_") and not modelrouter.valid_task_value(str(v)):
            skipped_settings += 1
            continue
        clean_settings[key] = str(v)

    counts = {"sessions": 0, "messages": 0, "memories": 0, "digests": 0,
              "settings": len(clean_settings), "settings_skipped": skipped_settings}
    with db.get_conn() as conn:
        for s in sessions:
            conn.execute(
                """
                INSERT INTO sessions
                    (id, title, summary, summary_upto, mode, research_id, memory_doc, memory_doc_at,
                     created_at, updated_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(id) DO UPDATE SET
                    title = excluded.title, summary = excluded.summary, summary_upto = excluded.summary_upto,
                    mode = excluded.mode, research_id = excluded.research_id, memory_doc = excluded.memory_doc,
                    memory_doc_at = excluded.memory_doc_at, created_at = excluded.created_at,
                    updated_at = excluded.updated_at
                """,
                (
                    s["id"],
                    s.get("title", "Imported chat"),
                    s.get("summary", "") or "",
                    int(s.get("summary_upto", 0) or 0),
                    s.get("mode") if s.get("mode") in ("chat", "research", "dump", "plan") else "chat",
                    s.get("research_id"),
                    s.get("memory_doc", "") or "",
                    s.get("memory_doc_at"),
                    s.get("created_at", db.now_iso()),
                    s.get("updated_at", db.now_iso()),
                ),
            )
            counts["sessions"] += 1

        for msg in messages:
            conn.execute(
                """
                INSERT OR REPLACE INTO messages
                    (id, session_id, role, content, source, first_token_ms, total_ms, truncated, mode, created_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    msg["id"],
                    msg["session_id"],
                    msg["role"],
                    msg["content"],
                    msg.get("source", "text"),
                    msg.get("first_token_ms"),
                    msg.get("total_ms"),
                    int(msg.get("truncated", 0)),
                    msg.get("mode") if msg.get("mode") in ("chat", "research", "dump", "plan") else "chat",
                    msg.get("created_at", db.now_iso()),
                ),
            )
            counts["messages"] += 1

        for m in memories:
            mid = m.get("id") or db.new_id()
            now = db.now_iso()
            conn.execute(
                """
                INSERT OR REPLACE INTO memories
                    (id, text, category, pinned, source, status, session_id, created_at, updated_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    mid,
                    m["text"],
                    m.get("category", "other"),
                    int(m.get("pinned", 0)),
                    m.get("source", "manual"),
                    m.get("status", "active"),
                    m.get("session_id"),
                    m.get("created_at", now),
                    m.get("updated_at", now),
                ),
            )
            counts["memories"] += 1

        for d in digests:
            conn.execute(
                """
                INSERT OR REPLACE INTO digests (id, period, range_start, range_end, content, created_at)
                VALUES (?, ?, ?, ?, ?, ?)
                """,
                (
                    d["id"],
                    d.get("period", "day"),
                    d.get("range_start", ""),
                    d.get("range_end", ""),
                    d.get("content", ""),
                    d.get("created_at", db.now_iso()),
                ),
            )
            counts["digests"] += 1

        _import_workspace_rows(conn, payload, counts)

        for k, v in clean_settings.items():
            conn.execute(
                "INSERT INTO settings (key, value) VALUES (?, ?) "
                "ON CONFLICT(key) DO UPDATE SET value = excluded.value",
                (k, v),
            )

    return counts


def clear_all_data() -> None:
    """Clear sessions, messages, memories, usage_log, digests (preserve password_hash)."""
    with db.get_conn() as conn:
        conn.execute("DELETE FROM messages")
        conn.execute("DELETE FROM sessions")
        conn.execute("DELETE FROM memories")
        conn.execute("DELETE FROM usage_log")
        conn.execute("DELETE FROM digests")
        for table in ("research_sources", "research_items", "notes", "events"):
            conn.execute(f"DELETE FROM {table}")

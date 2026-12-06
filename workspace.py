"""Research desk, notes (brain dumps), calendar, and memory-file routes.

Plain `def` routes run in FastAPI's thread pool; routes that call a model are
`async` and push their SQLite work through asyncio.to_thread.
"""

from __future__ import annotations

import asyncio
import logging
import re
from datetime import date, datetime, timedelta
from typing import Any

from fastapi import APIRouter, Depends, HTTPException

import auth
import db
import deepresearch
import notify
import prompts
import providers
import scholar
from deps import body_dict, json_body, parse_json_value

log = logging.getLogger("serdunkin.workspace")
router = APIRouter(dependencies=[Depends(auth.require_auth)])

RESEARCH_STATUSES = ("collecting", "ready", "archived")
EVENT_CATEGORIES = ("event", "task", "deadline", "reminder", "focus")
CHAT_MODES = ("chat", "research", "dump", "plan")


def _rows(conn, sql: str, params: tuple | list = ()) -> list[dict]:
    return [dict(r) for r in conn.execute(sql, params).fetchall()]


def _one(conn, sql: str, params: tuple | list = ()) -> dict | None:
    r = conn.execute(sql, params).fetchone()
    return dict(r) if r else None


def short_title(text: str, limit: int = 56) -> str:
    """First sentence or line of a message, cut at a word boundary."""
    first = re.split(r"(?<=[.?!])\s|\n", (text or "").strip(), maxsplit=1)[0].strip()
    if len(first) <= limit:
        return first.rstrip(".") or "Untitled research"
    cut = first[:limit].rsplit(" ", 1)[0].rstrip(",;:-")
    return (cut or first[:limit]) + "…"


def _plain(markdown: str) -> str:
    """Markdown to a one-line plain-text preview."""
    text = re.sub(r"(?m)^\s*(#{1,6}|[-*•]|\d+[.)])\s+", "", markdown or "")
    text = re.sub(r"[*_`]{1,3}", "", text)
    return re.sub(r"\s+", " ", text).strip()


def _clip(text: str, limit: int) -> str:
    text = (text or "").strip()
    return text if len(text) <= limit else text[: limit - 1].rstrip() + "…"


# ── Research desk ─────────────────────────────────────────────────────────

def create_research_item(title: str, question: str = "") -> dict:
    rid, now = db.new_id(), db.now_iso()
    with db.get_conn() as conn:
        conn.execute(
            "INSERT INTO research_items (id, title, question, created_at, updated_at) VALUES (?, ?, ?, ?, ?)",
            (rid, _clip(title, 120) or "Untitled research", question.strip(), now, now),
        )
        return _one(conn, "SELECT * FROM research_items WHERE id = ?", (rid,))


def research_exists(rid: str) -> bool:
    with db.get_conn() as conn:
        return _one(conn, "SELECT id FROM research_items WHERE id = ?", (rid,)) is not None


@router.get("/api/research")
def list_research(q: str = ""):
    with db.get_conn() as conn:
        sql = """
            SELECT r.*,
                   (SELECT COUNT(*) FROM research_sources s WHERE s.research_id = r.id) AS source_count,
                   (SELECT COUNT(*) FROM sessions c WHERE c.research_id = r.id) AS chat_count
            FROM research_items r
        """
        params: list[Any] = []
        if q.strip():
            sql += " WHERE r.title LIKE ? OR r.question LIKE ? OR r.report LIKE ?"
            params = [f"%{q.strip()}%"] * 3
        sql += " ORDER BY r.updated_at DESC"
        return _rows(conn, sql, params)


@router.post("/api/research")
def create_research(body: Any = Depends(json_body)):
    body = body_dict(body)
    title = str(body.get("title", "")).strip()
    if not title:
        raise HTTPException(status_code=400, detail="Give the research a title.")
    return create_research_item(title, str(body.get("question", "")))


@router.get("/api/research/{rid}")
def get_research(rid: str):
    with db.get_conn() as conn:
        item = _one(conn, "SELECT * FROM research_items WHERE id = ?", (rid,))
        if not item:
            raise HTTPException(status_code=404, detail="Research item not found.")
        item["sources"] = _rows(
            conn, "SELECT * FROM research_sources WHERE research_id = ? ORDER BY created_at DESC", (rid,)
        )
        item["chats"] = _rows(
            conn,
            """
            SELECT s.id, s.title, s.updated_at,
                   (SELECT COUNT(*) FROM messages m WHERE m.session_id = s.id) AS message_count
            FROM sessions s WHERE s.research_id = ? ORDER BY s.updated_at DESC
            """,
            (rid,),
        )
    return item


@router.patch("/api/research/{rid}")
def update_research(rid: str, body: Any = Depends(json_body)):
    body = body_dict(body)
    with db.get_conn() as conn:
        item = _one(conn, "SELECT * FROM research_items WHERE id = ?", (rid,))
        if not item:
            raise HTTPException(status_code=404, detail="Research item not found.")
        title = _clip(str(body.get("title", item["title"])), 120) or item["title"]
        question = str(body.get("question", item["question"]))
        status = str(body.get("status", item["status"]))
        if status not in RESEARCH_STATUSES:
            status = item["status"]
        conn.execute(
            "UPDATE research_items SET title = ?, question = ?, status = ?, updated_at = ? WHERE id = ?",
            (title, question, status, db.now_iso(), rid),
        )
        return _one(conn, "SELECT * FROM research_items WHERE id = ?", (rid,))


@router.delete("/api/research/{rid}")
def delete_research(rid: str):
    with db.get_conn() as conn:
        conn.execute("UPDATE sessions SET research_id = NULL WHERE research_id = ?", (rid,))
        conn.execute("DELETE FROM research_sources WHERE research_id = ?", (rid,))
        cur = conn.execute("DELETE FROM research_items WHERE id = ?", (rid,))
        if cur.rowcount == 0:
            raise HTTPException(status_code=404, detail="Research item not found.")
    return {"ok": True}


def add_research_source(rid: str, content: str, url: str = "", kind: str = "note") -> dict:
    sid, now = db.new_id(), db.now_iso()
    with db.get_conn() as conn:
        conn.execute(
            "INSERT INTO research_sources (id, research_id, kind, content, url, created_at) VALUES (?, ?, ?, ?, ?, ?)",
            (sid, rid, kind, content.strip(), url.strip(), now),
        )
        conn.execute("UPDATE research_items SET updated_at = ? WHERE id = ?", (now, rid))
        return _one(conn, "SELECT * FROM research_sources WHERE id = ?", (sid,))


@router.post("/api/research/{rid}/sources")
def create_research_source(rid: str, body: Any = Depends(json_body)):
    body = body_dict(body)
    content = str(body.get("content", "")).strip()
    url = str(body.get("url", "")).strip()
    if not content and not url:
        raise HTTPException(status_code=400, detail="Add some text or a link.")
    if not research_exists(rid):
        raise HTTPException(status_code=404, detail="Research item not found.")
    kind = "link" if url and not content else str(body.get("kind", "note"))
    return add_research_source(rid, content or url, url, kind if kind in ("note", "link", "quote") else "note")


@router.delete("/api/research/{rid}/sources/{source_id}")
def delete_research_source(rid: str, source_id: str):
    with db.get_conn() as conn:
        cur = conn.execute(
            "DELETE FROM research_sources WHERE id = ? AND research_id = ?", (source_id, rid)
        )
        if cur.rowcount == 0:
            raise HTTPException(status_code=404, detail="Source not found.")
    return {"ok": True}


def _research_material(rid: str, budget: int = 24000) -> tuple[dict, str]:
    with db.get_conn() as conn:
        item = _one(conn, "SELECT * FROM research_items WHERE id = ?", (rid,))
        if not item:
            raise HTTPException(status_code=404, detail="Research item not found.")
        sources = _rows(
            conn, "SELECT kind, content, url FROM research_sources WHERE research_id = ? AND kind != 'paper' ORDER BY created_at", (rid,)
        )
        msgs = _rows(
            conn,
            """
            SELECT m.role, m.content FROM messages m
            JOIN sessions s ON s.id = m.session_id
            WHERE s.research_id = ? ORDER BY m.created_at
            """,
            (rid,),
        )
    parts: list[str] = []
    for s in sources:
        parts.append(f"[source:{s['kind']}] {s['content']}" + (f" ({s['url']})" if s["url"] and s["url"] != s["content"] else ""))
    for m in msgs:
        parts.append(f"[{m['role']}] {m['content']}")
    text = "\n".join(parts)
    if len(text) > budget:
        text = "…(older material trimmed)…\n" + text[-budget:]
    return item, text


REPORT_LENGTHS = {"brief": (250, 1000), "standard": (450, 1400), "deep": (900, 2400)}


async def generate_research_report(rid: str, notify_user: bool = False) -> dict:
    item, material = await asyncio.to_thread(_research_material, rid)
    settings = await asyncio.to_thread(db.get_all_settings)
    papers = await asyncio.to_thread(scholar.saved_papers, rid)
    if settings.get("research_scholarly", "true") == "true" and not papers:
        await scholar.research_context(f"{item['title']}. {item['question']}".strip(), rid)
        papers = await asyncio.to_thread(scholar.saved_papers, rid)
    if not material.strip() and not papers:
        raise HTTPException(status_code=400, detail="Add a source or chat about this topic before writing a report.")
    words, max_tokens = REPORT_LENGTHS.get(settings.get("report_length", "standard"), REPORT_LENGTHS["standard"])
    strict = settings.get("research_strictness", "scholarly_only") == "scholarly_only"
    author_year = settings.get("citation_style", "numbered") != "numbered"
    verified = "\n".join(f"[{i}] {p['line']}" for i, p in enumerate(papers, 1)) or "(none found)"
    personal = await asyncio.to_thread(prompts.build_personalization, "research", item["title"])
    system = (
        "You are a careful research analyst writing a briefing for a busy person. Write precise, easy-to-scan "
        "Markdown with these sections:\n"
        "## In short: 2-3 sentences answering the research question.\n"
        "## Key findings: 3-7 bullets, most important first. Cite verified sources after each claim "
        + ("as (Author, Year)" if author_year else "as [1], [2]")
        + "; mark anything without a verified source as (unverified).\n"
        "## Details: short paragraphs or bullets with supporting specifics.\n"
        "## Open questions: what is still unknown.\n"
        "## Next steps: concrete actions.\n"
        "## Sources: list ONLY the verified scholarly sources you cited, with their DOI or link, exactly as "
        "given. Write 'No verified scholarly sources found' if there are none.\n"
        "Rules: use ONLY the verified sources for factual claims. Never invent sources, authors, DOIs, "
        "numbers or quotes. Mark arXiv items as preprints (not peer reviewed). "
        + ("Treat social media, blogs, news and pasted posts only as claims to check, never as evidence. " if strict else
           "User-provided material may be used but must be labelled unverified. ")
        + f"Keep it under {words} words."
    )
    if personal:
        system += "\n\n" + personal
    prompt = [
        {"role": "system", "content": system},
        {
            "role": "user",
            "content": (
                f"Research topic: {item['title']}\nQuestion: {item['question'] or '(not stated)'}\n\n"
                f"Verified scholarly sources:\n{verified}\n\n"
                f"User-provided material (unverified):\n{material or '(none)'}"
            ),
        },
    ]
    try:
        report = await providers.complete_once(prompt, kind="research_report", max_tokens=max_tokens)
    except RuntimeError as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc

    def save() -> dict:
        now = db.now_iso()
        with db.get_conn() as conn:
            conn.execute(
                "UPDATE research_items SET report = ?, report_at = ?, status = 'ready', updated_at = ? WHERE id = ?",
                (report, now, now, rid),
            )
            return _one(conn, "SELECT * FROM research_items WHERE id = ?", (rid,))

    saved = await asyncio.to_thread(save)
    if notify_user:
        await asyncio.to_thread(
            notify.emit, "research", f"Report ready: {item['title']}",
            f"Written from {len(papers)} verified source{'s' if len(papers) != 1 else ''}.", "#research", "success",
            f"report:{rid}:{db.now_iso()[:16]}",
        )
    return saved


@router.post("/api/research/{rid}/deep")
async def deep_research_route(rid: str):
    """Run the multi-step deep research pipeline on a topic and save the report."""
    item, _ = await asyncio.to_thread(_research_material, rid)
    question = f"{item['title']}. {item['question']}".strip()
    try:
        result = await deepresearch.run(rid, question)
    except RuntimeError as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc
    return {"models": result["models"], "papers": result["papers"], "subquestions": result["subquestions"]}


@router.post("/api/research/search")
async def preview_scholar_search(body: Any = Depends(json_body)):
    """Try the scholarly search with the current Settings (no model call, nothing saved)."""
    q = str(body_dict(body).get("q", "")).strip()
    if len(q) < 3:
        raise HTTPException(status_code=400, detail="Type a topic to search for.")
    settings = await asyncio.to_thread(db.get_all_settings)
    sources = [s for s in settings.get("research_sources", "").split(",") if s in scholar.SOURCES]
    try:
        limit = max(2, min(12, int(settings.get("research_max_sources", "6"))))
    except ValueError:
        limit = 6
    papers = await scholar.search(q, sources, limit)
    return {"query": q, "results": [{**p, "citation": scholar.cite(p)} for p in papers]}


@router.post("/api/research/{rid}/report")
async def write_research_report(rid: str):
    return await generate_research_report(rid, notify_user=True)


# ── Notes (brain dumps) ───────────────────────────────────────────────────

def create_note(content: str, session_id: str | None = None) -> dict:
    nid, now = db.new_id(), db.now_iso()
    first_line = content.strip().splitlines()[0] if content.strip() else ""
    with db.get_conn() as conn:
        conn.execute(
            "INSERT INTO notes (id, title, content, session_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)",
            (nid, _clip(first_line, 70), content.strip(), session_id, now, now),
        )
        return _one(conn, "SELECT * FROM notes WHERE id = ?", (nid,))


async def organize_note(note_id: str) -> None:
    """Give a brain dump a title, tags, and a tidy bullet version (runs in the background)."""
    with db.get_conn() as conn:
        note = _one(conn, "SELECT * FROM notes WHERE id = ?", (note_id,))
    if not note:
        return
    prompt = [
        {
            "role": "system",
            "content": (
                "The user brain-dumped a thought. Organize it without adding new ideas. Return ONLY JSON: "
                '{"title": "<= 8 words", "tags": ["1-4 lowercase tags"], "tidy": "Markdown bullets that '
                'restate the thought clearly, keeping every concrete detail"}'
            ),
        },
        {"role": "user", "content": note["content"]},
    ]
    raw = await providers.complete_once(prompt, kind="note", max_tokens=600)
    data = parse_json_value(raw, dict)
    if not data:
        log.warning("Note organizer returned no JSON object: %.200r", raw)
        return
    tags = data.get("tags") if isinstance(data.get("tags"), list) else []
    tag_text = ", ".join(_clip(str(t).lower(), 24) for t in tags[:4] if str(t).strip())

    def save() -> None:
        with db.get_conn() as conn:
            conn.execute(
                "UPDATE notes SET title = ?, tags = ?, tidy = ?, updated_at = ? WHERE id = ?",
                (_clip(str(data.get("title") or note["title"]), 80), tag_text,
                 str(data.get("tidy") or ""), db.now_iso(), note_id),
            )

    await asyncio.to_thread(save)


@router.get("/api/notes")
def list_notes(q: str = ""):
    with db.get_conn() as conn:
        if q.strip():
            like = f"%{q.strip()}%"
            return _rows(
                conn,
                "SELECT * FROM notes WHERE title LIKE ? OR content LIKE ? OR tags LIKE ? ORDER BY created_at DESC",
                (like, like, like),
            )
        return _rows(conn, "SELECT * FROM notes ORDER BY created_at DESC")


@router.post("/api/notes")
def add_note(body: Any = Depends(json_body)):
    body = body_dict(body)
    content = str(body.get("content", "")).strip()
    if not content:
        raise HTTPException(status_code=400, detail="Write something to save.")
    return create_note(content)


@router.patch("/api/notes/{note_id}")
def update_note(note_id: str, body: Any = Depends(json_body)):
    body = body_dict(body)
    with db.get_conn() as conn:
        note = _one(conn, "SELECT * FROM notes WHERE id = ?", (note_id,))
        if not note:
            raise HTTPException(status_code=404, detail="Note not found.")
        conn.execute(
            "UPDATE notes SET title = ?, content = ?, tags = ?, updated_at = ? WHERE id = ?",
            (
                _clip(str(body.get("title", note["title"])), 80),
                str(body.get("content", note["content"])),
                str(body.get("tags", note["tags"])),
                db.now_iso(),
                note_id,
            ),
        )
        return _one(conn, "SELECT * FROM notes WHERE id = ?", (note_id,))


@router.delete("/api/notes/{note_id}")
def delete_note(note_id: str):
    with db.get_conn() as conn:
        if conn.execute("DELETE FROM notes WHERE id = ?", (note_id,)).rowcount == 0:
            raise HTTPException(status_code=404, detail="Note not found.")
    return {"ok": True}


# ── Calendar ──────────────────────────────────────────────────────────────

def _valid_when(value: Any) -> str | None:
    """Accept YYYY-MM-DD or YYYY-MM-DDTHH:MM[:SS]; return it normalized, else None."""
    text = str(value or "").strip().replace(" ", "T")
    if not text:
        return None
    # Longest format first, so a datetime is never cut down to its date.
    for fmt, width, out in (("%Y-%m-%dT%H:%M:%S", 19, "%Y-%m-%dT%H:%M"),
                            ("%Y-%m-%dT%H:%M", 16, "%Y-%m-%dT%H:%M"),
                            ("%Y-%m-%d", 10, "%Y-%m-%d")):
        try:
            return datetime.strptime(text[:width], fmt).strftime(out)
        except ValueError:
            continue
    return None


def _event_fields(data: dict, existing: dict | None = None) -> dict:
    base = existing or {}
    title = _clip(str(data.get("title", base.get("title", ""))), 140)
    start = _valid_when(data.get("start", base.get("start")))
    if not title:
        raise ValueError("An event needs a title.")
    if not start:
        raise ValueError("An event needs a start date like 2026-12-24 or 2026-12-24T15:00.")
    end = _valid_when(data.get("end", base.get("end"))) if data.get("end", base.get("end")) else None
    if end and end < start:
        end = None
    all_day = data.get("all_day", base.get("all_day"))
    all_day = int(bool(all_day)) if all_day is not None else int("T" not in start)
    category = str(data.get("category", base.get("category", "event")))
    if category not in EVENT_CATEGORIES:
        category = "event"
    return {
        "title": title,
        "start": start,
        "end": end,
        "all_day": all_day,
        "category": category,
        "location": _clip(str(data.get("location", base.get("location", "")) or ""), 140),
        "notes": str(data.get("notes", base.get("notes", "")) or ""),
        "done": int(bool(data.get("done", base.get("done", 0)))),
    }


def insert_event(data: dict, source: str = "manual", session_id: str | None = None) -> dict:
    f = _event_fields(data)
    eid, now = db.new_id(), db.now_iso()
    with db.get_conn() as conn:
        conn.execute(
            """
            INSERT INTO events (id, title, start, end, all_day, category, location, notes, done,
                                source, session_id, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (eid, f["title"], f["start"], f["end"], f["all_day"], f["category"], f["location"],
             f["notes"], f["done"], source, session_id, now, now),
        )
        return _one(conn, "SELECT * FROM events WHERE id = ?", (eid,))


def patch_event(eid: str, data: dict) -> dict | None:
    with db.get_conn() as conn:
        existing = _one(conn, "SELECT * FROM events WHERE id = ?", (eid,))
        if not existing:
            return None
        f = _event_fields(data, existing)
        conn.execute(
            """
            UPDATE events SET title = ?, start = ?, end = ?, all_day = ?, category = ?, location = ?,
                              notes = ?, done = ?, updated_at = ?
            WHERE id = ?
            """,
            (f["title"], f["start"], f["end"], f["all_day"], f["category"], f["location"], f["notes"],
             f["done"], db.now_iso(), eid),
        )
        return _one(conn, "SELECT * FROM events WHERE id = ?", (eid,))


@router.get("/api/events")
def list_events(start: str = "", end: str = "", q: str = ""):
    clauses, params = [], []
    if start:
        clauses.append("COALESCE(end, start) >= ?")
        params.append(start)
    if end:
        clauses.append("start <= ?")
        params.append(end + "T23:59" if len(end) == 10 else end)
    if q.strip():
        clauses.append("(title LIKE ? OR notes LIKE ? OR location LIKE ?)")
        params += [f"%{q.strip()}%"] * 3
    where = ("WHERE " + " AND ".join(clauses)) if clauses else ""
    with db.get_conn() as conn:
        return _rows(conn, f"SELECT * FROM events {where} ORDER BY start ASC", params)


@router.post("/api/events")
def create_event(body: Any = Depends(json_body)):
    try:
        return insert_event(body_dict(body))
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.patch("/api/events/{eid}")
def update_event(eid: str, body: Any = Depends(json_body)):
    try:
        row = patch_event(eid, body_dict(body))
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    if not row:
        raise HTTPException(status_code=404, detail="Event not found.")
    return row


@router.delete("/api/events/{eid}")
def delete_event(eid: str):
    with db.get_conn() as conn:
        if conn.execute("DELETE FROM events WHERE id = ?", (eid,)).rowcount == 0:
            raise HTTPException(status_code=404, detail="Event not found.")
    return {"ok": True}


def _calendar_context() -> str:
    today = date.today()
    lo = (today - timedelta(days=7)).isoformat()
    hi = (today + timedelta(days=90)).isoformat() + "T23:59"
    with db.get_conn() as conn:
        rows = _rows(
            conn,
            "SELECT id, title, start, end, category, done FROM events WHERE start >= ? AND start <= ? ORDER BY start LIMIT 120",
            (lo, hi),
        )
    if not rows:
        return "(no events)"
    return "\n".join(
        f"{r['id']} | {r['title']} | {r['start']} | {r['end'] or '-'} | {r['category']} | {'done' if r['done'] else 'open'}"
        for r in rows
    )


async def run_calendar_assistant(text: str, history: list[dict] | None = None,
                                 session_id: str | None = None) -> dict:
    """Let the model turn a request into calendar changes, then apply them.

    Returns {"reply": str, "changes": [{"op":..., "event":...}], "errors": [...]}.
    """
    today = date.today()
    context = await asyncio.to_thread(_calendar_context)
    convo = ""
    if history:
        convo = "\n".join(f"{m['role']}: {_clip(m['content'], 400)}" for m in history[-6:])
    prompt = [
        {
            "role": "system",
            "content": (
                "You manage the user's personal calendar and to-do schedule. "
                f"Today is {today.strftime('%A')}, {today.isoformat()}. Interpret relative dates from today.\n"
                "Existing events (id | title | start | end | category | status):\n"
                f"{context}\n\n"
                "Return ONLY a JSON object, no code fences:\n"
                '{"reply": "short confirmation for the user, mention dates in plain words", '
                '"actions": [{"op": "create|update|delete|complete", "id": "existing id for update/delete/complete", '
                '"title": "...", "start": "YYYY-MM-DD or YYYY-MM-DDTHH:MM", "end": "optional", '
                '"all_day": true, "category": "event|task|deadline|reminder|focus", "location": "", "notes": ""}]}\n'
                "Use an empty actions list if the request needs no change (for example a question about the schedule; "
                "answer it in reply). Ask a short question in reply instead of guessing when a date is missing."
            ),
        },
        {"role": "user", "content": (f"Recent conversation:\n{convo}\n\nRequest: {text}" if convo else text)},
    ]
    raw = await providers.complete_once(prompt, kind="plan", session_id=session_id, max_tokens=900)
    data = parse_json_value(raw, dict)
    if not data:
        return {"reply": raw.strip() or "I couldn't work out a calendar change from that.", "changes": [], "errors": []}

    changes: list[dict] = []
    errors: list[str] = []
    actions = data.get("actions") if isinstance(data.get("actions"), list) else []

    def apply() -> None:
        for act in actions[:20]:
            if not isinstance(act, dict):
                continue
            op = str(act.get("op", "create")).lower()
            try:
                if op == "create":
                    changes.append({"op": "create", "event": insert_event(act, source="ai", session_id=session_id)})
                elif op in ("update", "complete"):
                    patch = dict(act)
                    if op == "complete":
                        patch = {"done": True}
                    row = patch_event(str(act.get("id", "")), patch)
                    if row:
                        changes.append({"op": op, "event": row})
                    else:
                        errors.append(f"No event with id {act.get('id')}")
                elif op == "delete":
                    with db.get_conn() as conn:
                        row = _one(conn, "SELECT * FROM events WHERE id = ?", (str(act.get("id", "")),))
                        if row:
                            conn.execute("DELETE FROM events WHERE id = ?", (row["id"],))
                            changes.append({"op": "delete", "event": row})
                        else:
                            errors.append(f"No event with id {act.get('id')}")
            except ValueError as exc:
                errors.append(str(exc))

    await asyncio.to_thread(apply)
    reply = str(data.get("reply") or "").strip() or (
        f"Updated your calendar ({len(changes)} change{'s' if len(changes) != 1 else ''})." if changes else "No changes made."
    )
    return {"reply": reply, "changes": changes, "errors": errors}


@router.post("/api/calendar/assist")
async def calendar_assist(body: Any = Depends(json_body)):
    text = str(body_dict(body).get("text", "")).strip()
    if not text:
        raise HTTPException(status_code=400, detail="Describe what to add or change.")
    try:
        return await run_calendar_assistant(text)
    except RuntimeError as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc


# ── Memory overview & per-session memory files ───────────────────────────

@router.get("/api/memory/overview")
def memory_overview():
    with db.get_conn() as conn:
        counts = {r["category"]: r["n"] for r in conn.execute(
            "SELECT category, COUNT(*) AS n FROM memories WHERE status = 'active' GROUP BY category"
        ).fetchall()}
        pending = conn.execute("SELECT COUNT(*) FROM memories WHERE status = 'pending'").fetchone()[0]
        pinned = _rows(conn, "SELECT * FROM memories WHERE status = 'active' AND pinned = 1 ORDER BY updated_at DESC")
        recent = _rows(conn, "SELECT * FROM memories WHERE status = 'active' ORDER BY created_at DESC LIMIT 6")
        files = conn.execute("SELECT COUNT(*) FROM sessions WHERE memory_doc != ''").fetchone()[0]
        sessions = conn.execute("SELECT COUNT(*) FROM sessions").fetchone()[0]
        notes = conn.execute("SELECT COUNT(*) FROM notes").fetchone()[0]
    return {
        "counts": counts,
        "total": sum(counts.values()),
        "pending": pending,
        "pinned": pinned,
        "recent": recent,
        "session_files": files,
        "sessions": sessions,
        "notes": notes,
        "profile": db.get_setting("memory_profile", "") or "",
        "profile_at": db.get_setting("memory_profile_at", "") or "",
    }


@router.post("/api/memory/profile")
async def write_profile_summary():
    def load() -> list[dict]:
        with db.get_conn() as conn:
            return _rows(conn, "SELECT category, text FROM memories WHERE status = 'active' ORDER BY pinned DESC, updated_at DESC LIMIT 80")

    facts = await asyncio.to_thread(load)
    if not facts:
        raise HTTPException(status_code=400, detail="Save a few memories first, then write the summary.")
    prompt = [
        {"role": "system", "content": (
            "Write a compact profile of the user from these saved facts: 3-5 short sentences in second person "
            "(\"You ...\"), grouping related facts. No new information, no headings."
        )},
        {"role": "user", "content": "\n".join(f"- [{f['category']}] {f['text']}" for f in facts)},
    ]
    try:
        text = await providers.complete_once(prompt, kind="profile", max_tokens=400)
    except RuntimeError as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc
    now = db.now_iso()
    await asyncio.to_thread(db.set_setting, "memory_profile", text)
    await asyncio.to_thread(db.set_setting, "memory_profile_at", now)
    return {"profile": text, "profile_at": now}


@router.get("/api/memory/sessions")
def list_session_files(q: str = ""):
    sql = """
        SELECT s.id, s.title, s.mode, s.summary, s.memory_doc, s.memory_doc_at, s.created_at, s.updated_at,
               (SELECT COUNT(*) FROM messages m WHERE m.session_id = s.id) AS message_count,
               (SELECT COUNT(*) FROM memories f WHERE f.session_id = s.id AND f.status = 'active') AS fact_count
        FROM sessions s
    """
    params: list[Any] = []
    if q.strip():
        sql += " WHERE s.title LIKE ? OR s.memory_doc LIKE ?"
        params = [f"%{q.strip()}%"] * 2
    sql += " ORDER BY s.updated_at DESC"
    with db.get_conn() as conn:
        rows = _rows(conn, sql, params)
    for r in rows:
        r["excerpt"] = _clip(_plain(r["memory_doc"] or r["summary"]), 220)
        del r["memory_doc"]
    return rows


@router.get("/api/memory/sessions/{session_id}")
def get_session_file(session_id: str):
    with db.get_conn() as conn:
        sess = _one(conn, "SELECT * FROM sessions WHERE id = ?", (session_id,))
        if not sess:
            raise HTTPException(status_code=404, detail="Session not found.")
        sess["facts"] = _rows(conn, "SELECT * FROM memories WHERE session_id = ? ORDER BY created_at", (session_id,))
        sess["notes"] = _rows(conn, "SELECT * FROM notes WHERE session_id = ? ORDER BY created_at", (session_id,))
        sess["events"] = _rows(conn, "SELECT * FROM events WHERE session_id = ? ORDER BY start", (session_id,))
        sess["message_count"] = conn.execute(
            "SELECT COUNT(*) FROM messages WHERE session_id = ?", (session_id,)
        ).fetchone()[0]
    return sess


async def generate_session_memory(session_id: str) -> dict:
    def load() -> tuple[dict | None, list[dict]]:
        with db.get_conn() as conn:
            sess = _one(conn, "SELECT * FROM sessions WHERE id = ?", (session_id,))
            msgs = _rows(conn, "SELECT role, content FROM messages WHERE session_id = ? ORDER BY created_at, rowid", (session_id,))
        return sess, msgs

    sess, msgs = await asyncio.to_thread(load)
    if not sess:
        raise HTTPException(status_code=404, detail="Session not found.")
    if not msgs:
        raise HTTPException(status_code=400, detail="This session has no messages yet.")
    transcript = "\n".join(f"{m['role']}: {m['content']}" for m in msgs)
    if len(transcript) > 28000:
        transcript = transcript[:8000] + "\n…(middle trimmed)…\n" + transcript[-20000:]
    prompt = [
        {"role": "system", "content": (
            "Write a memory file for this conversation so it can be reused later. Markdown with sections:\n"
            "## Overview — 2 sentences on what the conversation was about.\n"
            "## Key points — the facts, ideas and answers worth keeping.\n"
            "## Decisions — what was decided (or 'None').\n"
            "## Open items — follow-ups, questions, to-dos (or 'None').\n"
            "Be specific and concise; keep names, numbers and dates."
        )},
        {"role": "user", "content": f"Conversation title: {sess['title']}\n\n{transcript}"},
    ]
    doc = await providers.complete_once(prompt, kind="session_memory", session_id=session_id, max_tokens=1200)
    now = db.now_iso()

    def save() -> None:
        with db.get_conn() as conn:
            conn.execute("UPDATE sessions SET memory_doc = ?, memory_doc_at = ? WHERE id = ?", (doc, now, session_id))

    await asyncio.to_thread(save)
    return {"id": session_id, "memory_doc": doc, "memory_doc_at": now}


@router.post("/api/memory/sessions/{session_id}")
async def write_session_memory(session_id: str):
    try:
        return await generate_session_memory(session_id)
    except RuntimeError as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc

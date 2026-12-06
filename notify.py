"""Notifications: an in-app inbox plus real Web Push (works on iPhone Home Screen web apps).

Alerts are created by `emit()` (de-duplicated, respecting the per-type switches in Settings)
and by a small scheduler loop that watches the calendar, the daily token budget and key
health. Each alert is stored for the in-app bell and, unless it falls in quiet hours, sent as
a Web Push message to every subscribed device.

Web Push basics (RFC 8030 / 8291 / 8292): the browser gives us an endpoint and keys when the
user allows notifications; we encrypt a small JSON payload and sign it with our VAPID key.
iOS only delivers push to a site that was added to the Home Screen and served over HTTPS.
"""

from __future__ import annotations

import asyncio
import base64
import json
import logging
import os
import sqlite3
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from typing import Any
from zoneinfo import ZoneInfo

from fastapi import APIRouter, Depends, HTTPException

import auth
import db
from deps import body_dict, json_body

log = logging.getLogger("serdunkin.notify")
router = APIRouter(dependencies=[Depends(auth.require_auth)])

KIND_SETTING = {"tokens": "notify_tokens", "keys": "notify_keys", "todos": "notify_todos", "research": "notify_research"}
VAPID_PATH = Path(__file__).parent / "data" / "vapid_private.pem"
SCHEDULER_SECONDS = 30


# ── Time helpers ──────────────────────────────────────────────────────────

def user_tz(settings: dict[str, str]) -> Any:
    name = (settings.get("timezone") or "").strip()
    if name:
        try:
            return ZoneInfo(name)
        except Exception:
            log.warning("Unknown time zone %r, using the server's", name)
    return datetime.now().astimezone().tzinfo


def _minutes(hhmm: str, default: int) -> int:
    try:
        h, m = hhmm.split(":")
        return int(h) * 60 + int(m)
    except Exception:
        return default


def in_quiet_hours(settings: dict[str, str], now_local: datetime) -> bool:
    if settings.get("quiet_on") != "true":
        return False
    start, end = _minutes(settings.get("quiet_start", "22:00"), 1320), _minutes(settings.get("quiet_end", "07:00"), 420)
    cur = now_local.hour * 60 + now_local.minute
    return start <= cur < end if start < end else (cur >= start or cur < end)


# ── Creating alerts ───────────────────────────────────────────────────────

def emit(kind: str, title: str, body: str = "", link: str = "", level: str = "info", dedupe: str | None = None) -> dict | None:
    """Store an alert (once per dedupe key). Returns it, or None if skipped or already sent."""
    switch = KIND_SETTING.get(kind)
    if switch and db.get_setting(switch, "true") == "false":
        return None
    nid = db.new_id()
    try:
        with db.get_conn() as conn:
            cur = conn.execute(
                "INSERT OR IGNORE INTO notifications (id, kind, title, body, level, link, dedupe_key, created_at) "
                "VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
                (nid, kind, title[:140], body[:400], level, link, dedupe, db.now_iso()),
            )
            if cur.rowcount == 0:
                return None
            return dict(conn.execute("SELECT * FROM notifications WHERE id = ?", (nid,)).fetchone())
    except sqlite3.Error:
        log.exception("Could not store notification")
        return None


# ── Watchers ──────────────────────────────────────────────────────────────

def check_due(now_utc: datetime | None = None) -> int:
    """Alert for calendar items starting soon (timed) or due today (all-day). Returns alerts created."""
    st = db.get_all_settings()
    if st.get("notify_todos") == "false":
        return 0
    tz = user_tz(st)
    now = (now_utc or datetime.now(timezone.utc)).astimezone(tz)
    try:
        lead = max(0, int(st.get("todo_lead_minutes", "15")))
        daily_hour = max(0, min(23, int(st.get("todo_daily_hour", "8"))))
    except ValueError:
        lead, daily_hour = 15, 8
    lo = (now.date().toordinal() - 1, now.date().toordinal() + 2)
    lo_s, hi_s = date.fromordinal(lo[0]).isoformat(), date.fromordinal(lo[1]).isoformat()
    with db.get_conn() as conn:
        rows = [dict(r) for r in conn.execute(
            "SELECT * FROM events WHERE done = 0 AND start >= ? AND start < ? ORDER BY start", (lo_s, hi_s)
        ).fetchall()]
    made = 0
    for ev in rows:
        if "T" in ev["start"]:
            try:
                start = datetime.fromisoformat(ev["start"]).replace(tzinfo=tz)
            except ValueError:
                continue
            mins = (start - now).total_seconds() / 60
            if -5 <= mins <= lead:
                when = "Starting now" if mins <= 1 else f"Starts in {round(mins)} min"
                place = f" · {ev['location']}" if ev["location"] else ""
                if emit("todos", ev["title"], when + place, "#calendar", "warn", f"due:{ev['id']}:{ev['start']}"):
                    made += 1
        else:
            if ev["start"][:10] == now.date().isoformat() and now.hour >= daily_hour:
                label = {"deadline": "Deadline today", "task": "Task for today", "reminder": "Reminder"}.get(ev["category"], "Today")
                if emit("todos", ev["title"], label, "#calendar", "warn", f"day:{ev['id']}:{ev['start']}"):
                    made += 1
    return made


def check_tokens() -> int:
    """Alert once per day at the warning level and once when the daily token limit is reached."""
    import modelrouter

    st = db.get_all_settings()
    if st.get("notify_tokens") == "false":
        return 0
    limit = modelrouter.budget()
    if not limit:
        return 0
    used = modelrouter.used_today()
    pct = used / limit * 100
    try:
        warn = max(10, min(99, int(st.get("token_alert_pct", "80"))))
    except ValueError:
        warn = 80
    day = datetime.now(timezone.utc).strftime("%Y-%m-%d")
    made = 0
    if pct >= 100:
        if emit("tokens", "Daily token limit reached",
                f"About {used:,} of {limit:,} estimated tokens used. Background jobs are paused.", "#settings", "error", f"tok100:{day}"):
            made += 1
    elif pct >= warn:
        if emit("tokens", f"{round(pct)}% of today's tokens used",
                f"About {used:,} of {limit:,} estimated tokens. Raise the limit or turn on Token saver in Settings.", "#settings", "warn", f"tok{warn}:{day}"):
            made += 1
    return made


# ── Web Push ──────────────────────────────────────────────────────────────

def _vapid():
    from py_vapid import Vapid

    VAPID_PATH.parent.mkdir(parents=True, exist_ok=True)
    if VAPID_PATH.is_file():
        return Vapid.from_file(str(VAPID_PATH))
    v = Vapid()
    v.generate_keys()
    v.save_key(str(VAPID_PATH))
    try:
        os.chmod(VAPID_PATH, 0o600)
    except OSError:
        pass
    return v


def public_key() -> str:
    """The application server key the browser needs to subscribe (URL-safe base64)."""
    from cryptography.hazmat.primitives import serialization

    raw = _vapid().public_key.public_bytes(serialization.Encoding.X962, serialization.PublicFormat.UncompressedPoint)
    return base64.urlsafe_b64encode(raw).rstrip(b"=").decode()


def vapid_subject() -> str:
    explicit = os.getenv("VAPID_SUBJECT", "").strip()
    if explicit:
        return explicit
    host = next((h.strip() for h in os.getenv("PUBLIC_HOSTS", "").split(",") if h.strip()), "")
    return f"https://{host}" if host else "mailto:admin@example.com"


def subscriptions() -> list[dict]:
    with db.get_conn() as conn:
        return [dict(r) for r in conn.execute("SELECT * FROM push_subscriptions").fetchall()]


def _send(sub: dict, payload: dict) -> str:
    """Send one push. Returns 'ok', 'gone' (subscription expired) or 'error'."""
    from pywebpush import WebPushException, webpush

    try:
        webpush(
            subscription_info={"endpoint": sub["endpoint"], "keys": {"p256dh": sub["p256dh"], "auth": sub["auth"]}},
            data=json.dumps(payload),
            vapid_private_key=str(VAPID_PATH) if VAPID_PATH.is_file() else _vapid_path(),
            vapid_claims={"sub": vapid_subject()},
            ttl=3600,
            timeout=15,
        )
        return "ok"
    except WebPushException as exc:
        status = getattr(exc.response, "status_code", None)
        if status in (404, 410):
            return "gone"
        log.warning("Push failed (%s): %s", status, str(exc)[:200])
        return "error"
    except Exception as exc:  # network etc.
        log.warning("Push failed: %s", str(exc)[:200])
        return "error"


def _vapid_path() -> str:
    _vapid()
    return str(VAPID_PATH)


async def push_to_all(payload: dict) -> dict[str, int]:
    subs = await asyncio.to_thread(subscriptions)
    result = {"sent": 0, "gone": 0, "failed": 0}
    for sub in subs:
        outcome = await asyncio.to_thread(_send, sub, payload)
        if outcome == "ok":
            result["sent"] += 1
            await asyncio.to_thread(_touch_sub, sub["endpoint"])
        elif outcome == "gone":
            result["gone"] += 1
            await asyncio.to_thread(_drop_sub, sub["endpoint"])
        else:
            result["failed"] += 1
    return result


def _touch_sub(endpoint: str) -> None:
    with db.get_conn() as conn:
        conn.execute("UPDATE push_subscriptions SET last_ok_at = ? WHERE endpoint = ?", (db.now_iso(), endpoint))


def _drop_sub(endpoint: str) -> None:
    with db.get_conn() as conn:
        conn.execute("DELETE FROM push_subscriptions WHERE endpoint = ?", (endpoint,))


async def flush_push() -> int:
    """Deliver stored alerts that have not been pushed yet (skipped during quiet hours)."""
    st = await asyncio.to_thread(db.get_all_settings)
    now_local = datetime.now(timezone.utc).astimezone(user_tz(st))
    with db.get_conn() as conn:
        pending = [dict(r) for r in conn.execute(
            "SELECT * FROM notifications WHERE pushed = 0 ORDER BY created_at LIMIT 20").fetchall()]
    if not pending:
        return 0
    has_subs = bool(await asyncio.to_thread(subscriptions))
    quiet = in_quiet_hours(st, now_local)
    sent = 0
    for n in pending:
        if has_subs and not quiet:
            await push_to_all({"id": n["id"], "title": n["title"], "body": n["body"], "url": "/" + (n["link"] or ""),
                               "tag": n["kind"], "level": n["level"]})
            sent += 1
        with db.get_conn() as conn:
            conn.execute("UPDATE notifications SET pushed = 1 WHERE id = ?", (n["id"],))
    return sent


async def run_scheduler() -> None:
    """Background loop started with the server."""
    log.info("Notification scheduler started")
    while True:
        try:
            await asyncio.to_thread(check_due)
            await asyncio.to_thread(check_tokens)
            await flush_push()
        except asyncio.CancelledError:
            raise
        except Exception:
            log.exception("Notification scheduler step failed")
        await asyncio.sleep(SCHEDULER_SECONDS)


# ── "Needs attention" summary shown when the app is opened ────────────────

ATTENTION_CATEGORIES = ("task", "deadline", "reminder")  # things you finish, not meetings that simply passed
ATTENTION_LIMIT = 8


def build_attention(now_utc: datetime | None = None) -> dict:
    """What is unfinished right now, for the pop-up shown when the app opens.

    Works from the data alone (no scheduler needed), so it is correct even if the server was asleep:
    overdue tasks/deadlines/reminders, items still ahead today, unread alerts, memory suggestions to review.
    """
    st = db.get_all_settings()
    now = (now_utc or datetime.now(timezone.utc)).astimezone(user_tz(st))
    today = now.date().isoformat()
    tomorrow = (now.date() + timedelta(days=1)).isoformat()
    now_s = now.strftime("%Y-%m-%dT%H:%M")
    marks = ",".join("?" * len(ATTENTION_CATEGORIES))
    with db.get_conn() as conn:
        candidates = [dict(r) for r in conn.execute(
            f"SELECT id, title, start, all_day, category, location FROM events "
            f"WHERE done = 0 AND category IN ({marks}) AND start < ? ORDER BY start LIMIT 500",
            (*ATTENTION_CATEGORIES, tomorrow)).fetchall()]
        todays = [dict(r) for r in conn.execute(
            "SELECT id, title, start, all_day, category, location FROM events WHERE done = 0 AND start >= ? AND start < ? ORDER BY start",
            (today, tomorrow)).fetchall()]
        unread = conn.execute("SELECT COUNT(*) FROM notifications WHERE read_at IS NULL").fetchone()[0]
        pending = conn.execute("SELECT COUNT(*) FROM memories WHERE status = 'pending'").fetchone()[0]

    def is_past(ev: dict) -> bool:
        # all-day items are late only after their day has ended; timed items once their start time has passed
        return ev["start"][:10] < today if "T" not in ev["start"] else ev["start"] < now_s

    overdue = [e for e in candidates if is_past(e)]                      # oldest first: waiting the longest
    ahead = [e for e in todays if not is_past(e)]                       # still to come today
    ahead.sort(key=lambda e: ("T" in e["start"], e["start"]))           # all-day first, then by time
    return {
        "overdue": overdue[:ATTENTION_LIMIT], "overdue_total": len(overdue),
        "today": ahead[:ATTENTION_LIMIT], "today_total": len(ahead),
        "unread": unread, "pending_memories": pending,
        "total": len(overdue) + len(ahead) + unread + pending,
        "generated_at": now.isoformat(), "enabled": st.get("open_summary", "true") != "false",
    }


# ── Routes ────────────────────────────────────────────────────────────────

@router.get("/api/attention")
def attention():
    return build_attention()



@router.get("/api/notifications")
def list_notifications(limit: int = 40, unread_only: bool = False):
    limit = max(1, min(100, limit))
    with db.get_conn() as conn:
        where = "WHERE read_at IS NULL" if unread_only else ""
        items = [dict(r) for r in conn.execute(
            f"SELECT id, kind, title, body, level, link, created_at, read_at FROM notifications {where} "
            "ORDER BY created_at DESC LIMIT ?", (limit,)).fetchall()]
        unread = conn.execute("SELECT COUNT(*) FROM notifications WHERE read_at IS NULL").fetchone()[0]
    return {"items": items, "unread": unread}


@router.post("/api/notifications/read")
def mark_read(body: Any = Depends(json_body)):
    body = body_dict(body)
    now = db.now_iso()
    with db.get_conn() as conn:
        if body.get("all"):
            conn.execute("UPDATE notifications SET read_at = ? WHERE read_at IS NULL", (now,))
        else:
            ids = [str(i) for i in (body.get("ids") or [])][:100]
            for nid in ids:
                conn.execute("UPDATE notifications SET read_at = ? WHERE id = ? AND read_at IS NULL", (now, nid))
        unread = conn.execute("SELECT COUNT(*) FROM notifications WHERE read_at IS NULL").fetchone()[0]
    return {"ok": True, "unread": unread}


@router.delete("/api/notifications")
def clear_notifications():
    with db.get_conn() as conn:
        conn.execute("DELETE FROM notifications")
    return {"ok": True}


@router.get("/api/push/config")
def push_config():
    return {"public_key": public_key(), "devices": len(subscriptions()), "subject": vapid_subject()}


@router.post("/api/push/subscribe")
def push_subscribe(body: Any = Depends(json_body)):
    body = body_dict(body)
    sub = body.get("subscription") or {}
    keys = sub.get("keys") or {}
    endpoint, p256dh, authk = str(sub.get("endpoint", "")), str(keys.get("p256dh", "")), str(keys.get("auth", ""))
    if not endpoint.startswith("https://") or not p256dh or not authk:
        raise HTTPException(status_code=400, detail="That is not a valid push subscription.")
    with db.get_conn() as conn:
        conn.execute(
            "INSERT INTO push_subscriptions (endpoint, p256dh, auth, user_agent, created_at) VALUES (?, ?, ?, ?, ?) "
            "ON CONFLICT(endpoint) DO UPDATE SET p256dh = excluded.p256dh, auth = excluded.auth, user_agent = excluded.user_agent",
            (endpoint, p256dh, authk, str(body.get("user_agent", ""))[:200], db.now_iso()),
        )
    return {"ok": True, "devices": len(subscriptions())}


@router.post("/api/push/unsubscribe")
def push_unsubscribe(body: Any = Depends(json_body)):
    _drop_sub(str(body_dict(body).get("endpoint", "")))
    return {"ok": True, "devices": len(subscriptions())}


@router.post("/api/notifications/test")
async def send_test():
    """Create a test alert and push it right away, so the user can confirm a device works."""
    n = await asyncio.to_thread(
        emit, "system", "Test notification", "If you can read this, notifications work on this device.", "#settings", "success", None
    )
    result = await push_to_all({"id": n["id"], "title": n["title"], "body": n["body"], "url": "/#settings", "tag": "system", "level": "success"}) if n else {}
    if n:
        with db.get_conn() as conn:
            conn.execute("UPDATE notifications SET pushed = 1 WHERE id = ?", (n["id"],))
    return {"ok": True, "push": result, "devices": len(await asyncio.to_thread(subscriptions))}

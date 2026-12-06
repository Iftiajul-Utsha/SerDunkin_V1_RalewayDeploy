"""Task routing, load spreading and token budgets.

Every kind of work DUNK does (chat, plans, reports, summaries, deep research
steps...) is a *task*. Each task has a needed tier (fast / balanced / strong) and a
setting `task_<id>`:

  "auto"     pick the best-suited model among those in rotation, preferring the one
             used least recently so no single model or provider carries everything,
             and fall back to the next suitable model if one is unavailable
  "default"  follow the default chat model setting
  <model id> always use that model (never silently switches)

Token use is estimated (about 3.6 characters per token), stored per day, per model
and per task, and checked against an optional daily budget.
"""

from __future__ import annotations

import re
import threading
import time
from datetime import datetime, timezone
from typing import Any

import db
import keypool

# id: (label, description, tier, default max output tokens, optional)
TASKS: dict[str, tuple[str, str, str, int, bool]] = {
    "chat": ("Everyday chat", "Quick replies in the home card", "fast", 1200, False),
    "research_chat": ("Research chat", "Questions asked in Research mode", "balanced", 1500, False),
    "plan": ("Plan and calendar", "Turns requests into calendar changes (needs reliable JSON)", "fast", 700, False),
    "note": ("Brain dump notes", "Titles, tags and tidy bullet points", "fast", 400, False),
    "research_query": ("Search phrases", "Turns a question into database keywords", "fast", 48, False),
    "research_report": ("Research reports", "Long, careful write-ups with citations", "strong", 1400, False),
    "deep_plan": ("Deep research: plan", "Splits a question into sub-questions", "balanced", 500, False),
    "deep_summarize": ("Deep research: read papers", "Summarises abstracts, one sub-question at a time", "fast", 400, False),
    "deep_synthesize": ("Deep research: cross-check", "Compares findings and writes the final report", "strong", 2400, False),
    "summary": ("Conversation summaries", "Keeps long chats short (optional background job)", "fast", 400, True),
    "extract": ("Memory suggestions", "Spots facts worth remembering (optional background job)", "fast", 300, True),
    "session_memory": ("Session memory files", "Key points of a conversation", "balanced", 900, False),
    "profile": ("Profile summary", "The 'About you' paragraph", "balanced", 400, False),
    "digest": ("Digests", "Daily and weekly activity summaries", "balanced", 900, False),
}

# complete_once(kind=...) -> task. Kinds not listed (e.g. "health") are not routed or counted.
KIND_TO_TASK = {k: k for k in TASKS}

MODE_TASK = {"chat": "chat", "research": "research_chat", "plan": "plan", "dump": "note"}

CHARS_PER_TOKEN = 3.6
LOAD_WINDOW = 600  # seconds of recent use that count as "load"

_LOCK = threading.Lock()
_LOAD: dict[str, list[float]] = {}
_LAST: dict[str, str] = {}


# ── Model profiles (heuristics from the model id) ─────────────────────────

def profile(model_id: str) -> dict[str, Any]:
    """speed 1..3 (3 = fastest), strength 1..3 (3 = strongest), vision-focused flag."""
    mid = model_id.lower()
    sizes = [float(x) for x in re.findall(r"(\d+(?:\.\d+)?)b", mid)]
    size = max(sizes) if sizes else 0.0
    vision = bool(re.search(r"(^|[-_/:])vl($|[-_/:])", mid)) or "vision" in mid
    if size >= 200:
        strength = 3
    elif size >= 25 or mid.startswith("gemini") or "custom:" in mid and size == 0:
        strength = 2
    else:
        strength = 2 if size == 0 else 1
    if "lightning" in mid or "nano" in mid or "flash" in mid or "mini" in mid or "haiku" in mid:
        speed = 3
    elif size >= 200 or "super" in mid or vision or "hydrogen" in mid:
        speed = 1
    else:
        speed = 2
    return {"speed": speed, "strength": strength, "vision": vision, "size_b": size}


def _score(tier: str, p: dict) -> float:
    base = {"fast": p["speed"] * 3 + p["strength"],
            "balanced": p["strength"] * 2 + p["speed"] * 2,
            "strong": p["strength"] * 4 + p["speed"]}[tier]
    return base - (2 if p["vision"] else 0)


# ── Load tracking ─────────────────────────────────────────────────────────

def note_use(model_id: str, task: str | None = None) -> None:
    now = time.time()
    with _LOCK:
        lst = [t for t in _LOAD.get(model_id, []) if now - t < LOAD_WINDOW]
        lst.append(now)
        _LOAD[model_id] = lst
        if task:
            _LAST[task] = model_id


def load(model_id: str) -> int:
    now = time.time()
    with _LOCK:
        return len([t for t in _LOAD.get(model_id, []) if now - t < LOAD_WINDOW])


def last_model(task: str) -> str | None:
    return _LAST.get(task)


# ── Candidate selection ───────────────────────────────────────────────────

def _excluded(settings: dict[str, str]) -> set[str]:
    return {m for m in (settings.get("excluded_models", "") or "").split(",") if m}


def usable_models(settings: dict[str, str] | None = None, include_excluded: bool = False) -> list[dict]:
    """Models whose provider currently has a key that can be tried."""
    import providers

    settings = settings or db.get_all_settings()
    skip = set() if include_excluded else _excluded(settings)
    out = []
    for m in providers.list_models():
        if m["id"] in skip:
            continue
        try:
            info = providers.get_chat_model(m["id"])
        except ValueError:
            continue
        if providers.is_mock() or keypool.candidates(info["pool"]):
            out.append({**m, **info})
    return out


def auto_candidates(task: str, settings: dict[str, str] | None = None) -> list[dict]:
    tier = TASKS[task][2]
    models = usable_models(settings)
    if not models:
        return []
    for m in models:
        m["_p"] = profile(m["id"])
        m["_s"] = _score(tier, m["_p"])
    # Vision-focused models are slow for text, so they are only a last-resort fallback
    text_models = [m for m in models if not m["_p"]["vision"]]
    vision_models = [m for m in models if m["_p"]["vision"]]
    pool = text_models or models
    pool.sort(key=lambda m: -m["_s"])
    best = pool[0]["_s"]
    group = [m for m in pool if m["_s"] >= best - 2]
    chosen = min(group, key=lambda m: (load(m["id"]), -m["_s"]))
    rest = [m for m in pool if m is not chosen]
    return [chosen] + rest + (sorted(vision_models, key=lambda m: -m["_s"]) if text_models else [])


def resolve(task: str) -> tuple[list[dict], bool]:
    """Ordered models to try for a task, and whether the user chose one explicitly."""
    import providers

    settings = db.get_all_settings()
    value = settings.get(f"task_{task}", "auto") or "auto"
    if value == "default":
        value = settings.get("chat_model", "auto") or "auto"
    if value.startswith("prefer:"):
        # Preferred model first, then the normal Auto order as a backup (the stream says when it switches).
        try:
            info = providers.get_chat_model(value[7:])
        except ValueError:
            return auto_candidates(task, settings), False
        rest = [m for m in auto_candidates(task, settings) if m["id"] != info["id"]]
        return [{**info}] + rest, False
    if value != "auto":
        try:
            info = providers.get_chat_model(value)
            return [{**info}], True
        except ValueError:
            pass
    return auto_candidates(task, settings), False


# ── Valid settings values ─────────────────────────────────────────────────

def valid_task_value(value: str) -> bool:
    import providers

    if value in ("auto", "default"):
        return True
    if value.startswith("prefer:"):
        value = value[7:]
    try:
        providers.get_chat_model(value)
        return True
    except ValueError:
        return False


# ── Token accounting and budget ───────────────────────────────────────────

def estimate(chars: int) -> int:
    return int(chars / CHARS_PER_TOKEN) + 1


def msg_chars(messages: list[dict[str, str]]) -> int:
    return sum(len(m.get("content", "")) for m in messages)


def _today() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%d")


def record(model_id: str, task: str, prompt_chars: int, completion_chars: int) -> None:
    pt, ct = estimate(prompt_chars), estimate(completion_chars)
    with db.get_conn() as conn:
        conn.execute(
            """
            INSERT INTO token_usage (day, model, task, prompt_tokens, completion_tokens, calls)
            VALUES (?, ?, ?, ?, ?, 1)
            ON CONFLICT(day, model, task) DO UPDATE SET
                prompt_tokens = prompt_tokens + excluded.prompt_tokens,
                completion_tokens = completion_tokens + excluded.completion_tokens,
                calls = calls + 1
            """,
            (_today(), model_id, task, pt, ct),
        )


def used_today() -> int:
    with db.get_conn() as conn:
        row = conn.execute(
            "SELECT COALESCE(SUM(prompt_tokens + completion_tokens), 0) FROM token_usage WHERE day = ?", (_today(),)
        ).fetchone()
    return int(row[0])


def budget() -> int:
    try:
        return max(0, int(db.get_setting("daily_token_budget", "0") or 0))
    except ValueError:
        return 0


def check_budget(task: str) -> None:
    """Raise RuntimeError if the daily token limit blocks this task."""
    label, _, _, _, optional = TASKS[task]
    settings = db.get_all_settings()
    saver = settings.get("token_saver") == "true"
    if optional and saver:
        raise RuntimeError(f"Token saver is on, so the optional task “{label}” is skipped.")
    limit = budget()
    if not limit:
        return
    used = used_today()
    if used < limit:
        return
    if optional or settings.get("budget_action", "background") == "all":
        raise RuntimeError(
            f"Daily token limit reached (about {used:,} of {limit:,} estimated tokens). "
            "Raise it in Settings → Task models & tokens, or wait until tomorrow."
        )


LONG_TASKS = ("research_report", "deep_synthesize")


def limit_for(task: str, requested: int) -> int:
    """Cap on output tokens: the user's maximum (not for long reports) and the token saver."""
    settings = db.get_all_settings()
    try:
        cap = int(settings.get("max_reply_tokens", "1200") or 1200)
    except ValueError:
        cap = 1200
    n = requested if task in LONG_TASKS else min(requested, cap)
    if settings.get("token_saver") == "true":
        n = int(n * 0.6)
    return max(32, n)


def usage_report() -> dict[str, Any]:
    with db.get_conn() as conn:
        by_model = [dict(r) for r in conn.execute(
            "SELECT model, SUM(prompt_tokens) AS prompt, SUM(completion_tokens) AS completion, SUM(calls) AS calls "
            "FROM token_usage WHERE day = ? GROUP BY model ORDER BY SUM(prompt_tokens + completion_tokens) DESC", (_today(),))]
        by_task = [dict(r) for r in conn.execute(
            "SELECT task, SUM(prompt_tokens + completion_tokens) AS tokens, SUM(calls) AS calls "
            "FROM token_usage WHERE day = ? GROUP BY task ORDER BY SUM(prompt_tokens + completion_tokens) DESC", (_today(),))]
        week = conn.execute(
            "SELECT COALESCE(SUM(prompt_tokens + completion_tokens), 0) FROM token_usage WHERE day >= date('now', '-6 day')"
        ).fetchone()[0]
    used, limit = used_today(), budget()
    return {"used": used, "budget": limit, "pct": round(used / limit * 100) if limit else None,
            "week": int(week), "by_model": by_model, "by_task": by_task}

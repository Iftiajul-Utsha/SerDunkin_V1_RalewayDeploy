"""API key pools per provider, with automatic failover.

Every provider (Gemini, NVIDIA, or a custom OpenAI-compatible service) can hold
several keys. Calls try them in order: the `.env` key first, then saved keys.
A key that is rate-limited, out of quota or rejected is put on a cooldown and
the next key is used. Secrets never leave this module except to make the call;
the API only ever sees masked hints.

Saved keys live in the local SQLite database (the same machine as `.env`).
They are excluded from data exports.
"""

from __future__ import annotations

import json
import os
import threading
import time
import uuid
from dataclasses import dataclass
from datetime import datetime, timezone

import db

BUILTIN: dict[str, dict[str, str]] = {
    "gemini": {"name": "Google Gemini", "env": "GOOGLE_API_KEY", "key_url": "https://aistudio.google.com/apikey"},
    "nvidia": {"name": "NVIDIA", "env": "NVIDIA_API_KEY", "key_url": "https://build.nvidia.com/"},
}

# OpenAI-compatible services with a free tier or local option. Models are loaded
# from each service's /models endpoint, so no model IDs are hard-coded here.
PRESETS: list[dict[str, str | bool]] = [
    {"id": "openrouter", "name": "OpenRouter", "base_url": "https://openrouter.ai/api/v1",
     "key_url": "https://openrouter.ai/keys", "needs_key": True,
     "hint": "Many models; IDs ending in :free cost nothing."},
    {"id": "groq", "name": "Groq", "base_url": "https://api.groq.com/openai/v1",
     "key_url": "https://console.groq.com/keys", "needs_key": True, "hint": "Very fast open models, free tier."},
    {"id": "cerebras", "name": "Cerebras", "base_url": "https://api.cerebras.ai/v1",
     "key_url": "https://cloud.cerebras.ai/", "needs_key": True, "hint": "Fast inference, free tier."},
    {"id": "mistral", "name": "Mistral", "base_url": "https://api.mistral.ai/v1",
     "key_url": "https://console.mistral.ai/api-keys", "needs_key": True, "hint": "Free experiment plan."},
    {"id": "together", "name": "Together AI", "base_url": "https://api.together.xyz/v1",
     "key_url": "https://api.together.ai/settings/api-keys", "needs_key": True, "hint": "Open models, some free."},
    {"id": "ollama", "name": "Ollama (this computer)", "base_url": "http://localhost:11434/v1",
     "key_url": "https://ollama.com/download", "needs_key": False, "hint": "Runs models locally, no key."},
]

COOLDOWN_RATE = 60  # seconds, short rate limit
COOLDOWN_QUOTA = 3600  # daily/plan quota used up
COOLDOWN_INVALID = 6 * 3600  # rejected key: retried after a while in case it was temporary


@dataclass(frozen=True)
class KeyRef:
    id: str
    provider: str
    label: str
    secret: str
    source: str  # 'env' | 'saved' | 'none'


# Status of `.env` keys is kept in memory (they are not rows in the database).
_ENV_STATE: dict[str, dict] = {}
_LOCK = threading.Lock()


def _now() -> float:
    return time.time()


def _iso(ts: float | None) -> str | None:
    return datetime.fromtimestamp(ts, timezone.utc).isoformat() if ts else None


def _ts(iso: str | None) -> float:
    if not iso:
        return 0.0
    try:
        return datetime.fromisoformat(iso).timestamp()
    except ValueError:
        return 0.0


def mask(secret: str) -> str:
    return f"••••{secret[-4:]}" if len(secret) >= 8 else "••••"


# ── Custom providers ──────────────────────────────────────────────────────

def list_custom() -> list[dict]:
    with db.get_conn() as conn:
        rows = [dict(r) for r in conn.execute("SELECT * FROM custom_providers ORDER BY created_at").fetchall()]
    for r in rows:
        try:
            r["models"] = [m for m in json.loads(r["models"] or "[]") if isinstance(m, str) and m.strip()]
        except json.JSONDecodeError:
            r["models"] = []
        r["needs_key"] = bool(r["needs_key"])
    return rows


def get_custom(pid: str) -> dict | None:
    return next((p for p in list_custom() if p["id"] == pid), None)


def save_custom(pid: str | None, name: str, base_url: str, models: list[str], needs_key: bool) -> dict:
    now = db.now_iso()
    clean_models = list(dict.fromkeys(m.strip() for m in models if m and m.strip()))[:200]
    with db.get_conn() as conn:
        if pid:
            conn.execute(
                "UPDATE custom_providers SET name = ?, base_url = ?, models = ?, needs_key = ?, updated_at = ? WHERE id = ?",
                (name, base_url, json.dumps(clean_models), int(needs_key), now, pid),
            )
        else:
            pid = uuid.uuid4().hex[:10]
            conn.execute(
                "INSERT INTO custom_providers (id, name, base_url, models, needs_key, created_at, updated_at) "
                "VALUES (?, ?, ?, ?, ?, ?, ?)",
                (pid, name, base_url, json.dumps(clean_models), int(needs_key), now, now),
            )
    return get_custom(pid)  # type: ignore[return-value]


def delete_custom(pid: str) -> bool:
    with db.get_conn() as conn:
        conn.execute("DELETE FROM provider_keys WHERE provider = ?", (pid,))
        return conn.execute("DELETE FROM custom_providers WHERE id = ?", (pid,)).rowcount > 0


def provider_name(pid: str) -> str:
    if pid in BUILTIN:
        return BUILTIN[pid]["name"]
    p = get_custom(pid)
    return p["name"] if p else pid


# ── Keys ──────────────────────────────────────────────────────────────────

def _saved_rows(provider: str | None = None) -> list[dict]:
    with db.get_conn() as conn:
        if provider:
            rows = conn.execute(
                "SELECT * FROM provider_keys WHERE provider = ? ORDER BY position, created_at", (provider,)
            ).fetchall()
        else:
            rows = conn.execute("SELECT * FROM provider_keys ORDER BY position, created_at").fetchall()
    return [dict(r) for r in rows]


def _env_secret(provider: str) -> str:
    meta = BUILTIN.get(provider)
    return os.getenv(meta["env"], "").strip() if meta else ""


def all_refs(provider: str) -> list[KeyRef]:
    """Every key for a provider in failover order, ignoring cooldowns."""
    refs: list[KeyRef] = []
    env = _env_secret(provider)
    if env:
        refs.append(KeyRef(f"env:{provider}", provider, "Key from .env", env, "env"))
    for r in _saved_rows(provider):
        refs.append(KeyRef(r["id"], provider, r["label"] or mask(r["secret"]), r["secret"], "saved"))
    if not refs and provider not in BUILTIN:
        p = get_custom(provider)
        if p and not p["needs_key"]:
            refs.append(KeyRef(f"none:{provider}", provider, "No key needed", "", "none"))
    return refs


def _cooldown_until(ref: KeyRef) -> float:
    if ref.source == "env":
        return _ENV_STATE.get(ref.provider, {}).get("cooldown_until", 0.0)
    if ref.source == "none":
        return 0.0
    with db.get_conn() as conn:
        row = conn.execute("SELECT cooldown_until FROM provider_keys WHERE id = ?", (ref.id,)).fetchone()
    return _ts(row["cooldown_until"]) if row else 0.0


def candidates(provider: str) -> list[KeyRef]:
    """Keys that may be tried now, in order."""
    now = _now()
    return [r for r in all_refs(provider) if _cooldown_until(r) <= now]


def unavailable_message(provider: str) -> str:
    name = provider_name(provider)
    refs = all_refs(provider)
    if not refs:
        return f"No {name} API key is set. Add one in Settings → AI providers."
    soonest = min(_cooldown_until(r) for r in refs)
    mins = max(1, round((soonest - _now()) / 60))
    return (
        f"All {len(refs)} {name} key{'s are' if len(refs) > 1 else ' is'} paused after rate limits or errors. "
        f"The next one is retried in about {mins} min, or add another key in Settings → AI providers."
    )


def is_rotatable(status: int | None, raw: str) -> bool:
    """Errors that another key could fix: auth, credits, rate limits, quota."""
    if status in (401, 402, 403, 429):
        return True
    text = (raw or "").lower()
    return status == 400 and ("api_key_invalid" in text or "api key not valid" in text)


def _classify(status: int | None, raw: str) -> tuple[str, int]:
    text = (raw or "").lower()
    if status == 429:
        # Providers say "quota" even for per-minute limits, so only treat clearly daily or
        # billing limits as long pauses. Everything else is retried after a minute.
        daily = any(w in text for w in ("perday", "per day", "per_day", "daily", "billing", "credits", "insufficient"))
        return ("limited", COOLDOWN_QUOTA if daily else COOLDOWN_RATE)
    if status == 402:
        return ("limited", COOLDOWN_QUOTA)
    return ("invalid", COOLDOWN_INVALID)


def reason_text(status: int | None, raw: str = "") -> str:
    state, secs = _classify(status, raw)
    if state == "invalid":
        return "rejected"
    return "out of quota" if secs >= COOLDOWN_QUOTA else "rate-limited"


def mark_failure(ref: KeyRef, status: int | None, error: str) -> None:
    state, secs = _classify(status, error)
    until = _now() + secs
    err = (error or "")[:240]
    if ref.source == "env":
        with _LOCK:
            _ENV_STATE[ref.provider] = {"status": state, "cooldown_until": until, "last_error": err}
    elif ref.source == "saved":
        with db.get_conn() as conn:
            conn.execute(
                "UPDATE provider_keys SET status = ?, cooldown_until = ?, last_error = ? WHERE id = ?",
                (state, _iso(until), err, ref.id),
            )
    _alert_key_problem(ref, state, int(until))


def _alert_key_problem(ref: KeyRef, state: str, until: int) -> None:
    """Tell the user a key hit its limit (or all keys of a provider are paused). Never raises."""
    try:
        import notify

        label, window = provider_name(ref.provider), until // 300
        if not candidates(ref.provider):
            notify.emit("keys", f"All {label} keys are paused",
                        "Add another key or wait a few minutes. See Settings, AI providers.", "#settings", "error",
                        f"allpaused:{ref.provider}:{window}")
        else:
            why = "was rejected" if state == "invalid" else "hit its limit"
            notify.emit("keys", f"{label} key “{ref.label}” {why}", "DUNK switched to the next key.",
                        "#settings", "warn", f"key:{ref.id}:{window}")
    except Exception:  # alerts must never break a model call
        pass


def mark_success(ref: KeyRef) -> None:
    if ref.source == "env":
        with _LOCK:
            _ENV_STATE[ref.provider] = {"status": "ok", "cooldown_until": 0.0, "last_error": "", "last_used": _now()}
    elif ref.source == "saved":
        with db.get_conn() as conn:
            conn.execute(
                "UPDATE provider_keys SET status = 'ok', cooldown_until = NULL, last_error = '', last_used_at = ? "
                "WHERE id = ?",
                (db.now_iso(), ref.id),
            )


def find_ref(key_id: str) -> KeyRef | None:
    if key_id.startswith("env:"):
        return next((r for r in all_refs(key_id[4:]) if r.id == key_id), None)
    with db.get_conn() as conn:
        row = conn.execute("SELECT * FROM provider_keys WHERE id = ?", (key_id,)).fetchone()
    if not row:
        return None
    return KeyRef(row["id"], row["provider"], row["label"] or mask(row["secret"]), row["secret"], "saved")


def add_key(provider: str, secret: str, label: str = "") -> dict:
    kid, now = uuid.uuid4().hex, db.now_iso()
    with db.get_conn() as conn:
        pos = conn.execute(
            "SELECT COALESCE(MAX(position), 0) + 1 FROM provider_keys WHERE provider = ?", (provider,)
        ).fetchone()[0]
        conn.execute(
            "INSERT INTO provider_keys (id, provider, label, secret, status, position, created_at) "
            "VALUES (?, ?, ?, ?, 'untested', ?, ?)",
            (kid, provider, label.strip()[:60], secret.strip(), pos, now),
        )
    return public_key(find_ref(kid))  # type: ignore[arg-type]


def update_key(key_id: str, label: str | None = None, reset: bool = False, move: int = 0) -> bool:
    with db.get_conn() as conn:
        row = conn.execute("SELECT * FROM provider_keys WHERE id = ?", (key_id,)).fetchone()
        if not row:
            return False
        if label is not None:
            conn.execute("UPDATE provider_keys SET label = ? WHERE id = ?", (label.strip()[:60], key_id))
        if reset:
            conn.execute(
                "UPDATE provider_keys SET status = 'untested', cooldown_until = NULL, last_error = '' WHERE id = ?",
                (key_id,),
            )
        if move:
            ids = [r["id"] for r in conn.execute(
                "SELECT id FROM provider_keys WHERE provider = ? ORDER BY position, created_at", (row["provider"],)
            ).fetchall()]
            i = ids.index(key_id)
            j = max(0, min(len(ids) - 1, i + move))
            ids.insert(j, ids.pop(i))
            for pos, kid in enumerate(ids):
                conn.execute("UPDATE provider_keys SET position = ? WHERE id = ?", (pos, kid))
    return True


def remove_env_key(provider: str, env_path: "Path | None" = None) -> bool:
    """Remove a built-in provider's key from the running app and from the .env file.

    Only that one variable's line is dropped; every other line is kept untouched.
    Returns False if there was nothing to remove.
    """
    from pathlib import Path

    meta = BUILTIN.get(provider)
    if not meta:
        return False
    var = meta["env"]
    had = bool(os.environ.pop(var, ""))
    path = Path(env_path) if env_path else Path(__file__).parent / ".env"
    if path.is_file():
        lines = path.read_text(encoding="utf-8").splitlines()
        kept = [ln for ln in lines if ln.split("=", 1)[0].strip() != var]
        if len(kept) != len(lines):
            had = True
            path.write_text("\n".join(kept) + ("\n" if kept else ""), encoding="utf-8")
    reset_env(provider)
    return had


def reset_env(provider: str) -> None:
    with _LOCK:
        _ENV_STATE.pop(provider, None)


def delete_key(key_id: str) -> bool:
    with db.get_conn() as conn:
        return conn.execute("DELETE FROM provider_keys WHERE id = ?", (key_id,)).rowcount > 0


def public_key(ref: KeyRef) -> dict:
    """What the browser may see about a key: never the secret."""
    if ref.source == "env":
        st = _ENV_STATE.get(ref.provider, {})
        status, until, err, used = st.get("status", "untested"), st.get("cooldown_until", 0.0), st.get("last_error", ""), _iso(st.get("last_used"))
    else:
        with db.get_conn() as conn:
            row = conn.execute("SELECT * FROM provider_keys WHERE id = ?", (ref.id,)).fetchone()
        status, until, err, used = row["status"], _ts(row["cooldown_until"]), row["last_error"], row["last_used_at"]
    paused = until > _now()
    return {
        "id": ref.id,
        "label": ref.label,
        "masked": mask(ref.secret),
        "source": ref.source,
        "status": status if (paused or status != "limited") else "ok",
        "paused_until": _iso(until) if paused else None,
        "last_error": err if paused or status == "invalid" else "",
        "last_used_at": used,
    }


def all_secrets() -> list[str]:
    secrets = [_env_secret(p) for p in BUILTIN]
    secrets += [r["secret"] for r in _saved_rows()]
    return [s for s in secrets if s and len(s) >= 6]


def overview() -> dict:
    builtin = [
        {
            "id": pid,
            "name": meta["name"],
            "key_url": meta["key_url"],
            "env_var": meta["env"],
            "keys": [public_key(r) for r in all_refs(pid) if r.source != "none"],
        }
        for pid, meta in BUILTIN.items()
    ]
    custom = [
        {
            **{k: p[k] for k in ("id", "name", "base_url", "models", "needs_key")},
            "keys": [public_key(r) for r in all_refs(p["id"]) if r.source != "none"],
        }
        for p in list_custom()
    ]
    return {"builtin": builtin, "custom": custom, "presets": PRESETS}

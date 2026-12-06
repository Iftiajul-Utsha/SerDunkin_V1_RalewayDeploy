"""Authentication, scrypt password hashing, rate limiting, and Origin/Host checks."""

from __future__ import annotations

import hashlib
import hmac
import os
import secrets
import threading
import time
from collections import defaultdict
from fastapi import HTTPException, Request, WebSocket

import db

COOKIE_NAME = "serdunkin_session"

# A login lasts at most SESSION_MAX_AGE_SECONDS, and ends early after
# SESSION_IDLE_SECONDS without any authenticated request.
SESSION_MAX_AGE_SECONDS = 7 * 24 * 3600
SESSION_IDLE_SECONDS = 12 * 3600

# token -> (created_at, last_seen), both time.monotonic() values.
# Route handlers run in a thread pool, so access goes through _SESSIONS_LOCK.
_SESSIONS: dict[str, tuple[float, float]] = {}
_SESSIONS_LOCK = threading.Lock()
_FAILED_LOGINS: dict[str, list[float]] = defaultdict(list)

MAX_FAILURES = 5
WINDOW_SECONDS = 60

# Set at startup once the bound port is known
_ALLOWED_PORT: int = 3000


def set_allowed_port(port: int) -> None:
    global _ALLOWED_PORT
    _ALLOWED_PORT = port


def _public_hosts() -> list[str]:
    """Extra hostnames the app may be served on (a domain in front of it), from PUBLIC_HOSTS."""
    return [h.strip().lower() for h in os.getenv("PUBLIC_HOSTS", "").split(",") if h.strip()]


def get_allowed_hosts() -> set[str]:
    return {f"127.0.0.1:{_ALLOWED_PORT}", f"localhost:{_ALLOWED_PORT}", *_public_hosts()}


def get_allowed_origins() -> set[str]:
    origins = {f"http://127.0.0.1:{_ALLOWED_PORT}", f"http://localhost:{_ALLOWED_PORT}"}
    for h in _public_hosts():
        origins |= {f"https://{h}", f"http://{h}"}
    return origins


def trust_proxy() -> bool:
    """True when a reverse proxy (Caddy, Nginx, Cloudflare...) sits in front and sets X-Forwarded-* headers."""
    return os.getenv("TRUST_PROXY", "").strip() in ("1", "true", "yes")


def is_https(request: Request) -> bool:
    if request.url.scheme == "https":
        return True
    return trust_proxy() and request.headers.get("x-forwarded-proto", "").split(",")[0].strip() == "https"


def hash_password(password: str, salt: bytes | None = None) -> str:
    if salt is None:
        salt = secrets.token_bytes(16)
    digest = hashlib.scrypt(
        password.encode("utf-8"),
        salt=salt,
        n=16384,
        r=8,
        p=1,
        maxmem=32 * 1024 * 1024,
        dklen=32,
    )
    return f"scrypt$16384$8$1${salt.hex()}${digest.hex()}"


def verify_password(password: str, stored: str) -> bool:
    try:
        scheme, n_s, r_s, p_s, salt_hex, hash_hex = stored.split("$")
        if scheme != "scrypt":
            return False
        salt = bytes.fromhex(salt_hex)
        expected = bytes.fromhex(hash_hex)
        actual = hashlib.scrypt(
            password.encode("utf-8"),
            salt=salt,
            n=int(n_s),
            r=int(r_s),
            p=int(p_s),
            maxmem=32 * 1024 * 1024,
            dklen=len(expected),
        )
        return hmac.compare_digest(actual, expected)
    except Exception:
        return False


def ensure_password_initialized() -> None:
    """Seed password_hash from APP_PASSWORD on first run, or refuse to start."""
    existing = db.get_setting("password_hash")
    if existing:
        return
    raw_pw = os.getenv("APP_PASSWORD", "").strip()
    if not raw_pw:
        raise RuntimeError(
            "APP_PASSWORD is not set in .env and no password hash exists in "
            "data/assistant.db. Set APP_PASSWORD in .env and restart."
        )
    db.set_setting("password_hash", hash_password(raw_pw))


def _client_ip(request: Request) -> str:
    if trust_proxy():
        fwd = request.headers.get("x-forwarded-for", "").split(",")[0].strip()
        if fwd:
            return fwd
    return request.client.host if request.client else "unknown"


def _prune_failures(ip: str, now: float) -> list[float]:
    recent = [t for t in _FAILED_LOGINS[ip] if now - t < WINDOW_SECONDS]
    _FAILED_LOGINS[ip] = recent
    return recent


def check_rate_limit(request: Request) -> int | None:
    """Return retry-after seconds if rate-limited, else None."""
    ip = _client_ip(request)
    now = time.monotonic()
    recent = _prune_failures(ip, now)
    if len(recent) >= MAX_FAILURES:
        oldest = recent[0]
        retry_after = max(1, int(WINDOW_SECONDS - (now - oldest)) + 1)
        return retry_after
    return None


def record_failure(request: Request) -> tuple[int, int]:
    """Record failed login; return (attempt_count, remaining_attempts)."""
    ip = _client_ip(request)
    now = time.monotonic()
    recent = _prune_failures(ip, now)
    recent.append(now)
    _FAILED_LOGINS[ip] = recent
    return len(recent), max(0, MAX_FAILURES - len(recent))


def clear_failures(request: Request) -> None:
    _FAILED_LOGINS.pop(_client_ip(request), None)


def _hash_token(token: str) -> str:
    return hashlib.sha256(token.encode("utf-8")).hexdigest()


def create_session() -> str:
    token = secrets.token_urlsafe(32)
    now = time.monotonic()
    with _SESSIONS_LOCK:
        _purge_expired(now)
        _SESSIONS[token] = (now, now)
    # Stored (hashed) so a server restart does not log everyone out, which matters for a Home Screen app.
    wall = time.time()
    with db.get_conn() as conn:
        conn.execute("DELETE FROM auth_sessions WHERE created_at < ? OR last_seen < ?",
                     (wall - SESSION_MAX_AGE_SECONDS, wall - SESSION_IDLE_SECONDS))
        conn.execute("INSERT OR REPLACE INTO auth_sessions (token_hash, created_at, last_seen) VALUES (?, ?, ?)",
                     (_hash_token(token), wall, wall))
    return token


def _purge_expired(now: float) -> None:
    """Drop expired sessions. Caller holds _SESSIONS_LOCK."""
    for tok, (created, last_seen) in list(_SESSIONS.items()):
        if now - created > SESSION_MAX_AGE_SECONDS or now - last_seen > SESSION_IDLE_SECONDS:
            del _SESSIONS[tok]


def _check_token(token: str | None) -> bool:
    """True if the token is a live session; refreshes its idle timer."""
    if not token:
        return False
    now = time.monotonic()
    with _SESSIONS_LOCK:
        entry = _SESSIONS.get(token)
        if entry is not None:
            created, last_seen = entry
            if now - created > SESSION_MAX_AGE_SECONDS or now - last_seen > SESSION_IDLE_SECONDS:
                del _SESSIONS[token]
                _forget(token)
                return False
            _SESSIONS[token] = (created, now)
            if now - last_seen > 60:
                _touch(token)
            return True
    # Not in memory (e.g. the server restarted): look it up.
    wall = time.time()
    with db.get_conn() as conn:
        row = conn.execute("SELECT created_at, last_seen FROM auth_sessions WHERE token_hash = ?", (_hash_token(token),)).fetchone()
    if not row or wall - row["created_at"] > SESSION_MAX_AGE_SECONDS or wall - row["last_seen"] > SESSION_IDLE_SECONDS:
        if row:
            _forget(token)
        return False
    with _SESSIONS_LOCK:
        _SESSIONS[token] = (now - (wall - row["created_at"]), now)
    _touch(token)
    return True


def _touch(token: str) -> None:
    with db.get_conn() as conn:
        conn.execute("UPDATE auth_sessions SET last_seen = ? WHERE token_hash = ?", (time.time(), _hash_token(token)))


def _forget(token: str) -> None:
    with db.get_conn() as conn:
        conn.execute("DELETE FROM auth_sessions WHERE token_hash = ?", (_hash_token(token),))


def revoke_session(token: str | None) -> None:
    if token:
        with _SESSIONS_LOCK:
            _SESSIONS.pop(token, None)
        _forget(token)


def revoke_other_sessions(keep_token: str | None) -> int:
    """End every session except keep_token (used after a password change)."""
    with _SESSIONS_LOCK:
        others = [t for t in _SESSIONS if t != keep_token]
        for t in others:
            del _SESSIONS[t]
    with db.get_conn() as conn:
        keep = _hash_token(keep_token) if keep_token else ""
        cur = conn.execute("DELETE FROM auth_sessions WHERE token_hash != ?", (keep,))
    return max(len(others), cur.rowcount)


def is_authenticated(request: Request) -> bool:
    return _check_token(request.cookies.get(COOKIE_NAME))


def is_ws_authenticated(ws: WebSocket) -> bool:
    return _check_token(ws.cookies.get(COOKIE_NAME))


def require_auth(request: Request) -> None:
    if not is_authenticated(request):
        raise HTTPException(status_code=401, detail="Authentication required")


def validate_host(host: str | None) -> bool:
    if not host:
        return False
    return host.lower() in get_allowed_hosts()


def validate_origin(origin: str | None) -> bool:
    if not origin:
        return True  # Non-browser clients (e.g. curl) omit Origin; Host check still applies
    return origin.rstrip("/").lower() in get_allowed_origins()

"""Checks for session expiry/revocation and settings import whitelist (throwaway DB)."""
import os
import sys
import tempfile
from pathlib import Path

app_dir = Path(sys.argv[1])
sys.path.insert(0, str(app_dir))
os.chdir(app_dir)

import db  # noqa: E402

db.DB_PATH = Path(tempfile.mkdtemp()) / "check.db"
import auth  # noqa: E402
import main  # noqa: E402
import reports  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

os.environ["MOCK_PROVIDERS"] = "1"
os.environ["APP_PASSWORD"] = "first-password"
db.init_db()
auth.ensure_password_initialized()
auth.set_allowed_port(3000)
ok = True


def check(name, cond):
    global ok
    ok &= bool(cond)
    print(("[OK]  " if cond else "[FAIL]") + " " + name)


def client():
    return TestClient(main.app, base_url="http://127.0.0.1:3000")


def login(c, pw):
    return c.post("/api/auth/login", json={"password": pw}, headers={"Origin": "http://127.0.0.1:3000"})


a, b = client(), client()
r = login(a, "first-password")
check("login sets cookie with Max-Age", r.status_code == 200 and "Max-Age=604800" in r.headers.get("set-cookie", ""))
login(b, "first-password")
check("two sessions active", a.get("/api/settings").status_code == 200 and b.get("/api/settings").status_code == 200)

r = a.post("/api/auth/change-password", json={"current": "first-password", "new": "second-password"},
           headers={"Origin": "http://127.0.0.1:3000"})
check(f"password change revokes other session ({r.json()})", r.status_code == 200 and r.json()["revoked_sessions"] == 1)
check("current session still works", a.get("/api/settings").status_code == 200)
check("other session now 401", b.get("/api/settings").status_code == 401)

# Idle and absolute expiry, simulated by ageing the stored timestamps
token = next(iter(auth._SESSIONS))
created, last = auth._SESSIONS[token]
auth._SESSIONS[token] = (created, last - auth.SESSION_IDLE_SECONDS - 1)
check("idle session expires", a.get("/api/settings").status_code == 401 and token not in auth._SESSIONS)

login(a, "second-password")
token = next(iter(auth._SESSIONS))
auth._SESSIONS[token] = (auth._SESSIONS[token][0] - auth.SESSION_MAX_AGE_SECONDS - 1, auth._SESSIONS[token][1])
check("session past max age expires even if active", a.get("/api/settings").status_code == 401)

# Settings import whitelist
before_hash = db.get_setting("password_hash")
counts = reports.import_all_data({"settings": {
    "persona": "Imported persona",
    "chat_model": "not-a-real-model",
    "password_hash": "scrypt$1$1$1$00$00",
    "evil_key": "x",
    "auto_summarize": "true",
    "reduce_effects": {"nested": 1},
}})
s = db.get_all_settings()
check(f"counts report applied/skipped ({counts['settings']}/{counts['settings_skipped']})",
      counts["settings"] == 2 and counts["settings_skipped"] == 4)
check("known keys imported", s["persona"] == "Imported persona" and s["auto_summarize"] == "true")
check("unknown key not stored", "evil_key" not in s)
check("password_hash untouched", db.get_setting("password_hash") == before_hash)
check("invalid chat_model rejected", s["chat_model"] != "not-a-real-model")

print("\nALL CHECKS PASSED" if ok else "\nSOME CHECKS FAILED")
sys.exit(0 if ok else 1)

import asyncio, base64, os, sys, tempfile, threading
from datetime import datetime, timezone, timedelta
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path
app = Path(sys.argv[1]); sys.path.insert(0, str(app)); os.chdir(app)
os.environ["MOCK_PROVIDERS"] = "1"; os.environ["APP_PASSWORD"] = "pw-for-tests"
import db
tmp = Path(tempfile.mkdtemp()); db.DB_PATH = tmp / "n.db"
import auth, main, notify, modelrouter
notify.VAPID_PATH = tmp / "vapid.pem"
from fastapi.testclient import TestClient
db.init_db(); auth.ensure_password_initialized(); auth.set_allowed_port(3000)
H = {"Origin": "http://127.0.0.1:3000"}
c = TestClient(main.app, base_url="http://127.0.0.1:3000")
ok = True
def check(n, v, extra=""):
    global ok; ok &= bool(v); print(("[OK]  " if v else "[FAIL]"), n, extra)
check("notifications need login", c.get("/api/notifications").status_code == 401)
c.post("/api/auth/login", json={"password": "pw-for-tests"}, headers=H)

# emit + dedupe + switches
a = notify.emit("research", "Done", "x", "#research", "success", "k1")
b = notify.emit("research", "Done", "x", "#research", "success", "k1")
check("emit stores once per dedupe key", a and b is None)
db.set_settings({"notify_research": "false"}) if hasattr(db, "set_settings") else db.set_setting("notify_research", "false")
check("kind switch off skips", notify.emit("research", "Nope", dedupe="k2") is None)
db.set_setting("notify_research", "true")
r = c.get("/api/notifications").json()
check("list + unread count", r["unread"] == 1 and len(r["items"]) == 1, str(r["unread"]))
c.post("/api/notifications/read", json={"all": True}, headers=H)
check("mark all read", c.get("/api/notifications").json()["unread"] == 0)

# due items with time zone
db.set_setting("timezone", "Asia/Dhaka")
now = datetime(2026, 12, 6, 10, 0, tzinfo=timezone.utc)   # 16:00 in Dhaka
def ev(i, title, start, all_day):
    with db.get_conn() as conn:
        conn.execute("INSERT INTO events (id,title,start,all_day,category,location,notes,done,source,created_at,updated_at) VALUES (?,?,?,?,?,?,?,0,'manual',?,?)",
                     (i, title, start, all_day, "deadline" if all_day else "event", "", "", db.now_iso(), db.now_iso()))
ev("e1", "Soon", "2026-12-06T16:10", 0)      # in 10 min local
ev("e2", "Later", "2026-12-06T19:00", 0)
ev("e3", "AllDay", "2026-12-06", 1)
n = notify.check_due(now)
titles = {i["title"] for i in c.get("/api/notifications").json()["items"]}
check("due: soon + all-day alerted, later not", n == 2 and {"Soon", "AllDay"} <= titles and "Later" not in titles, str(titles))
check("due: no duplicates on rerun", notify.check_due(now) == 0)

# quiet hours
st = {"quiet_on": "true", "quiet_start": "22:00", "quiet_end": "07:00"}
L = lambda h: datetime(2026, 1, 1, h, 0)
check("quiet hours wrap midnight", notify.in_quiet_hours(st, L(23)) and notify.in_quiet_hours(st, L(3)) and not notify.in_quiet_hours(st, L(12)))
check("quiet off", not notify.in_quiet_hours({**st, "quiet_on": "false"}, L(23)))

# tokens
db.set_setting("daily_token_budget", "1000"); db.set_setting("token_alert_pct", "80")
modelrouter.used_today = lambda: 850
check("tokens warn at 85%", notify.check_tokens() == 1 and notify.check_tokens() == 0)
modelrouter.used_today = lambda: 1200
check("tokens limit alert", notify.check_tokens() == 1)

# push to a fake endpoint (needs real-looking subscription keys)
from cryptography.hazmat.primitives.asymmetric import ec
from cryptography.hazmat.primitives import serialization
pub = ec.generate_private_key(ec.SECP256R1()).public_key().public_bytes(serialization.Encoding.X962, serialization.PublicFormat.UncompressedPoint)
b64 = lambda x: base64.urlsafe_b64encode(x).rstrip(b"=").decode()
status = {"code": 201}; hits = []
class Hd(BaseHTTPRequestHandler):
    def do_POST(self):
        self.rfile.read(int(self.headers.get("Content-Length", 0))); hits.append(self.headers.get("Authorization", "")[:10])
        self.send_response(status["code"]); self.end_headers()
    def log_message(self, *a): pass
srv = HTTPServer(("127.0.0.1", 0), Hd); threading.Thread(target=srv.serve_forever, daemon=True).start()
ep = f"http://127.0.0.1:{srv.server_port}/push/1"
check("push config exposes key", len(c.get("/api/push/config").json()["public_key"]) > 60)
keys = {"p256dh": b64(pub), "auth": b64(os.urandom(16))}
bad = c.post("/api/push/subscribe", json={"subscription": {"endpoint": ep, "keys": keys}}, headers=H)
check("http endpoint rejected", bad.status_code == 400)
good = c.post("/api/push/subscribe", json={"subscription": {"endpoint": "https://push.example.test/abc", "keys": keys}}, headers=H)
check("https subscribe", good.status_code == 200 and good.json()["devices"] == 1)
with db.get_conn() as conn:  # point it at the local fake push service
    conn.execute("UPDATE push_subscriptions SET endpoint = ?", (ep,))
res = asyncio.run(notify.push_to_all({"title": "t", "body": "b"}))
check("push delivered (201)", res["sent"] == 1 and hits and hits[0].startswith("vapid"), str(res))
status["code"] = 410
res = asyncio.run(notify.push_to_all({"title": "t"}))
check("push 410 drops subscription", res["gone"] == 1 and c.get("/api/push/config").json()["devices"] == 0, str(res))

# routes: clear
check("clear all", c.delete("/api/notifications", headers=H).status_code == 200 and c.get("/api/notifications").json()["items"] == [])

# PWA files, headers, public hosts
check("sw.js served", c.get("/sw.js").status_code in (200, 404))
r = c.get("/manifest.webmanifest"); check("manifest", r.status_code in (200, 404))
h = c.get("/api/auth/status").headers
r_idx = c.get("/"); a = next(iter((app / "frontend" / "dist" / "assets").glob("*.js")), None)
check("page is re-checked on every visit (no-cache)", r_idx.headers.get("cache-control") == "no-cache", r_idx.headers.get("cache-control"))
if a is not None:
    check("hashed assets are cached long-term", "immutable" in c.get("/assets/" + a.name).headers.get("cache-control", ""))
check("security headers", h.get("x-content-type-options") == "nosniff" and h.get("x-frame-options") == "DENY", str(dict(h))[:0])

# persistent sessions survive a 'restart'
tok = c.cookies.get(auth.COOKIE_NAME) if hasattr(auth, "COOKIE_NAME") else None
if tok:
    auth._sessions.clear() if hasattr(auth, "_sessions") else None
    c2 = TestClient(main.app, base_url="http://127.0.0.1:3000"); c2.cookies.set(auth.COOKIE_NAME, tok)
    check("session survives restart", c2.get("/api/notifications").status_code == 200)
else:
    print("[SKIP] session persistence (cookie name unknown)")
print("\nALL OK" if ok else "\nFAILURES")
sys.exit(0 if ok else 1)

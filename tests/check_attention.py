"""The 'needs attention' summary shown when the app opens (works even if the server was asleep)."""
import os, sys, tempfile
from datetime import datetime, timezone
from pathlib import Path
app = Path(sys.argv[1]); sys.path.insert(0, str(app)); os.chdir(app)
os.environ["MOCK_PROVIDERS"] = "1"; os.environ["APP_PASSWORD"] = "pw-for-tests"
import db
db.DB_PATH = Path(tempfile.mkdtemp()) / "a.db"
import auth, main, notify
from fastapi.testclient import TestClient
db.init_db(); auth.ensure_password_initialized(); auth.set_allowed_port(3000)
ok = True
def check(n, v, e=""):
    global ok; ok &= bool(v); print(("[OK]  " if v else "[FAIL]"), n, e)
def ev(i, title, start, category, done=0):
    with db.get_conn() as conn:
        conn.execute("INSERT INTO events (id,title,start,all_day,category,location,notes,done,source,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,'manual',?,?)",
                     (i, title, start, 0 if "T" in start else 1, category, "", "", done, db.now_iso(), db.now_iso()))

db.set_setting("timezone", "Asia/Dhaka")
now = datetime(2026, 12, 7, 10, 0, tzinfo=timezone.utc)          # 16:00 on 7 Dec in Dhaka
ev("t1", "Submit report", "2026-12-04", "deadline")               # all-day, days ago      -> overdue
ev("t2", "Call bank", "2026-12-07T09:00", "task")                 # timed, earlier today   -> overdue
ev("t3", "Pay rent", "2026-12-06", "reminder")                    # all-day yesterday      -> overdue
ev("t4", "Done long ago", "2026-12-01", "task", done=1)           # finished               -> ignored
ev("t5", "Dentist", "2026-12-03T15:00", "event")                  # a meeting that passed  -> must NOT nag
ev("t6", "Groceries", "2026-12-07", "task")                       # all-day TODAY          -> today, not overdue
ev("t7", "Gym", "2026-12-07T18:30", "event")                      # later today            -> today
ev("t8", "Standup", "2026-12-07T10:00", "event")                  # earlier today, meeting -> neither
ev("t9", "Next week thing", "2026-12-14", "task")                 # future                 -> ignored
with db.get_conn() as conn:
    conn.execute("INSERT INTO memories (id,text,category,pinned,source,status,created_at,updated_at) VALUES ('m1','likes tea','other',0,'auto','pending',?,?)", (db.now_iso(), db.now_iso()))
notify.emit("system", "Something happened", dedupe="x1")

r = notify.build_attention(now)
check("overdue = deadline, timed task, yesterday's reminder (oldest first)", [e["id"] for e in r["overdue"]] == ["t1", "t3", "t2"], [e["id"] for e in r["overdue"]])
check("finished and future items are ignored", all(e["id"] not in ("t4", "t9") for e in r["overdue"] + r["today"]))
check("a passed meeting does not nag", all(e["id"] != "t5" for e in r["overdue"]))
check("all-day item today is 'today', not late", [e["id"] for e in r["today"]] == ["t6", "t7"], [e["id"] for e in r["today"]])
check("a meeting earlier today is in neither list", all(e["id"] != "t8" for e in r["overdue"] + r["today"]))
check("counts: unread alert and memory suggestion", r["unread"] == 1 and r["pending_memories"] == 1)
check("total adds up", r["total"] == 3 + 2 + 1 + 1, r["total"])
check("enabled by default", r["enabled"] is True)

# a long list is capped but totals stay honest
for i in range(12): ev(f"x{i}", f"Late {i}", f"2026-11-{10 + i:02d}", "task")
r2 = notify.build_attention(now)
check("list capped at 8, total still exact", len(r2["overdue"]) == notify.ATTENTION_LIMIT and r2["overdue_total"] == 15, r2["overdue_total"])

# the same moment in a different time zone changes what is late
db.set_setting("timezone", "America/Los_Angeles")              # still the evening of 6 Dec there
r3 = notify.build_attention(now)
td3 = [e["id"] for e in r3["today"]]
check("time zone respected: at 02:00 in Los Angeles the 09:00 task is still ahead, not late",
      r3["overdue_total"] == 14 and "t2" in td3, (r3["overdue_total"], td3))   # Dhaka had 15; only t2 stops being late
db.set_setting("timezone", "Asia/Dhaka")

# switch + route
db.set_setting("open_summary", "false")
check("switch off is reported", notify.build_attention(now)["enabled"] is False)
db.set_setting("open_summary", "true")
H = {"Origin": "http://127.0.0.1:3000"}
c = TestClient(main.app, base_url="http://127.0.0.1:3000")
check("route needs login", c.get("/api/attention").status_code == 401)
c.post("/api/auth/login", json={"password": "pw-for-tests"}, headers=H)
j = c.get("/api/attention").json()
check("route returns the summary", {"overdue", "today", "unread", "pending_memories", "total", "enabled"} <= set(j), list(j))
check("setting can be saved through the API", c.put("/api/settings", json={"open_summary": "false"}, headers=H).status_code == 200 and db.get_setting("open_summary") == "false")
print("\nALL CHECKS PASSED" if ok else "\nFAILURES"); sys.exit(0 if ok else 1)

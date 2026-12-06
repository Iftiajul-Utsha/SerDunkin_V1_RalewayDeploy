"""Mock-mode checks for chat modes, research desk, notes, calendar and memory files."""
import json
import os
import sys
import tempfile
import time
from pathlib import Path

app_dir = Path(sys.argv[1])
sys.path.insert(0, str(app_dir))
os.chdir(app_dir)
import db  # noqa: E402

db.DB_PATH = Path(tempfile.mkdtemp()) / "ws.db"
import auth  # noqa: E402
import main  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

os.environ["MOCK_PROVIDERS"] = "1"
os.environ["APP_PASSWORD"] = "pw-for-tests"
db.init_db()
auth.ensure_password_initialized()
auth.set_allowed_port(3000)
H = {"Origin": "http://127.0.0.1:3000"}
c = TestClient(main.app, base_url="http://127.0.0.1:3000")
assert c.post("/api/auth/login", json={"password": "pw-for-tests"}, headers=H).status_code == 200
ok = True


def check(name, cond, extra=""):
    global ok
    ok &= bool(cond)
    print(("[OK]  " if cond else "[FAIL]") + f" {name} {extra}")


def chat(**payload):
    r = c.post("/api/chat", json=payload, headers=H)
    events = []
    for block in r.text.split("\n\n"):
        name, data = None, None
        for line in block.split("\n"):
            if line.startswith("event:"):
                name = line[6:].strip()
            elif line.startswith("data:"):
                data = json.loads(line[5:])
        if name:
            events.append((name, data))
    return r.status_code, events


# research mode creates an item and links the session
code, ev = chat(message="What do people say about cold plunges? saw a reel claiming 3 min fixes dopamine", mode="research")
sess = dict(ev)["session"]
check("research chat streams", code == 200 and any(e == "done" for e, _ in ev), str(code))
check("research item created & linked", bool(sess.get("research_id")), sess.get("research_title", ""))
rid = sess["research_id"]
time.sleep(0.3)
item = c.get(f"/api/research/{rid}").json()
check("research detail lists linked chat", len(item["chats"]) == 1)
r = c.post(f"/api/research/{rid}/sources", json={"content": "Huberman ep 102 says 11 min/week", "url": "https://example.com/x"}, headers=H)
check("add source", r.status_code == 200)
r = c.post(f"/api/research/{rid}/report", headers=H)
check("report written", r.status_code == 200 and "In short" in r.json()["report"] and r.json()["status"] == "ready")
check("research list has counts", c.get("/api/research").json()[0]["source_count"] >= 1)

# dump mode saves a note without a model reply
code, ev = chat(message="idea: weekly review every sunday 8pm\nalso buy notebook", mode="dump")
done = dict(ev)["done"]
check("dump returns note id", code == 200 and done.get("note_id"))
time.sleep(0.3)
notes = c.get("/api/notes").json()
check("note organized in background", notes and notes[0]["title"] == "Mock note" and notes[0]["tags"] == "idea", str(notes[:1]))

# plan mode creates events
code, ev = chat(message="Gym session", mode="plan")
done = dict(ev).get("done", {})
check("plan mode changes calendar", code == 200 and done.get("calendar_changes") == 1, str(ev))
events = c.get("/api/events").json()
check("event stored from chat", len(events) == 1 and events[0]["source"] == "ai")
r = c.post("/api/events", json={"title": "Dentist", "start": "2026-12-24T15:30"}, headers=H)
check("manual timed event", r.status_code == 200 and r.json()["all_day"] == 0 and r.json()["start"] == "2026-12-24T15:30")
eid = r.json()["id"]
check("event patch", c.patch(f"/api/events/{eid}", json={"done": True}, headers=H).json()["done"] == 1)
check("event range filter", len(c.get("/api/events?start=2026-12-01&end=2026-12-31").json()) >= 1)
check("bad event rejected", c.post("/api/events", json={"title": "x", "start": "tomorrow"}, headers=H).status_code == 400)
r = c.post("/api/calendar/assist", json={"text": "Call mom"}, headers=H)
check("calendar assist", r.status_code == 200 and r.json()["changes"], str(r.json())[:120])

# memory overview and session files
c.post("/api/memories", json={"text": "Prefers mornings for deep work", "category": "preferences"}, headers=H)
ov = c.get("/api/memory/overview").json()
check("overview counts", ov["total"] == 1 and ov["notes"] == 1)
r = c.post("/api/memory/profile", headers=H)
check("profile summary", r.status_code == 200 and r.json()["profile"])
files = c.get("/api/memory/sessions").json()
check("session files listed", len(files) == 3)
r = c.post(f"/api/memory/sessions/{sess['id']}", headers=H)
check("session memory written", r.status_code == 200 and "Overview" in r.json()["memory_doc"])
f = c.get(f"/api/memory/sessions/{sess['id']}").json()
check("session file detail", f["memory_doc"] and f["message_count"] == 2)

# backup includes workspace tables; bad mode rejected
exp = c.get("/api/export").json()
check("export has workspace tables", all(k in exp for k in ("research_items", "notes", "events")))
r = c.post("/api/import", json=exp, headers=H)
check("re-import works", r.status_code == 200 and r.json()["counts"]["events"] == 3, str(r.json()))
s2 = next(x for x in c.get("/api/sessions").json() if x["id"] == sess["id"])
check("restore keeps session mode & research link", s2["mode"] == "research" and s2["research_id"] == rid, str(s2.get("mode")))
check("restore keeps messages", len(c.get(f"/api/sessions/{sess['id']}/messages").json()) == 2)
check("research title shortened", c.get(f"/api/research/{rid}").json()["title"].startswith("What do people say about cold plunges?"))
code, _ = chat(message="hi", mode="nope")
check("unknown mode rejected", code == 400)
check("delete research", c.delete(f"/api/research/{rid}", headers=H).status_code == 200)

print("\nALL CHECKS PASSED" if ok else "\nSOME CHECKS FAILED")
sys.exit(0 if ok else 1)

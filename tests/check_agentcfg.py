"""Key failover, custom providers, and personalization checks (throwaway DB, fake provider)."""
import json
import os
import sys
import tempfile
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

app_dir = Path(sys.argv[1])
sys.path.insert(0, str(app_dir))
os.chdir(app_dir)

KEY_A, KEY_B = "key-AAAA-limited-0001", "key-BBBB-working-0002"
calls: list[str] = []


class Fake(BaseHTTPRequestHandler):
    def log_message(self, *a):
        pass

    def _json(self, code, obj):
        body = json.dumps(obj).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        self._json(200, {"data": [{"id": "fake-model"}, {"id": "other/model:free"}]})

    def do_POST(self):
        auth_h = self.headers.get("Authorization", "")
        payload = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        calls.append(auth_h[-4:])
        if KEY_B not in auth_h:
            return self._json(429, {"error": {"message": "You exceeded your quota per day"}})
        if payload.get("stream"):
            self.send_response(200)
            self.send_header("Content-Type", "text/event-stream")
            self.end_headers()
            for word in ["Hello", " from", " key", " B"]:
                self.wfile.write(f"data: {json.dumps({'choices': [{'delta': {'content': word}}]})}\n\n".encode())
            self.wfile.write(b"data: [DONE]\n\n")
            return
        self._json(200, {"choices": [{"message": {"content": "one-shot ok"}}]})


srv = ThreadingHTTPServer(("127.0.0.1", 0), Fake)
threading.Thread(target=srv.serve_forever, daemon=True).start()
base = f"http://127.0.0.1:{srv.server_address[1]}/v1"

import db  # noqa: E402

db.DB_PATH = Path(tempfile.mkdtemp()) / "cfg.db"
import auth  # noqa: E402
import main  # noqa: E402
import prompts  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

os.environ["MOCK_PROVIDERS"] = "0"
os.environ["APP_PASSWORD"] = "pw-for-tests"
for k in ("GOOGLE_API_KEY", "NVIDIA_API_KEY"):
    os.environ.pop(k, None)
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
    evs = []
    for block in r.text.split("\n\n"):
        name = data = None
        for line in block.split("\n"):
            if line.startswith("event:"):
                name = line[6:].strip()
            elif line.startswith("data:"):
                data = json.loads(line[5:])
        if name:
            evs.append((name, data))
    return r.status_code, evs


# custom provider with two keys
r = c.post("/api/providers/custom", json={"name": "FakeRouter", "base_url": base + "/", "models": "fake-model", "key": KEY_A}, headers=H)
check("create custom provider", r.status_code == 200, r.text[:120])
pid = r.json()["id"]
r = c.post(f"/api/providers/{pid}/keys", json={"key": KEY_B, "label": "Backup"}, headers=H)
check("add second key", r.status_code == 200 and r.json()["masked"].endswith("0002"))
check("duplicate key rejected", c.post(f"/api/providers/{pid}/keys", json={"key": KEY_B}, headers=H).status_code == 409)
model_id = f"custom:{pid}:fake-model"
check("model listed", any(m["id"] == model_id for m in c.get("/api/connections").json()["models"]))

code, ev = chat(message="hi there", model_id=model_id)
names = [e for e, _ in ev]
text = "".join(d["text"] for e, d in ev if e == "token")
check("failover notice sent", "notice" in names, str([d for e, d in ev if e == "notice"]))
check("reply came from key B", text == "Hello from key B" and "done" in names, text)
prov = next(p for p in c.get("/api/providers").json()["custom"] if p["id"] == pid)
ka, kb = prov["keys"]
check("key A paused as out of quota", ka["status"] == "limited" and ka["paused_until"], str(ka))
check("key B ok", kb["status"] == "ok")

calls.clear()
code, ev = chat(message="again", model_id=model_id)
check("paused key skipped next time", calls == ["0002"] and "notice" not in [e for e, _ in ev], str(calls))

c.put("/api/settings", json={"chat_model": model_id}, headers=H)
import asyncio, providers  # noqa: E402,E401
check("background call fails over", asyncio.run(providers.complete_once([{"role": "user", "content": "x"}], kind="summary")) == "one-shot ok")

r = c.post(f"/api/providers/keys/{ka['id']}/test", headers=H)
check("testing key A reports failure", r.status_code == 200 and r.json()["ok"] is False, r.json().get("error", "")[:80])
check("reset key A", c.patch(f"/api/providers/keys/{ka['id']}", json={"reset": True}, headers=H).status_code == 200)
check("move key B first", c.patch(f"/api/providers/keys/{kb['id']}", json={"move": -1}, headers=H).status_code == 200)
order = [k["id"] for k in next(p for p in c.get("/api/providers").json()["custom"] if p["id"] == pid)["keys"]]
check("order changed", order == [kb["id"], ka["id"]])
check("fetch models", c.get(f"/api/providers/custom/{pid}/models").json()["models"] == ["fake-model", "other/model:free"])

# all keys paused -> clear message
import keypool  # noqa: E402
for ref in keypool.all_refs(pid):
    keypool.mark_failure(ref, 429, "quota exceeded per day")
code, ev = chat(message="third", model_id=model_id)
err = next((d for e, d in ev if e == "error"), {})
check("all paused -> helpful error", "paused" in err.get("message", ""), err.get("message", "")[:100])

# secrets never leak
everything = json.dumps(c.get("/api/providers").json()) + json.dumps(c.get("/api/export").json()) + c.get("/api/connections").text
check("no secret in API or export", KEY_A not in everything and KEY_B not in everything)
check("missing built-in key message", "No Google Gemini API key" in keypool.unavailable_message("gemini"))

# personalization
c.put("/api/settings", json={"pref_tone": "direct", "pref_name": "Utsha", "about_me": "Student in Dhaka"}, headers=H)
r = c.post("/api/skills", json={"name": "Bangla", "instructions": "Answer in Bangla.", "trigger": "keywords", "keywords": "bangla, বাংলা"}, headers=H)
check("create skill", r.status_code == 200, r.text[:100])
sk = r.json()
check("skill needs keywords", c.post("/api/skills", json={"name": "x", "instructions": "y", "trigger": "keywords"}, headers=H).status_code == 400)
c.post("/api/skills", json={"name": "Research rigor", "instructions": "Cite sources.", "trigger": "modes", "modes": ["research"]}, headers=H)
p1 = prompts.build_personalization("chat", "hello")
p2 = prompts.build_personalization("chat", "reply in Bangla please")
p3 = prompts.build_personalization("research", "hello")
check("style + about me applied", "Utsha" in p1 and "blunt" in p1 and "Student in Dhaka" in p1)
check("keyword skill only when matched", "Answer in Bangla" not in p1 and "Answer in Bangla" in p2)
check("mode skill only in its mode", "Cite sources" in p3 and "Cite sources" not in p1)
c.patch(f"/api/skills/{sk['id']}", json={"enabled": False}, headers=H)
check("disabled skill ignored", "Answer in Bangla" not in prompts.build_personalization("chat", "bangla"))
check("skills in backup", len(c.get("/api/export").json()["skills"]) == 2)
check("delete custom provider resets default model",
      c.delete(f"/api/providers/custom/{pid}", headers=H).status_code == 200 and c.get("/api/settings").json()["chat_model"] != model_id)

srv.shutdown()
print("\nALL CHECKS PASSED" if ok else "\nSOME CHECKS FAILED")
sys.exit(0 if ok else 1)

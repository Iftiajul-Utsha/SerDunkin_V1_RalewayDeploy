import asyncio, os, sys, tempfile
from pathlib import Path
app = Path(sys.argv[1]); sys.path.insert(0, str(app)); os.chdir(app)
os.environ["APP_PASSWORD"] = "x"; os.environ.pop("MOCK_PROVIDERS", None)
import db; db.DB_PATH = Path(tempfile.mkdtemp()) / "p.db"
import keypool, modelrouter, providers
for k in ("NVIDIA_API_KEY", "GOOGLE_API_KEY"): os.environ[k] = ""
db.init_db()
ok = True
def check(n, v, e=""):
    global ok; ok &= bool(v); print(("[OK]  " if v else "[FAIL]"), n, e)
good = keypool.save_custom(None, "Good", "http://127.0.0.1:9/v1", ["fast-8b", "big-70b"], False)
G = lambda m: f"custom:{good['id']}:{m}"
db.set_setting("task_chat", "prefer:" + G("big-70b"))
c, explicit = modelrouter.resolve("chat")
check("prefer: chosen first, not explicit", c[0]["id"] == G("big-70b") and not explicit and len(c) >= 2, [x["id"] for x in c])
check("valid_task_value accepts prefer", modelrouter.valid_task_value("prefer:" + G("big-70b")) and not modelrouter.valid_task_value("prefer:nope"))
# stream: first model unreachable (port 9) -> falls back with notice
evs = []
async def go():
    async for ev in providers.stream_chat([{"role": "user", "content": "hi"}], model_id="auto:chat", task="chat"):
        evs.append(ev)
asyncio.run(go())
notices = [e for e in evs if e["type"] == "notice"]
check("falls back with a notice", any("unavailable" in n["message"] for n in notices), [e["type"] for e in evs])
db.set_setting("task_chat", G("big-70b"))
c, explicit = modelrouter.resolve("chat")
check("plain model stays explicit", explicit and len(c) == 1)
print("\nALL CHECKS PASSED" if ok else "\nFAILURES")

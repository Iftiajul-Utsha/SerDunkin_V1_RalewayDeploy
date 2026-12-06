import asyncio, json, os, sys, tempfile
from pathlib import Path
app = Path(sys.argv[1]); sys.path.insert(0, str(app)); os.chdir(app)
import db
db.DB_PATH = Path(tempfile.mkdtemp()) / "r.db"
import auth, main, modelrouter, providers, prompts, keypool
from fastapi.testclient import TestClient
os.environ["MOCK_PROVIDERS"] = "1"; os.environ["APP_PASSWORD"] = "pw-for-tests"
db.init_db(); auth.ensure_password_initialized(); auth.set_allowed_port(3000)
H = {"Origin": "http://127.0.0.1:3000"}
c = TestClient(main.app, base_url="http://127.0.0.1:3000"); c.post("/api/auth/login", json={"password": "pw-for-tests"}, headers=H)
ok = True
def check(n, v, extra=""):
    global ok; ok &= bool(v); print(("[OK]  " if v else "[FAIL]"), n, extra)
def chat(**p):
    r = c.post("/api/chat", json=p, headers=H); evs = {}
    for b in r.text.split("\n\n"):
        name = data = None
        for l in b.split("\n"):
            if l.startswith("event:"): name = l[6:].strip()
            elif l.startswith("data:"): data = json.loads(l[5:])
        if name: evs.setdefault(name, []).append(data)
    return r.status_code, evs

# ── model profiles
P = modelrouter.profile
check("profile: ultra strong+slow", P("custom:x:nvidia/nemotron-3-ultra-550b-a55b:free") == {**P("custom:x:nvidia/nemotron-3-ultra-550b-a55b:free"), "strength": 3, "speed": 1})
check("profile: nano fast", P("nvidia/nemotron-3-nano-omni-30b-a3b-reasoning")["speed"] == 3)
check("profile: vl flagged", P("custom:x:nvidia/nemotron-3.5-super-vl:free")["vision"] and not P("custom:x:nvidia/nemotron-3.5-lightning:free")["vision"])

# add a fake custom provider with the user's four free models
cp = keypool.save_custom(None, "OpenRouterFake", "http://127.0.0.1:9/v1", [
  "nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free", "nvidia/nemotron-3.5-lightning:free",
  "nvidia/nemotron-3-ultra-550b-a55b:free", "nvidia/nemotron-3.5-super-vl:free"], False)
pid = cp["id"]; ULTRA = f"custom:{pid}:nvidia/nemotron-3-ultra-550b-a55b:free"; VL = f"custom:{pid}:nvidia/nemotron-3.5-super-vl:free"
# strong tasks -> ultra; fast tasks avoid ultra and the vision model
strong = modelrouter.auto_candidates("research_report")
check("strong task picks Ultra first", strong[0]["id"] == ULTRA, strong[0]["label"])
check("vision model ranked last", strong[-1]["id"] == VL or modelrouter.profile(strong[-1]["id"])["vision"])
fast = modelrouter.auto_candidates("chat")
check("fast task avoids Ultra", fast[0]["id"] != ULTRA and modelrouter.profile(fast[0]["id"])["speed"] == 3, fast[0]["label"])
# load spreading: repeated fast tasks rotate among equally suited models
seen = []
for _ in range(8):
    m = modelrouter.auto_candidates("chat")[0]; modelrouter.note_use(m["id"], "chat"); seen.append(m["id"])
check("fast tasks spread over several models", len(set(seen)) >= 3, f"{len(set(seen))} models in 8 calls")
# explicit setting: used as is, no fallback
c.put("/api/settings", json={"task_plan": "nvidia/nemotron-3.5-lightning-30b-a3b"}, headers=H)
cands, explicit = modelrouter.resolve("plan")
check("explicit task model honoured, no fallback", explicit and len(cands) == 1 and cands[0]["id"] == "nvidia/nemotron-3.5-lightning-30b-a3b")
c.put("/api/settings", json={"task_plan": "default"}, headers=H)
check("'default' follows the default chat model", modelrouter.resolve("plan")[1] is True)
c.put("/api/settings", json={"task_plan": "auto"}, headers=H)
# exclusions
c.put("/api/settings", json={"excluded_models": ",".join(m["id"] for m in providers.list_models() if m["id"].startswith("gemini"))}, headers=H)
check("excluded models never picked", all(not m["id"].startswith("gemini") for m in modelrouter.auto_candidates("research_report")))
# validation
check("bad task model rejected", c.put("/api/settings", json={"task_chat": "nope-model"}, headers=H).status_code == 400)
check("bad budget rejected", c.put("/api/settings", json={"daily_token_budget": "lots"}, headers=H).status_code == 400)
check("bad budget action rejected", c.put("/api/settings", json={"budget_action": "x"}, headers=H).status_code == 400)
check("'auto' accepted as default chat model", c.put("/api/settings", json={"chat_model": "auto"}, headers=H).status_code == 200)

# ── auto chat + model event + token accounting
code, ev = chat(message="hello router", mode="chat", model_id="auto")
check("auto chat works and reports the model", code == 200 and ev.get("model") and "done" in ev, str(ev.get("model")))
u = modelrouter.usage_report()
check("tokens recorded per model and task", u["used"] > 0 and any(t["task"] == "chat" for t in u["by_task"]), f"used~{u['used']}")
# structured prompt protocol
msgs = prompts.build_chat_messages(ev["session"][0]["id"], "Compare Notion and Obsidian in a table", False, "chat")
check("structured protocol + analysis in system prompt", "How to read each message" in msgs[0]["content"] and "Request type: compare" in msgs[0]["content"])
c.put("/api/settings", json={"structured_prompts": "false"}, headers=H)
check("protocol can be switched off", "How to read each message" not in prompts.build_chat_messages(ev["session"][0]["id"], "hi", False, "chat")[0]["content"])
c.put("/api/settings", json={"structured_prompts": "true"}, headers=H)
# token saver shrinks the window; budget blocks optional first
c.put("/api/settings", json={"token_saver": "true"}, headers=H)
check("token saver shrinks context", prompts.history_limits() == (12, 8000, 800))
try: modelrouter.check_budget("summary"); check("saver skips optional tasks", False)
except RuntimeError: check("saver skips optional tasks", True)
c.put("/api/settings", json={"token_saver": "false", "daily_token_budget": "1"}, headers=H)
try: modelrouter.check_budget("summary"); check("budget blocks optional tasks", False)
except RuntimeError as e: check("budget blocks optional tasks", "limit reached" in str(e))
check("budget lets main tasks through by default", modelrouter.check_budget("chat") is None)
c.put("/api/settings", json={"budget_action": "all"}, headers=H)
check("budget 'all' blocks chat with a clear 429", chat(message="x", mode="chat", model_id="auto")[0] == 429)
c.put("/api/settings", json={"budget_action": "background", "daily_token_budget": "300000"}, headers=H)
check("max reply cap and saver scale", modelrouter.limit_for("chat", 1536) == 1200 and modelrouter.limit_for("research_report", 1400) == 1400)

# ── fallback between models when one fails before producing text
calls = []
orig = providers._stream_one
async def fake(messages, thinking, session_id, kind, model_id, task):
    calls.append(model_id)
    if len(calls) == 1:
        yield {"type": "model", "id": model_id, "label": "First", "provider": "x"}; yield {"type": "error", "code": "429", "message": "limited"}; return
    yield {"type": "token", "text": "ok"}; yield {"type": "metrics", "first_token_ms": 1, "total_ms": 2}
providers._stream_one = fake
async def run():
    out = []
    async for e in providers.stream_chat([{"role": "user", "content": "hi"}], model_id="auto:chat"): out.append(e)
    return out
out = asyncio.run(run()); providers._stream_one = orig
check("auto falls back to the next model with a notice", len(calls) == 2 and any(e["type"] == "notice" for e in out) and any(e["type"] == "token" for e in out))
calls.clear(); providers._stream_one = fake
async def run2():
    out = []
    async for e in providers.stream_chat([{"role": "user", "content": "hi"}], model_id="nvidia/nemotron-3.5-lightning-30b-a3b"): out.append(e)
    return out
out = asyncio.run(run2()); providers._stream_one = orig
check("explicit model is never swapped", len(calls) == 1 and any(e["type"] == "error" for e in out))

# ── deep research (mock) through chat
code, ev = chat(message="Does cold water immersion raise dopamine?", mode="research", deep=True, model_id="auto")
prog = [d["text"] for d in ev.get("progress", [])]
check("deep research streams progress", code == 200 and len(prog) >= 4, f"{len(prog)} steps")
check("deep research ends with a report", ev.get("done") and ev["done"][0].get("deep") and ev.get("token"))
rid = ev["session"][0]["research_id"]
d = c.get(f"/api/research/{rid}").json()
check("deep report saved and papers attached", d["report"] and any(s["kind"] == "paper" for s in d["sources"]) and d["status"] == "ready")
r = c.post(f"/api/research/{rid}/deep", headers=H); check("deep research route", r.status_code == 200 and r.json()["papers"] >= 1)

# ── overview endpoint
ov = c.get("/api/router/overview").json()
check("router overview", len(ov["tasks"]) == len(modelrouter.TASKS) and ov["usage"]["budget"] == 300000 and ov["models"] and all("speed" in m for m in ov["models"]))
check("overview shows next model per task", all(t["next_model"] for t in ov["tasks"]))
exp = c.get("/api/export").json()
check("backup still imports with new settings", c.post("/api/import", json=exp, headers=H).status_code == 200)
print("\nALL CHECKS PASSED" if ok else "\nSOME CHECKS FAILED"); sys.exit(0 if ok else 1)

import asyncio, json, os, sys, tempfile, threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
app = Path(sys.argv[1]); sys.path.insert(0, str(app)); os.chdir(app)
os.environ["APP_PASSWORD"] = "pw-for-tests"; os.environ.pop("MOCK_PROVIDERS", None)
for k in ("NVIDIA_API_KEY", "GOOGLE_API_KEY", "ELEVENLABS_API_KEY"): os.environ[k] = ""
import db
tmp = Path(tempfile.mkdtemp()); db.DB_PATH = tmp / "l.db"
import auth, benchmark, keypool, providers, main
for k in ("NVIDIA_API_KEY", "GOOGLE_API_KEY", "ELEVENLABS_API_KEY"): os.environ[k] = ""
benchmark.GAP_BY_HOST.clear(); benchmark.GAP.update(nvidia=0, gemini=0)
benchmark.GAP_BY_HOST["127.0.0.1"] = 0
db.init_db(); auth.ensure_password_initialized()
ok = True
def check(n, v, extra=""):
    global ok; ok &= bool(v); print(("[OK]  " if v else "[FAIL]"), n, extra)

ANS = {"17 * 23": "400", "bloops": "Yes.", "bat and a ball": "5", "Sarah": "18", "range(4)": "14", "strawberry": "3", "2, 6, 12": "42", "capital of Japan": '{"city": "Tokyo", "country": "Japan"}'}
class H(BaseHTTPRequestHandler):
    def log_message(self, *a): pass
    def _send(self, code, body, headers=None, stream=False):
        self.send_response(code)
        self.send_header("Content-Type", "text/event-stream" if stream else "application/json")
        for k, v in (headers or {}).items(): self.send_header(k, v)
        self.end_headers(); self.wfile.write(body if isinstance(body, bytes) else body.encode())
    def do_GET(self):
        if self.path.endswith("/models"):
            self._send(200, json.dumps({"data": [{"id": "smart", "context_length": 131072, "top_provider": {"max_completion_tokens": 8192}}, {"id": "broken"}]}))
        else: self._send(404, "{}")
    def do_POST(self):
        req = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        model = req["model"]; msg = req["messages"][-1]["content"]
        hdr = {"x-ratelimit-limit-requests": "30", "x-ratelimit-remaining-requests": "29", "x-ratelimit-limit-tokens": "6000"}
        if model == "broken": return self._send(404, json.dumps({"error": {"message": "model not found"}}))
        if isinstance(msg, list):  # image
            return self._send(200, json.dumps({"choices": [{"message": {"content": "Red" if model == "smart" else "I cannot see"}}], "usage": {"completion_tokens": 2}}), hdr)
        text = next((v for k, v in ANS.items() if k in msg), "The sky is blue because of Rayleigh scattering. " * 6)
        if model == "dumb": text = "I am not sure, maybe 7"
        if req.get("stream"):
            body = "".join(f"data: {json.dumps({'choices': [{'delta': {'content': w + ' '}}]})}\n\n" for w in text.split()) + "data: [DONE]\n\n"
            return self._send(200, body, hdr, stream=True)
        self._send(200, json.dumps({"choices": [{"message": {"content": text}}], "usage": {"completion_tokens": 60}}), hdr)
srv = ThreadingHTTPServer(("127.0.0.1", 0), H); threading.Thread(target=srv.serve_forever, daemon=True).start()
p = keypool.save_custom(None, "FakeAI", f"http://127.0.0.1:{srv.server_port}/v1", ["smart", "dumb", "broken"], False)

# grading
G = benchmark.grade; Q = {q["id"]: q for q in benchmark.QUESTIONS}
check("grade number", G(Q["arith"], "The answer is 400.") and not G(Q["arith"], "401"))
check("grade think tags stripped", G(Q["letters"], "<think>maybe 2</think>3"))
check("grade yes/no", G(Q["logic"], "Yes, they are") and not G(Q["logic"], "No"))
check("grade json", G(Q["json"], '```json\n{"city":"Tokyo","country":"Japan"}\n```'))

asyncio.run(benchmark.run(voice=False))
rows = {r["label"]: r for r in benchmark.results()}
s, d, b = rows["smart"], rows["dumb"], rows["broken"]
check("smart: ok, IQ 100", s["status"] == "ok" and s["iq_score"] == 100, str(s["iq_score"]))
check("smart: latency measured", s["first_token_ms"] is not None and s["latency_ms"] > 0 and s["tokens_per_s"] > 0)
check("smart: vision yes", s["vision"] == 1)
check("smart: context from /models", s["context_tokens"] == 131072 and s["max_output_tokens"] == 8192)
check("smart: rate-limit headers kept", s["limits"]["headers"].get("x-ratelimit-limit-requests") == "30")
check("dumb: low IQ, no vision", d["iq_score"] == 0 and d["vision"] == 0, str(d["iq_score"]))
check("broken: failed", b["status"] == "failed" and "not found" in b["error"], b["error"][:80])
check("state finished", not benchmark.STATE["running"] and benchmark.STATE["done"] == benchmark.STATE["total"] and rows["Gemini 4 Hydrogen"]["status"] == "skipped")

# 429 classification
E = benchmark.CallError
check("429 transient -> limited", benchmark._status(E(429, "x", '{"error":{"message":"rate"}}')) == "limited")
gem = json.dumps({"error": {"details": [{"violations": [{"quotaMetric": "generativelanguage.googleapis.com/generate_content_free_tier_requests", "quotaValue": "0"}]}]}})
check("429 with quota 0 -> failed", benchmark._status(E(429, "x", gem)) == "failed")
check("quota parsed", benchmark._quota_from_error(gem)[0]["value"] == "0")

# drop failed
r = benchmark.drop_failed()
check("drop removes broken", r["removed"] == ["broken"] and keypool.get_custom(p["id"])["models"] == ["smart", "dumb"])
check("lab row removed", "broken" not in {x["label"] for x in benchmark.results()})
# builtin hide
with db.get_conn() as conn:
    conn.execute("INSERT OR REPLACE INTO model_benchmarks (model_id,label,provider,status,ran_at) VALUES ('gemini-4-neon','Gemini 4 Neon','Gemini','failed','x')")
benchmark.drop_failed()
check("builtin hidden from list", "gemini-4-neon" not in {m["id"] for m in providers.list_models()} and "gemini-4-neon" in {m["id"] for m in providers.list_models(include_disabled=True)})
db.set_setting("chat_model", "gemini-4-carbon")
check("vision flag from lab in model list", next(m for m in providers.list_models() if m["label"] == "smart")["vision"] is True and next(m for m in providers.list_models() if m["label"] == "dumb")["vision"] is False)
srv.shutdown()
print("\nALL CHECKS PASSED" if ok else "\nFAILURES"); sys.exit(0 if ok else 1)

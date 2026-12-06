import os, sys, tempfile
from pathlib import Path
app = Path(sys.argv[1]); sys.path.insert(0, str(app)); os.chdir(app)
import db
tmp = Path(tempfile.mkdtemp()); db.DB_PATH = tmp / "k.db"
import auth, main, keypool
from fastapi.testclient import TestClient
os.environ["MOCK_PROVIDERS"] = "1"; os.environ["APP_PASSWORD"] = "pw-for-tests"
os.environ["NVIDIA_API_KEY"] = "nvapi-FAKE-ENV-KEY-0001"
db.init_db(); auth.ensure_password_initialized(); auth.set_allowed_port(3000)
H = {"Origin": "http://127.0.0.1:3000"}
c = TestClient(main.app, base_url="http://127.0.0.1:3000"); c.post("/api/auth/login", json={"password": "pw-for-tests"}, headers=H)
ok = True
def check(n, v):
    global ok; ok &= bool(v); print(("[OK]  " if v else "[FAIL]"), n)
# saved key delete
k = c.post("/api/providers/nvidia/keys", json={"key": "nvapi-FAKE-SAVED-KEY-0002", "label": "Second"}, headers=H).json()
check("saved key added", k.get("id"))
check("saved key deleted", c.delete("/api/providers/keys/" + k["id"], headers=H).status_code == 200)
nv = next(b for b in c.get("/api/providers").json()["builtin"] if b["id"] == "nvidia")
check("only env key left", [x["source"] for x in nv["keys"]] == ["env"])
# env key removal against a TEMP .env (never the real one)
envf = tmp / ".env"; envf.write_text("GOOGLE_API_KEY=keep-me\nNVIDIA_API_KEY=nvapi-FAKE-ENV-KEY-0001\nAPP_PASSWORD=\nMOCK_PROVIDERS=0\n", encoding="utf-8")
check("remove_env_key returns True", keypool.remove_env_key("nvidia", env_path=envf))
txt = envf.read_text(encoding="utf-8")
check("NVIDIA line gone, others intact", "NVIDIA_API_KEY" not in txt and "GOOGLE_API_KEY=keep-me" in txt and "MOCK_PROVIDERS=0" in txt)
check("not in running env anymore", not os.environ.get("NVIDIA_API_KEY"))
nv = next(b for b in c.get("/api/providers").json()["builtin"] if b["id"] == "nvidia")
check("provider now shows no keys", nv["keys"] == [])
check("removing again -> nothing to remove", keypool.remove_env_key("nvidia", env_path=envf) is False)
print("\nALL CHECKS PASSED" if ok else "\nSOME CHECKS FAILED"); sys.exit(0 if ok else 1)

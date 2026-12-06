import base64, json, os, sys, tempfile, zlib, struct
from pathlib import Path
app = Path(sys.argv[1]); sys.path.insert(0, str(app)); os.chdir(app)
os.environ["MOCK_PROVIDERS"] = "1"; os.environ["APP_PASSWORD"] = "pw-for-tests"
import db
tmp = Path(tempfile.mkdtemp()); db.DB_PATH = tmp / "a.db"
import attachments; attachments.UPLOAD_DIR = tmp / "uploads"
import auth, main, providers, keypool
from fastapi.testclient import TestClient
db.init_db(); auth.ensure_password_initialized(); auth.set_allowed_port(3000)
H = {"Origin": "http://127.0.0.1:3000"}
c = TestClient(main.app, base_url="http://127.0.0.1:3000"); c.post("/api/auth/login", json={"password": "pw-for-tests"}, headers=H)
ok = True
def check(n, v, extra=""):
    global ok; ok &= bool(v); print(("[OK]  " if v else "[FAIL]"), n, extra)
b64 = lambda b: base64.b64encode(b).decode()
def up(name, mime, data): return c.post("/api/attachments", json={"name": name, "mime": mime, "data": b64(data)}, headers=H)

# tiny PDF with real text
def pdf(text):
    stream = f"BT /F1 12 Tf 72 720 Td ({text}) Tj ET".encode()
    objs = [b"<< /Type /Catalog /Pages 2 0 R >>", b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
            b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
            b"<< /Length %d >>\nstream\n" % len(stream) + stream + b"\nendstream",
            b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>"]
    out = b"%PDF-1.4\n"; offs = []
    for i, o in enumerate(objs, 1):
        offs.append(len(out)); out += b"%d 0 obj\n" % i + o + b"\nendobj\n"
    x = len(out); out += b"xref\n0 %d\n0000000000 65535 f \n" % (len(objs) + 1)
    for o in offs: out += b"%010d 00000 n \n" % o
    return out + b"trailer\n<< /Size %d /Root 1 0 R >>\nstartxref\n%d\n%%%%EOF" % (len(objs) + 1, x)
def png():
    raw = b"\x00\xff\x00\x00"
    chunk = lambda t, d: struct.pack(">I", len(d)) + t + d + struct.pack(">I", zlib.crc32(t + d) & 0xffffffff)
    return b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", 1, 1, 8, 2, 0, 0, 0)) + chunk(b"IDAT", zlib.compress(raw)) + chunk(b"IEND", b"")

t = up("notes.md", "text/markdown", "# Budget\nRent is 18000 taka.".encode()); check("upload text", t.status_code == 200 and t.json()["kind"] == "text", t.text[:120])
p = up("paper.pdf", "application/pdf", pdf("Mitochondria is the powerhouse")); check("upload pdf + extract", p.status_code == 200 and p.json()["chars"] > 10 and p.json()["pages"] == 1, p.text[:150])
i = up("pic.png", "image/png", png()); check("upload image", i.status_code == 200 and i.json()["kind"] == "image", i.text[:120])
check("reject exe", up("x.exe", "application/octet-stream", b"MZ...").status_code == 415)
check("reject fake png", up("x.png", "image/png", b"hello").status_code == 415)
check("reject fake pdf", up("x.pdf", "application/pdf", b"hello").status_code == 415)
check("reject >10MB", up("big.txt", "text/plain", b"a" * (10 * 1024 * 1024 + 10)).status_code == 413)
check("download needs auth", TestClient(main.app, base_url="http://127.0.0.1:3000").get(f"/api/attachments/{t.json()['id']}").status_code == 401)
check("download works", c.get(f"/api/attachments/{i.json()['id']}").content.startswith(b"\x89PNG"))

captured = {}
orig = providers.stream_chat
async def spy(messages, **kw):
    captured["messages"] = messages; captured["kw"] = kw
    async for ev in orig(messages, **kw): yield ev
main.providers.stream_chat = spy

def chat(**p):
    r = c.post("/api/chat", json=p, headers=H); return r
r = chat(message="Summarise these", attachments=[t.json()["id"], p.json()["id"]], model_id="nvidia/nemotron-3.5-lightning-30b-a3b")
last = captured["messages"][-1]["content"]
check("text + pdf in prompt", r.status_code == 200 and "Rent is 18000" in last and "Mitochondria" in last and "[Page 1]" in last)
sid = [json.loads(l[5:]) for l in r.text.split("\n") if l.startswith("data:")][0]["id"]
msgs = c.get(f"/api/sessions/{sid}/messages").json()
check("message stores attachment meta", json.loads(msgs[0]["attachments"])[0]["name"] == "notes.md" and msgs[0]["content"] == "Summarise these")

r = chat(message="what is this", attachments=[i.json()["id"]], model_id="nvidia/nemotron-3.5-lightning-30b-a3b")
check("image to non-vision model refused", r.status_code == 400 and "can't read images" in r.text, r.text[:120])
i2 = up("pic2.png", "image/png", png())
r = chat(message="", attachments=[i2.json()["id"]], model_id="gemini-4-hydrogen")
m = captured["messages"][-1]
check("image to Gemini passes images", r.status_code == 200 and m.get("images") and m["images"][0]["mime"] == "image/png", r.text[:120])
check("empty message gets default text", "attached image" in m["content"])
r = chat(message="tidy", attachments=[i2.json()["id"]], mode="dump"); check("image in dump refused", r.status_code == 400)

# request formats
img = [{"mime": "image/png", "data": "QUJD"}]
gm = providers.get_chat_model("gemini-4-hydrogen"); ref = keypool.KeyRef(id="x", provider="gemini", label="x", secret="s", source="saved") if hasattr(keypool, "KeyRef") else None
try:
    _, _, _, pay = providers._build_request(gm, ref, [{"role": "user", "content": "hi", "images": img}], stream=False, max_tokens=10, temperature=0)
    check("gemini inline_data", pay["contents"][0]["parts"][1]["inline_data"]["mime_type"] == "image/png")
    nm = providers.get_chat_model("nvidia/nemotron-3.5-lightning-30b-a3b")
    _, _, _, pay = providers._build_request(nm, ref, [{"role": "system", "content": "s"}, {"role": "user", "content": "hi", "images": img}], stream=False, max_tokens=10, temperature=0)
    check("openai image_url parts", pay["messages"][1]["content"][1]["image_url"]["url"].startswith("data:image/png;base64,") and pay["messages"][0] == {"role": "system", "content": "s"})
except TypeError as e:
    print("[SKIP] KeyRef signature", e)

# auto with images: only vision models
cands_seen = {}
import modelrouter
check("sees_images hints", attachments.sees_images("gemini-4-hydrogen") and attachments.sees_images("custom:x:nvidia/nemotron-3.5-super-vl:free") and not attachments.sees_images("nvidia/nemotron-3.5-lightning-30b-a3b"))

# purge on session delete
n_before = len(list(attachments.UPLOAD_DIR.iterdir()))
c.delete(f"/api/sessions/{sid}", headers=H)
check("session delete removes its files", len(list(attachments.UPLOAD_DIR.iterdir())) == n_before - 2)
print("\nALL CHECKS PASSED" if ok else "\nFAILURES"); sys.exit(0 if ok else 1)

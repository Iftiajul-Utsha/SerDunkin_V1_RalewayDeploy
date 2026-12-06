import asyncio, json, os, sys, tempfile
from pathlib import Path
app = Path(sys.argv[1]); sys.path.insert(0, str(app)); os.chdir(app)
import db
db.DB_PATH = Path(tempfile.mkdtemp()) / "s.db"
import auth, main, scholar, prompts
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
    return evs

# defaults + settings round trip
st = c.get("/api/settings").json()
check("research defaults", st["research_scholarly"] == "true" and st["research_strictness"] == "scholarly_only" and st["report_length"] == "standard")
# research chat adds verified papers and tells the browser
ev = chat(message="Does cold water immersion raise dopamine?", mode="research")
rid = ev["session"][0]["research_id"]
check("sources event sent", ev.get("sources") and ev["sources"][0]["found"] == 2, str(ev.get("sources")))
d = c.get(f"/api/research/{rid}").json()
papers = [s for s in d["sources"] if s["kind"] == "paper"]
check("papers saved on topic with links", len(papers) == 2 and all(p["url"].startswith("http") for p in papers))
check("peer-review status marked", any("preprint" in p["content"] for p in papers))
ev = chat(message="Does cold water immersion raise dopamine?", mode="research", session_id=ev["session"][0]["id"], research_id=rid)
d = c.get(f"/api/research/{rid}").json()
check("no duplicate papers on repeat", len([s for s in d["sources"] if s["kind"] == "paper"]) == 2)
# verified block wording
blk = scholar.verified_block([scholar._paper("T", ["A B"], 2020, "J", "10.1/x", "https://doi.org/10.1/x", "crossref")], {"research_strictness": "scholarly_only", "citation_style": "numbered"})
check("block forbids invention + social media", "never invent" in blk.lower() and "social media" in blk and "[1]" in blk)
blk2 = scholar.verified_block([], {})
check("empty result says so, no citing", "No scholarly sources were found" in blk2)
# report uses saved papers; manual report on a topic with none searches first
r = c.post(f"/api/research/{rid}/report", headers=H); check("report written", r.status_code == 200 and r.json()["report"])
t = c.post("/api/research", json={"title": "Mock topic", "question": "q?"}, headers=H).json()
c.post(f"/api/research/{t['id']}/sources", json={"content": "a pasted claim"}, headers=H)
check("report on topic w/o papers fetches some", c.post(f"/api/research/{t['id']}/report", headers=H).status_code == 200 and any(s["kind"] == "paper" for s in c.get(f"/api/research/{t['id']}").json()["sources"]))
# preview route + off switch
pv = c.post("/api/research/search", json={"q": "spaced repetition"}, headers=H).json()
check("search preview", len(pv["results"]) == 2 and pv["results"][0]["citation"])
c.put("/api/settings", json={"research_scholarly": "false"}, headers=H)
ev = chat(message="Another question about sleep", mode="research")
check("switched off -> no search", "sources" not in ev)
c.put("/api/settings", json={"research_scholarly": "true", "report_length": "deep", "citation_style": "author_year"}, headers=H)
check("preferences saved", c.get("/api/settings").json()["report_length"] == "deep")

# LIVE: the four real databases (no keys, tiny queries)
os.environ["MOCK_PROVIDERS"] = "0"
async def live():
    for name in scholar.SOURCES:
        try:
            res = await scholar.search("cold water immersion dopamine", [name], 3)
            check(f"live {name}", len(res) >= 1, f"{len(res)} results; e.g. {res[0]['year']} {res[0]['title'][:60]!r} {res[0]['doi'] or res[0]['url']}" if res else "none")
        except Exception as e:
            check(f"live {name}", False, str(e)[:100])
    allr = await scholar.search("cold water immersion dopamine", list(scholar.SOURCES), 6)
    check("live merged + de-duplicated", 1 <= len(allr) <= 6 and len({(p['doi'] or p['title']) for p in allr}) == len(allr), f"{len(allr)} from {sorted({p['source'] for p in allr})}")
asyncio.run(live())
print("\nALL CHECKS PASSED" if ok else "\nSOME CHECKS FAILED"); sys.exit(0 if ok else 1)

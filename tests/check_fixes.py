"""Targeted checks for the bug fixes, run on a throwaway database."""
import asyncio
import os
import sys
import tempfile
from pathlib import Path

app_dir = Path(sys.argv[1])
sys.path.insert(0, str(app_dir))
os.chdir(app_dir)

import db  # noqa: E402

db.DB_PATH = Path(tempfile.mkdtemp()) / "check.db"
import main  # noqa: E402
import prompts  # noqa: E402
import providers  # noqa: E402

os.environ["MOCK_PROVIDERS"] = "1"
db.init_db()
ok = True


def check(name, cond):
    global ok
    ok &= bool(cond)
    print(("[OK]  " if cond else "[FAIL]") + " " + name)


# 1. JSON array parsing
P = main._parse_json_array
check("plain array", P('["Lives in Dhaka"]') == ["Lives in Dhaka"])
check("fenced array", P('```json\n["a", "b"]\n```') == ["a", "b"])
check("prose around array", P('Here you go:\n["x"]\nHope that helps') == ["x"])
check("empty array", P("[]") == [])
check("garbage -> None", P("no facts here") is None)
check("object -> None", P('{"a": 1}') is None)

# 2. complete_once follows the saved chat model's provider
os.environ["MOCK_PROVIDERS"] = "0"
saved = {k: os.environ.pop(k, None) for k in ("GOOGLE_API_KEY", "NVIDIA_API_KEY")}
for model_id, expect in (("gemini-4-carbon", "Google Gemini API key"), (providers.DEFAULT_CHAT_MODEL, "NVIDIA API key")):
    db.set_setting("chat_model", model_id); db.set_setting("task_summary", "default")
    try:
        asyncio.run(providers.complete_once([{"role": "user", "content": "hi"}], kind="summary"))
        check(f"{model_id} raises without key", False)
    except RuntimeError as e:
        check(f"{model_id} -> asks for {expect}", expect in str(e))
for k, v in saved.items():
    if v is not None:
        os.environ[k] = v
os.environ["MOCK_PROVIDERS"] = "1"
db.set_setting("chat_model", providers.DEFAULT_CHAT_MODEL)

# 3. History window
sid = db.new_id()
now = db.now_iso()
with db.get_conn() as conn:
    conn.execute("INSERT INTO sessions (id, title, summary, created_at, updated_at) VALUES (?, 't', '', ?, ?)", (sid, now, now))
    for i in range(45):
        role = "user" if i % 2 == 0 else "assistant"
        conn.execute(
            "INSERT INTO messages (id, session_id, role, content, created_at) VALUES (?, ?, ?, ?, ?)",
            (db.new_id(), sid, role, f"msg {i}", f"2026-01-01T00:00:{i:02d}+00:00"),
        )
msgs = prompts.build_chat_messages(sid, "msg 44", memory_enabled=False)
hist = msgs[1:]
check(f"history keeps {prompts.HISTORY_MAX_MESSAGES} msgs (got {len(hist)})", len(hist) == prompts.HISTORY_MAX_MESSAGES)
check("history is oldest->newest and ends with latest", hist[-1]["content"] == "msg 44" and hist[0]["content"] == "msg 15")

big = db.new_id()
with db.get_conn() as conn:
    conn.execute("INSERT INTO sessions (id, title, summary, created_at, updated_at) VALUES (?, 't', '', ?, ?)", (big, now, now))
    for i in range(6):
        conn.execute(
            "INSERT INTO messages (id, session_id, role, content, created_at) VALUES (?, ?, 'user', ?, ?)",
            (db.new_id(), big, f"{i}" + "x" * 9000, f"2026-01-01T00:00:{i:02d}+00:00"),
        )
hist = prompts.build_chat_messages(big, "", memory_enabled=False)[1:]
check(f"char budget trims long history (kept {len(hist)})", len(hist) == 2 and hist[-1]["content"].startswith("5"))

# 4. Rolling summary is incremental
db.set_setting("auto_summarize", "true")
asyncio.run(main._update_rolling_summary(sid))
with db.get_conn() as conn:
    row = conn.execute("SELECT summary, summary_upto FROM sessions WHERE id = ?", (sid,)).fetchone()
check(f"summary written for 15 scrolled-out msgs (upto={row['summary_upto']})", row["summary"] and row["summary_upto"] == 15)
with db.get_conn() as conn:
    conn.execute("UPDATE sessions SET summary = 'KEEP' WHERE id = ?", (sid,))
asyncio.run(main._update_rolling_summary(sid))
with db.get_conn() as conn:
    row = conn.execute("SELECT summary FROM sessions WHERE id = ?", (sid,)).fetchone()
check("no re-summarize until SUMMARY_BATCH new msgs", row["summary"] == "KEEP")

# 5. FTS triggers
m = main._insert_memory("favorite fruit is mango", status="active")
check("insert indexed", [r["id"] for r in prompts.search_active_memories("mango")] == [m["id"]])
with db.get_conn() as conn:
    conn.execute("UPDATE memories SET text = 'favorite fruit is lychee' WHERE id = ?", (m["id"],))
check("update reindexed", not prompts.search_active_memories("mango") and prompts.search_active_memories("lychee"))
import reports  # noqa: E402
reports.import_all_data({"memories": [{"id": m["id"], "text": "favorite fruit is guava"}]})
with db.get_conn() as conn:
    n = conn.execute("SELECT COUNT(*) FROM memories_fts WHERE memory_id = ?", (m["id"],)).fetchone()[0]
check(f"import REPLACE leaves one index row (got {n})", n == 1 and prompts.search_active_memories("guava"))
with db.get_conn() as conn:
    conn.execute("DELETE FROM memories WHERE id = ?", (m["id"],))
    n = conn.execute("SELECT COUNT(*) FROM memories_fts").fetchone()[0]
check("delete removes index row", n == 0)

# 6. Background tasks are referenced until done
async def bg():
    async def job():
        await asyncio.sleep(0.01)
    main._spawn_background(job())
    held = len(main._BACKGROUND_TASKS) == 1
    await asyncio.sleep(0.05)
    return held and len(main._BACKGROUND_TASKS) == 0
check("background task held then released", asyncio.run(bg()))

print("\nALL CHECKS PASSED" if ok else "\nSOME CHECKS FAILED")
sys.exit(0 if ok else 1)

"""File attachments for chat: images, PDFs and text files.

Flow: the browser uploads each file (JSON, base64) to POST /api/attachments, gets an id back,
and sends the ids with the chat message. Text is extracted once at upload time. When the
reply is built, extracted text is added to the user's message and images are passed to the
model as pictures (only to models that can see; see `sees_images`).

Files live in data/uploads/ (local application data, git-ignored like the rest of data/).
"""

from __future__ import annotations

import base64
import binascii
import io
import json
import logging
import re
from pathlib import Path
from typing import Any

from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import FileResponse

import auth
import db
from deps import body_dict, json_body

log = logging.getLogger("serdunkin.attachments")
router = APIRouter(dependencies=[Depends(auth.require_auth)])

UPLOAD_DIR = Path(__file__).parent / "data" / "uploads"
MAX_BYTES = 10 * 1024 * 1024          # per file
MAX_FILES = 6                         # per message
MAX_TEXT_CHARS = 60_000               # stored extract per file
PROMPT_TEXT_CHARS = 24_000            # sent to the model per message (all files together)

IMAGE_TYPES = {"image/png": ".png", "image/jpeg": ".jpg", "image/webp": ".webp", "image/gif": ".gif"}
TEXT_EXT = {
    ".txt", ".md", ".markdown", ".csv", ".tsv", ".json", ".xml", ".yaml", ".yml", ".html", ".htm",
    ".log", ".py", ".js", ".ts", ".tsx", ".jsx", ".css", ".sql", ".java", ".c", ".cpp", ".h", ".cs",
    ".go", ".rs", ".rb", ".php", ".sh", ".ps1", ".ini", ".toml", ".env.example", ".tex", ".srt",
}

# Model names that are known to accept pictures. The model lab (benchmark.py) also records a
# real image test per model; its verdict wins over this guess.
_VISION_HINT = re.compile(
    r"(gemini|omni|(^|[-_/:])vl($|[-_/:])|vision|gemma-?[34]|llama-?4|pixtral|qwen[\d.]*-?vl|gpt-4o|gpt-4\.1|"
    r"gpt-5|claude|grok-[234]|kimi-vl|mistral-small-3|internvl|phi-4-multimodal|molmo)",
    re.I,
)


def init_table() -> None:
    with db.get_conn() as conn:
        conn.executescript(
            """
            CREATE TABLE IF NOT EXISTS attachments (
                id TEXT PRIMARY KEY,
                session_id TEXT,
                name TEXT NOT NULL,
                mime TEXT NOT NULL,
                kind TEXT NOT NULL,
                size INTEGER NOT NULL,
                path TEXT NOT NULL,
                text TEXT NOT NULL DEFAULT '',
                pages INTEGER NOT NULL DEFAULT 0,
                created_at TEXT NOT NULL
            );
            CREATE INDEX IF NOT EXISTS idx_attachments_session ON attachments(session_id);
            """
        )
        cols = {r["name"] for r in conn.execute("PRAGMA table_info(messages)").fetchall()}
        if "attachments" not in cols:
            conn.execute("ALTER TABLE messages ADD COLUMN attachments TEXT NOT NULL DEFAULT '[]'")


def sees_images(model_id: str) -> bool:
    """Best knowledge of whether a model accepts images: a model-lab result, else a name hint."""
    try:
        with db.get_conn() as conn:
            row = conn.execute("SELECT vision FROM model_benchmarks WHERE model_id = ?", (model_id,)).fetchone()
        if row and row["vision"] is not None:
            return bool(row["vision"])
    except Exception:  # table missing on very old databases
        pass
    return bool(_VISION_HINT.search(model_id))


def _kind(name: str, mime: str) -> str:
    low = name.lower()
    if mime in IMAGE_TYPES:
        return "image"
    if mime == "application/pdf" or low.endswith(".pdf"):
        return "pdf"
    if mime.startswith("text/") or any(low.endswith(ext) for ext in TEXT_EXT) or mime in (
        "application/json", "application/xml", "application/x-yaml"
    ):
        return "text"
    return ""


def _pdf_text(data: bytes) -> tuple[str, int]:
    from pypdf import PdfReader

    reader = PdfReader(io.BytesIO(data))
    parts: list[str] = []
    total = 0
    for i, page in enumerate(reader.pages, 1):
        try:
            t = (page.extract_text() or "").strip()
        except Exception:
            t = ""
        if t:
            parts.append(f"[Page {i}]\n{t}")
            total += len(t)
        if total > MAX_TEXT_CHARS:
            break
    return "\n\n".join(parts)[:MAX_TEXT_CHARS], len(reader.pages)


def _decode_text(data: bytes) -> str:
    for enc in ("utf-8-sig", "utf-16", "cp1252"):
        try:
            return data.decode(enc)[:MAX_TEXT_CHARS]
        except UnicodeDecodeError:
            continue
    return data.decode("utf-8", errors="replace")[:MAX_TEXT_CHARS]


def _public(row: dict) -> dict:
    return {k: row[k] for k in ("id", "name", "mime", "kind", "size", "pages", "created_at")} | {
        "chars": len(row.get("text") or "")
    }


def save_upload(name: str, mime: str, raw_b64: str) -> dict:
    name = Path(str(name or "file")).name[:120] or "file"
    mime = str(mime or "").lower().split(";")[0].strip()
    kind = _kind(name, mime)
    if not kind:
        raise HTTPException(status_code=415, detail=f"\"{name}\" is not a supported file. Use images, PDFs or text files.")
    b64 = str(raw_b64 or "")
    if b64.startswith("data:"):
        b64 = b64.split(",", 1)[-1]
    if len(b64) > MAX_BYTES * 4 // 3 + 8:
        raise HTTPException(status_code=413, detail=f"\"{name}\" is larger than {MAX_BYTES // (1024 * 1024)} MB.")
    try:
        data = base64.b64decode(b64, validate=True)
    except (binascii.Error, ValueError):
        raise HTTPException(status_code=400, detail="The file could not be read.") from None
    if not data:
        raise HTTPException(status_code=400, detail=f"\"{name}\" is empty.")
    if len(data) > MAX_BYTES:
        raise HTTPException(status_code=413, detail=f"\"{name}\" is larger than {MAX_BYTES // (1024 * 1024)} MB.")

    text, pages = "", 0
    if kind == "pdf":
        if not data.startswith(b"%PDF"):
            raise HTTPException(status_code=415, detail=f"\"{name}\" does not look like a PDF.")
        try:
            text, pages = _pdf_text(data)
        except Exception:
            log.exception("PDF extraction failed")
            raise HTTPException(status_code=422, detail=f"Couldn't read the text in \"{name}\". Is it password-protected?") from None
        if not text.strip():
            raise HTTPException(status_code=422, detail=f"\"{name}\" has no selectable text (it may be a scan). Attach page images instead.")
    elif kind == "text":
        text = _decode_text(data)
    else:
        sig = {b"\x89PNG": "image/png", b"\xff\xd8\xff": "image/jpeg", b"GIF8": "image/gif", b"RIFF": "image/webp"}
        if not any(data.startswith(k) for k in sig):
            raise HTTPException(status_code=415, detail=f"\"{name}\" is not a valid image.")

    aid = db.new_id()
    ext = IMAGE_TYPES.get(mime) or (".pdf" if kind == "pdf" else ".txt")
    UPLOAD_DIR.mkdir(parents=True, exist_ok=True)
    path = UPLOAD_DIR / f"{aid}{ext}"
    path.write_bytes(data)
    row = {"id": aid, "name": name, "mime": mime or ("application/pdf" if kind == "pdf" else "text/plain"),
           "kind": kind, "size": len(data), "path": path.name, "text": text, "pages": pages, "created_at": db.now_iso()}
    with db.get_conn() as conn:
        conn.execute(
            "INSERT INTO attachments (id, name, mime, kind, size, path, text, pages, created_at) "
            "VALUES (:id, :name, :mime, :kind, :size, :path, :text, :pages, :created_at)", row)
    return _public(row)


def load(ids: list[str]) -> list[dict]:
    """Rows for the given ids, in the given order (unknown ids are an error)."""
    ids = [str(i) for i in ids][:MAX_FILES]
    if not ids:
        return []
    with db.get_conn() as conn:
        rows = {r["id"]: dict(r) for r in conn.execute(
            f"SELECT * FROM attachments WHERE id IN ({','.join('?' * len(ids))})", ids).fetchall()}
    missing = [i for i in ids if i not in rows]
    if missing:
        raise HTTPException(status_code=404, detail="An attachment was not found. Attach the file again.")
    return [rows[i] for i in ids]


def link(rows: list[dict], session_id: str) -> None:
    with db.get_conn() as conn:
        for r in rows:
            conn.execute("UPDATE attachments SET session_id = ? WHERE id = ?", (session_id, r["id"]))


def meta_json(rows: list[dict]) -> str:
    return json.dumps([{"id": r["id"], "name": r["name"], "mime": r["mime"], "kind": r["kind"], "size": r["size"]} for r in rows])


def text_block(rows: list[dict]) -> str:
    """Extracted text of all non-image files, labelled, within the prompt budget."""
    out: list[str] = []
    budget = PROMPT_TEXT_CHARS
    for r in rows:
        if r["kind"] == "image" or not r["text"]:
            continue
        share = max(2000, budget // max(1, sum(1 for x in rows if x["kind"] != "image")))
        body = r["text"][:share]
        cut = len(r["text"]) > len(body)
        pages = f" ({r['pages']} pages)" if r["pages"] else ""
        out.append(f"--- Attached file: {r['name']}{pages} ---\n{body}"
                   + ("\n[…file shortened to fit; ask about a specific part for more]" if cut else ""))
        budget -= len(body)
        if budget <= 0:
            break
    return "\n\n".join(out)


def images(rows: list[dict]) -> list[dict]:
    out = []
    for r in rows:
        if r["kind"] == "image":
            try:
                data = (UPLOAD_DIR / r["path"]).read_bytes()
            except OSError:
                continue
            out.append({"mime": r["mime"], "data": base64.b64encode(data).decode(), "name": r["name"]})
    return out


def purge(session_id: str | None = None, *, orphans_older_than: str | None = None, everything: bool = False) -> int:
    """Delete attachment rows and files: of one session, unsent ones older than a time, or all."""
    with db.get_conn() as conn:
        if everything:
            rows = conn.execute("SELECT id, path FROM attachments").fetchall()
        elif session_id:
            rows = conn.execute("SELECT id, path FROM attachments WHERE session_id = ?", (session_id,)).fetchall()
        elif orphans_older_than:
            rows = conn.execute("SELECT id, path FROM attachments WHERE session_id IS NULL AND created_at < ?",
                                (orphans_older_than,)).fetchall()
        else:
            return 0
        for r in rows:
            conn.execute("DELETE FROM attachments WHERE id = ?", (r["id"],))
    for r in rows:
        try:
            (UPLOAD_DIR / r["path"]).unlink(missing_ok=True)
        except OSError:
            pass
    return len(rows)


def names_line(rows: list[dict]) -> str:
    return "Attached: " + ", ".join(r["name"] for r in rows)


# ── Routes ────────────────────────────────────────────────────────────────

@router.post("/api/attachments")
def upload(body: Any = Depends(json_body)):
    b = body_dict(body)
    return save_upload(b.get("name", ""), b.get("mime", ""), b.get("data", ""))


@router.get("/api/attachments/{aid}")
def download(aid: str):
    with db.get_conn() as conn:
        row = conn.execute("SELECT * FROM attachments WHERE id = ?", (aid,)).fetchone()
    if not row:
        raise HTTPException(status_code=404, detail="Attachment not found.")
    path = (UPLOAD_DIR / row["path"]).resolve()
    if UPLOAD_DIR.resolve() not in path.parents or not path.is_file():
        raise HTTPException(status_code=404, detail="Attachment file is missing.")
    disposition = "inline" if row["kind"] in ("image", "pdf") else "attachment"
    return FileResponse(path, media_type=row["mime"], filename=row["name"], content_disposition_type=disposition)


@router.delete("/api/attachments/{aid}")
def remove(aid: str):
    """Remove an attachment that was uploaded but not sent (the × on a chip)."""
    with db.get_conn() as conn:
        row = conn.execute("SELECT * FROM attachments WHERE id = ? AND session_id IS NULL", (aid,)).fetchone()
        if not row:
            return {"ok": True}
        conn.execute("DELETE FROM attachments WHERE id = ?", (aid,))
    try:
        (UPLOAD_DIR / row["path"]).unlink(missing_ok=True)
    except OSError:
        pass
    return {"ok": True}

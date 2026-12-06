"""Agent configuration routes: AI providers and their key pools, and skills.

Provider keys are write-only from the browser's point of view: they can be
added, relabelled, reordered, tested and removed, but only masked hints are
ever returned.
"""

from __future__ import annotations

import re
import uuid
from typing import Any

from fastapi import APIRouter, Depends, HTTPException

import auth
import db
import keypool
import modelrouter
import providers
from deps import body_dict, json_body

router = APIRouter(dependencies=[Depends(auth.require_auth)])

SKILL_TRIGGERS = ("always", "modes", "keywords")
CHAT_MODES = ("chat", "research", "dump", "plan")


def _provider_exists(pid: str) -> bool:
    return pid in keypool.BUILTIN or keypool.get_custom(pid) is not None


def _models_from(value: Any) -> list[str]:
    if isinstance(value, list):
        return [str(v).strip() for v in value if str(v).strip()]
    return [m.strip() for m in re.split(r"[\n,]", str(value or "")) if m.strip()]


# ── Providers & keys ──────────────────────────────────────────────────────

@router.get("/api/providers")
def get_providers():
    return {**keypool.overview(), "models": providers.list_models()}


@router.post("/api/providers/{pid}/keys")
def add_provider_key(pid: str, body: Any = Depends(json_body)):
    body = body_dict(body)
    secret = str(body.get("key", "")).strip()
    if not _provider_exists(pid):
        raise HTTPException(status_code=404, detail="Provider not found.")
    if len(secret) < 8 or any(c.isspace() for c in secret):
        raise HTTPException(status_code=400, detail="That doesn't look like an API key. Paste the whole key.")
    if secret in keypool.all_secrets():
        raise HTTPException(status_code=409, detail="This key is already saved.")
    return keypool.add_key(pid, secret, str(body.get("label", "")))


@router.patch("/api/providers/keys/{key_id}")
def update_provider_key(key_id: str, body: Any = Depends(json_body)):
    body = body_dict(body)
    if key_id.startswith("env:"):
        if body.get("reset"):
            keypool.reset_env(key_id[4:])
        return {"ok": True}
    label = body.get("label")
    ok = keypool.update_key(
        key_id,
        label=str(label) if label is not None else None,
        reset=bool(body.get("reset")),
        move=max(-1, min(1, int(body.get("move", 0) or 0))),
    )
    if not ok:
        raise HTTPException(status_code=404, detail="Key not found.")
    return {"ok": True}


@router.delete("/api/providers/keys/{key_id}")
def delete_provider_key(key_id: str):
    if key_id.startswith("env:"):
        if not keypool.remove_env_key(key_id[4:]):
            raise HTTPException(status_code=404, detail="Key not found.")
        return {"ok": True}
    if not keypool.delete_key(key_id):
        raise HTTPException(status_code=404, detail="Key not found.")
    return {"ok": True}


@router.post("/api/providers/keys/{key_id}/test")
async def test_provider_key(key_id: str):
    return await providers.test_key(key_id)


@router.post("/api/providers/custom")
def create_custom_provider(body: Any = Depends(json_body)):
    body = body_dict(body)
    name = str(body.get("name", "")).strip()[:60]
    base_url = str(body.get("base_url", "")).strip().rstrip("/")
    if not name:
        raise HTTPException(status_code=400, detail="Give the provider a name.")
    if not re.match(r"^https?://[^\s/]+", base_url):
        raise HTTPException(status_code=400, detail="The base URL must start with http:// or https://.")
    needs_key = bool(body.get("needs_key", True))
    p = keypool.save_custom(None, name, base_url, _models_from(body.get("models")), needs_key)
    key = str(body.get("key", "")).strip()
    if key:
        keypool.add_key(p["id"], key, "Key 1")
    return p


@router.patch("/api/providers/custom/{pid}")
def update_custom_provider(pid: str, body: Any = Depends(json_body)):
    body = body_dict(body)
    p = keypool.get_custom(pid)
    if not p:
        raise HTTPException(status_code=404, detail="Provider not found.")
    base_url = str(body.get("base_url", p["base_url"])).strip().rstrip("/")
    if not re.match(r"^https?://[^\s/]+", base_url):
        raise HTTPException(status_code=400, detail="The base URL must start with http:// or https://.")
    models = _models_from(body["models"]) if "models" in body else p["models"]
    return keypool.save_custom(
        pid,
        str(body.get("name", p["name"])).strip()[:60] or p["name"],
        base_url,
        models,
        bool(body.get("needs_key", p["needs_key"])),
    )


@router.delete("/api/providers/custom/{pid}")
def delete_custom_provider(pid: str):
    if not keypool.delete_custom(pid):
        raise HTTPException(status_code=404, detail="Provider not found.")
    current = db.get_setting("chat_model", "") or ""
    if current.startswith(f"custom:{pid}:"):
        db.set_setting("chat_model", providers.DEFAULT_CHAT_MODEL)
    return {"ok": True}


@router.get("/api/providers/custom/{pid}/models")
async def list_remote_models(pid: str):
    try:
        return {"models": await providers.fetch_models(pid)}
    except RuntimeError as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc


# ── Skills (reusable instructions) ────────────────────────────────────────

def _skill_fields(data: dict, base: dict | None = None) -> dict:
    base = base or {}
    name = str(data.get("name", base.get("name", ""))).strip()[:60]
    instructions = str(data.get("instructions", base.get("instructions", ""))).strip()[:3000]
    if not name or not instructions:
        raise HTTPException(status_code=400, detail="A skill needs a name and instructions.")
    trigger = str(data.get("trigger", base.get("trigger", "always")))
    if trigger not in SKILL_TRIGGERS:
        trigger = "always"
    modes = data.get("modes", base.get("modes", ""))
    modes = ",".join(m for m in (modes if isinstance(modes, list) else str(modes).split(",")) if m.strip() in CHAT_MODES)
    keywords = data.get("keywords", base.get("keywords", ""))
    keywords = ",".join(k.strip()[:40] for k in (keywords if isinstance(keywords, list) else str(keywords).split(",")) if k.strip())[:400]
    if trigger == "modes" and not modes:
        raise HTTPException(status_code=400, detail="Pick at least one conversation type for this skill.")
    if trigger == "keywords" and not keywords:
        raise HTTPException(status_code=400, detail="Add at least one keyword for this skill.")
    return {
        "name": name,
        "instructions": instructions,
        "trigger": trigger,
        "modes": modes,
        "keywords": keywords,
        "enabled": int(bool(data.get("enabled", base.get("enabled", 1)))),
    }


@router.get("/api/skills")
def list_skills():
    with db.get_conn() as conn:
        return [dict(r) for r in conn.execute("SELECT * FROM skills ORDER BY position, created_at").fetchall()]


@router.post("/api/skills")
def create_skill(body: Any = Depends(json_body)):
    f = _skill_fields(body_dict(body))
    sid, now = uuid.uuid4().hex, db.now_iso()
    with db.get_conn() as conn:
        pos = conn.execute("SELECT COALESCE(MAX(position), 0) + 1 FROM skills").fetchone()[0]
        conn.execute(
            "INSERT INTO skills (id, name, instructions, trigger, modes, keywords, enabled, position, created_at, updated_at) "
            "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
            (sid, f["name"], f["instructions"], f["trigger"], f["modes"], f["keywords"], f["enabled"], pos, now, now),
        )
        return dict(conn.execute("SELECT * FROM skills WHERE id = ?", (sid,)).fetchone())


@router.patch("/api/skills/{sid}")
def update_skill(sid: str, body: Any = Depends(json_body)):
    with db.get_conn() as conn:
        row = conn.execute("SELECT * FROM skills WHERE id = ?", (sid,)).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Skill not found.")
        f = _skill_fields(body_dict(body), dict(row))
        conn.execute(
            "UPDATE skills SET name = ?, instructions = ?, trigger = ?, modes = ?, keywords = ?, enabled = ?, "
            "updated_at = ? WHERE id = ?",
            (f["name"], f["instructions"], f["trigger"], f["modes"], f["keywords"], f["enabled"], db.now_iso(), sid),
        )
        return dict(conn.execute("SELECT * FROM skills WHERE id = ?", (sid,)).fetchone())


@router.delete("/api/skills/{sid}")
def delete_skill(sid: str):
    with db.get_conn() as conn:
        if conn.execute("DELETE FROM skills WHERE id = ?", (sid,)).rowcount == 0:
            raise HTTPException(status_code=404, detail="Skill not found.")
    return {"ok": True}


# ── Task routing & token budget ───────────────────────────────────────────

@router.get("/api/router/overview")
def router_overview():
    settings = db.get_all_settings()
    excluded = {m for m in settings.get("excluded_models", "").split(",") if m}
    usable_ids = {m["id"] for m in modelrouter.usable_models(settings, include_excluded=True)}
    models = []
    for m in providers.list_models():
        p = modelrouter.profile(m["id"])
        models.append({
            "id": m["id"], "label": m["label"], "provider_name": m.get("provider_name", m["provider"]),
            "usable": m["id"] in usable_ids, "excluded": m["id"] in excluded,
            "speed": p["speed"], "strength": p["strength"], "vision": p["vision"],
            "recent_calls": modelrouter.load(m["id"]),
        })
    tasks = []
    for tid, (label, desc, tier, max_tokens, optional) in modelrouter.TASKS.items():
        cands, explicit = modelrouter.resolve(tid)
        tasks.append({
            "id": tid, "label": label, "description": desc, "tier": tier, "optional": optional,
            "value": settings.get(f"task_{tid}", "auto"),
            "next_model": cands[0]["label"] if cands else None, "explicit": explicit,
        })
    return {"tasks": tasks, "models": models, "usage": modelrouter.usage_report()}

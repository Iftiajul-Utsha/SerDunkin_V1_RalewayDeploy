"""External provider calls (Nemotron, Gemini chat/Live, ElevenLabs) + MOCK_PROVIDERS."""

from __future__ import annotations

import asyncio
import base64
import json
import os
import time
from typing import Any, AsyncIterator

import httpx

import db
import keypool
import modelrouter

AVAILABLE_MODELS = [
    {
        "id": "nvidia/nemotron-3-nano-omni-30b-a3b-reasoning",
        "label": "Nemotron 3 Nano Omni",
        "provider": "nvidia",
    },
    {
        "id": "nvidia/nemotron-3.5-lightning-30b-a3b",
        "label": "Nemotron 3.5 Lightning",
        "provider": "nvidia",
    },
    {
        "id": "gemini-4-hydrogen",
        "label": "Gemini 4 Hydrogen",
        "provider": "gemini",
    },
    {
        "id": "gemini-4-carbon",
        "label": "Gemini 4 Carbon",
        "provider": "gemini",
    },
    {
        "id": "gemini-4-neon",
        "label": "Gemini 4 Neon",
        "provider": "gemini",
    },
]
DEFAULT_CHAT_MODEL = AVAILABLE_MODELS[0]["id"]
DEFAULT_GEMINI_MODEL = next(model["id"] for model in AVAILABLE_MODELS if model["provider"] == "gemini")
ELEVENLABS_MODEL = "eleven_flash_v2_5"
GEMINI_LIVE_MODEL = "models/gemini-3.8-live"

# Tiny valid MP3 frame (silence) for MOCK_PROVIDERS=1
_MOCK_MP3_BYTES = base64.b64decode(
    "//uQxAAAAAAAAAAAAAAAAAAAAAAAWGluZwAAAA8AAAACAAACcQCA"
    "////////////////////////////////////////////////////"
    "//////////8AAAAATGF2YzU4LjU0AAAAAAAAAAAAAAAAAAAAAAAA"
)


def is_mock() -> bool:
    return os.getenv("MOCK_PROVIDERS", "0").strip() in ("1", "true", "yes")


def _get_keys() -> dict[str, str]:
    return {
        "nvidia": os.getenv("NVIDIA_API_KEY", ""),
        "elevenlabs": os.getenv("ELEVENLABS_API_KEY", ""),
        "gemini": os.getenv("GOOGLE_API_KEY", ""),
    }


def update_env_keys(updates: dict[str, str]) -> list[dict[str, str]]:
    """Safely update provider keys in os.environ and .env without exposing raw values."""
    from pathlib import Path

    key_map = {
        "nvidia": "NVIDIA_API_KEY",
        "elevenlabs": "ELEVENLABS_API_KEY",
        "gemini": "GOOGLE_API_KEY",
        "elevenlabs_voice_id": "ELEVENLABS_VOICE_ID",
    }
    env_path = Path(__file__).parent / ".env"
    existing_lines = env_path.read_text(encoding="utf-8").splitlines() if env_path.is_file() else []

    to_write: dict[str, str] = {}
    for k, val in updates.items():
        env_var = key_map.get(k)
        if not env_var:
            continue
        cleaned = val.strip()
        if cleaned:
            os.environ[env_var] = cleaned
            to_write[env_var] = cleaned
            if env_var == "ELEVENLABS_VOICE_ID":
                db.set_setting("elevenlabs_voice_id", cleaned)

    if to_write:
        new_lines: list[str] = []
        seen: set[str] = set()
        for line in existing_lines:
            stripped = line.strip()
            if not stripped or stripped.startswith("#") or "=" not in line:
                new_lines.append(line)
                continue
            var_name = line.split("=", 1)[0].strip()
            if var_name in to_write:
                new_lines.append(f"{var_name}={to_write[var_name]}")
                seen.add(var_name)
            else:
                new_lines.append(line)
        for var_name, val in to_write.items():
            if var_name not in seen:
                new_lines.append(f"{var_name}={val}")
        env_path.write_text("\n".join(new_lines) + "\n", encoding="utf-8")

    return connections_status()


def sanitize(text: str) -> str:
    """Strip every known API key (env and saved) from error strings."""
    for val in keypool.all_secrets():
        text = text.replace(val, keypool.mask(val))
    return text


def _map_http_error(status: int | None, raw: str, provider: str) -> str:
    raw = sanitize(raw)[:400]
    if provider == "Gemini" and status == 400 and "API_KEY_INVALID" in raw:
        return "Gemini rejected the API key. Replace it in Settings → AI providers, then test it again."
    if provider == "NVIDIA" and status == 401 and "Invalid JWT serialization" in raw:
        return "NVIDIA rejected the key. Use a hosted inference key from NVIDIA Build, then test it again."
    if status in (401, 403):
        return f"{provider}: key invalid or lacks permission. {raw}"
    if status == 402:
        return f"{provider}: plan or credits issue. {raw}"
    if status == 429:
        return f"{provider}: rate limited or out of quota. {raw}"
    return f"{provider}: {raw}"


def connections_status() -> list[dict[str, str]]:
    """Legacy summary used by GET /api/connections: one row per built-in provider."""
    out = []
    for provider in ("nvidia", "elevenlabs", "gemini"):
        if provider == "elevenlabs":
            val = _get_keys()["elevenlabs"]
            out.append({"provider": provider, "status": "loaded" if val else "missing",
                        "masked": keypool.mask(val) if val else ""})
            continue
        refs = keypool.all_refs(provider)
        out.append({
            "provider": provider,
            "status": "loaded" if refs else "missing",
            "masked": f"{len(refs)} key{'s' if len(refs) != 1 else ''}" if refs else "",
        })
    return out


# ── Model registry ────────────────────────────────────────────────────────

NVIDIA_BASE_URL = "https://integrate.api.nvidia.com/v1"
GEMINI_BASE_URL = "https://generativelanguage.googleapis.com/v1beta"


def list_models(include_disabled: bool = False) -> list[dict[str, str]]:
    """Built-in models plus every model of every custom provider (minus models the model lab hid)."""
    import attachments

    hidden = set() if include_disabled else {x for x in (db.get_setting("disabled_models", "") or "").split(",") if x}
    models = [{**m, "provider_name": keypool.BUILTIN[m["provider"]]["name"]} for m in AVAILABLE_MODELS if m["id"] not in hidden]
    for p in keypool.list_custom():
        for name in p["models"]:
            models.append({
                "id": f"custom:{p['id']}:{name}",
                "label": name.split("/")[-1],
                "provider": "custom",
                "provider_id": p["id"],
                "provider_name": p["name"],
            })
    for m in models:
        m["vision"] = attachments.sees_images(m["id"])
    return models


def get_chat_model(model_id: str | None = None) -> dict[str, str]:
    """Resolve a model id to {id, model, provider, pool, label, base_url, ...}."""
    selected_id = model_id or DEFAULT_CHAT_MODEL
    for model in AVAILABLE_MODELS:
        if model["id"] == selected_id:
            base = GEMINI_BASE_URL if model["provider"] == "gemini" else NVIDIA_BASE_URL
            return {**model, "model": model["id"], "pool": model["provider"], "base_url": base,
                    "provider_name": "Gemini" if model["provider"] == "gemini" else "NVIDIA"}
    if selected_id.startswith("custom:"):
        _, pid, name = (selected_id.split(":", 2) + ["", ""])[:3]
        p = keypool.get_custom(pid)
        if p and name in p["models"]:
            return {"id": selected_id, "model": name, "label": name, "provider": "custom", "pool": pid,
                    "base_url": p["base_url"], "provider_name": p["name"], "provider_id": pid}
    raise ValueError(f"Unsupported chat model: {selected_id}")


def _usage_name(model: dict) -> str:
    return model["provider"] if model["provider"] != "custom" else model["provider_name"].lower()[:40]


def _build_request(model: dict, ref: keypool.KeyRef, messages: list[dict[str, str]], *, stream: bool,
                   max_tokens: int, temperature: float, thinking: bool = False):
    """Return (url, params, headers, payload) for one call with one key."""
    if model["provider"] == "gemini":
        system_text = "\n\n".join(m["content"] for m in messages if m["role"] == "system")
        payload: dict[str, Any] = {
            "contents": [
                {"role": "model" if m["role"] == "assistant" else "user",
                 "parts": [{"text": m["content"]}] + [
                     {"inline_data": {"mime_type": img["mime"], "data": img["data"]}} for img in m.get("images") or []
                 ]}
                for m in messages
                if m["role"] in ("user", "assistant")
            ],
            # Gemini's internal "thinking" tokens count toward this cap, so a small limit can
            # leave no room for visible text. Keep a floor.
            "generationConfig": {"maxOutputTokens": max(max_tokens, 1024), "temperature": temperature, "topP": 0.95},
        }
        if system_text:
            payload["systemInstruction"] = {"parts": [{"text": system_text}]}
        action = "streamGenerateContent" if stream else "generateContent"
        url = f"{model['base_url']}/models/{model['model']}:{action}"
        params = {"alt": "sse"} if stream else None
        headers = {"x-goog-api-key": ref.secret, "Content-Type": "application/json"}
        return url, params, headers, payload

    def _oa(m: dict) -> dict:
        if not m.get("images"):
            return {"role": m["role"], "content": m["content"]}
        return {"role": m["role"], "content": [{"type": "text", "text": m["content"]}] + [
            {"type": "image_url", "image_url": {"url": f"data:{img['mime']};base64,{img['data']}"}} for img in m["images"]
        ]}

    payload = {
        "model": model["model"],
        "messages": [_oa(m) for m in messages],
        "stream": stream,
        "max_tokens": max_tokens,
        "temperature": temperature,
        "top_p": 0.95,
    }
    if model["provider"] == "nvidia":
        payload["chat_template_kwargs"] = {"enable_thinking": bool(thinking)}
    headers = {"Content-Type": "application/json"}
    if ref.secret:
        headers["Authorization"] = f"Bearer {ref.secret}"
    return f"{model['base_url'].rstrip('/')}/chat/completions", None, headers, payload


async def _parse_stream(resp: httpx.Response, model: dict) -> AsyncIterator[dict[str, Any]]:
    gemini = model["provider"] == "gemini"
    async for line in resp.aiter_lines():
        if not line.startswith("data:"):
            continue
        data = line[5:].strip()
        if not data or data == "[DONE]":
            continue
        try:
            chunk = json.loads(data)
        except json.JSONDecodeError:
            continue
        if gemini:
            for cand in chunk.get("candidates", []):
                for part in cand.get("content", {}).get("parts", []):
                    if part.get("text"):
                        yield {"type": "reasoning" if part.get("thought") else "token", "text": part["text"]}
        else:
            delta = (chunk.get("choices") or [{}])[0].get("delta", {}) or {}
            reasoning = delta.get("reasoning_content") or delta.get("reasoning")
            if reasoning:
                yield {"type": "reasoning", "text": reasoning}
            if delta.get("content"):
                yield {"type": "token", "text": delta["content"]}


def _extract_text(model: dict, data: dict) -> str:
    if model["provider"] == "gemini":
        return "".join(
            part.get("text", "")
            for cand in data.get("candidates", [])[:1]
            for part in cand.get("content", {}).get("parts", [])
            if not part.get("thought")
        ).strip()
    msg = (data.get("choices") or [{}])[0].get("message", {}) or {}
    return (msg.get("content") or "").strip()


def _mock_reply(messages: list[dict[str, str]]) -> str:
    sys_msg = next((m["content"] for m in messages if m["role"] == "system"), "")
    user_msg = next((m["content"] for m in reversed(messages) if m["role"] == "user"), "")
    if "favorite color" in user_msg.lower() and "teal" in sys_msg.lower():
        return "Your favorite color is teal."
    return f"[MOCK] Received: {user_msg[:120]}" + (f" (context chars={len(sys_msg)})" if sys_msg else "")


# ── Streaming chat with key failover ──────────────────────────────────────

async def _stream_one(
    messages: list[dict[str, str]],
    thinking: bool,
    session_id: str | None,
    kind: str,
    model_id: str | None,
    task: str,
) -> AsyncIterator[dict[str, Any]]:
    """
    Stream one reply from one specific model. Yields events:
      {"type": "token" | "reasoning", "text": "..."}
      {"type": "notice", "message": "..."}   (switched to another key)
      {"type": "metrics", "first_token_ms": ..., "total_ms": ...}
      {"type": "error", "code": ..., "message": ...}
    """
    t0 = time.perf_counter()
    model = get_chat_model(model_id)
    usage, label = _usage_name(model), model["provider_name"]
    out_chars = 0
    yield {"type": "model", "id": model["id"], "label": model["label"], "provider": model["provider_name"]}

    if is_mock():
        if thinking:
            yield {"type": "reasoning", "text": "Mock reasoning: checking context and formulating reply."}
        first_ms = (time.perf_counter() - t0) * 1000
        reply = _mock_reply(messages)
        for word in reply.split(" "):
            yield {"type": "token", "text": word + " "}
            await asyncio.sleep(0.005)
        total_ms = (time.perf_counter() - t0) * 1000
        db.log_usage(usage, kind, True, 200, first_ms, total_ms, 1, "requests", session_id)
        modelrouter.record(model["id"], task, modelrouter.msg_chars(messages), len(reply))
        yield {"type": "metrics", "first_token_ms": round(first_ms, 1), "total_ms": round(total_ms, 1)}
        return

    refs = keypool.candidates(model["pool"])
    if not refs:
        db.log_usage(usage, kind, False, None, None, None, 1, "requests", session_id)
        yield {"type": "error", "code": "no_key", "message": keypool.unavailable_message(model["pool"])}
        return

    last_error = ""
    for i, ref in enumerate(refs):
        url, params, headers, payload = _build_request(
            model, ref, messages, stream=True, max_tokens=modelrouter.limit_for(task, 1536), temperature=0.6, thinking=thinking
        )
        first_ms: float | None = None
        try:
            async with httpx.AsyncClient(timeout=60) as client:
                async with client.stream("POST", url, params=params, headers=headers, json=payload) as resp:
                    if resp.status_code != 200:
                        raw = (await resp.aread()).decode(errors="replace")
                        total_ms = (time.perf_counter() - t0) * 1000
                        db.log_usage(usage, kind, False, resp.status_code, None, total_ms, 1, "requests", session_id)
                        last_error = _map_http_error(resp.status_code, raw, label)
                        if keypool.is_rotatable(resp.status_code, raw):
                            keypool.mark_failure(ref, resp.status_code, sanitize(raw))
                            if i + 1 < len(refs):
                                yield {"type": "notice", "message": (
                                    f"{label} key \"{ref.label}\" is {keypool.reason_text(resp.status_code, raw)}. "
                                    f"Switched to \"{refs[i + 1].label}\"."
                                )}
                            continue
                        yield {"type": "error", "code": str(resp.status_code), "message": last_error}
                        return
                    async for ev in _parse_stream(resp, model):
                        if first_ms is None:
                            first_ms = (time.perf_counter() - t0) * 1000
                        if ev["type"] == "token":
                            out_chars += len(ev["text"])
                        yield ev
        except httpx.TimeoutException:
            total_ms = (time.perf_counter() - t0) * 1000
            db.log_usage(usage, kind, False, 504, None, total_ms, 1, "requests", session_id)
            yield {"type": "error", "code": "timeout", "message": f"{label}: no response within 60 s."}
            return
        except Exception as e:  # network errors, bad base URL, etc.
            total_ms = (time.perf_counter() - t0) * 1000
            db.log_usage(usage, kind, False, None, None, total_ms, 1, "requests", session_id)
            yield {"type": "error", "code": "error", "message": _map_http_error(None, str(e), label)}
            return

        total_ms = (time.perf_counter() - t0) * 1000
        if first_ms is None:
            db.log_usage(usage, kind, False, 502, None, total_ms, 1, "requests", session_id)
            yield {"type": "error", "code": "empty_response", "message": f"{label} returned no text for this reply."}
            return
        keypool.mark_success(ref)
        db.log_usage(usage, kind, True, 200, first_ms, total_ms, 1, "requests", session_id)
        modelrouter.record(model["id"], task, modelrouter.msg_chars(messages), out_chars)
        yield {"type": "metrics", "first_token_ms": round(first_ms, 1), "total_ms": round(total_ms, 1)}
        return

    yield {"type": "error", "code": "keys_exhausted",
           "message": f"Every {label} key failed. Last error: {last_error}"}


async def stream_chat(
    messages: list[dict[str, str]],
    thinking: bool = False,
    session_id: str | None = None,
    kind: str = "chat",
    model_id: str | None = None,
    task: str = "chat",
    needs_vision: bool = False,
) -> AsyncIterator[dict[str, Any]]:
    """Stream a reply. `model_id` may be a model, "auto" or "auto:<task>".

    With "auto", the router picks the best-suited, least-loaded model and, if that model
    fails before producing any text, moves on to the next suitable one (with a notice).
    A specific model is never swapped for another.
    """
    if model_id and model_id.split(":", 1)[0] == "auto" and not model_id.startswith("custom:"):
        if ":" in model_id:
            task = model_id.split(":", 1)[1]
        try:
            modelrouter.check_budget(task)
        except RuntimeError as exc:
            yield {"type": "error", "code": "budget", "message": str(exc)}
            return
        cands, _ = modelrouter.resolve(task) if task in modelrouter.TASKS else ([], False)
        if needs_vision:
            import attachments

            cands = [m for m in cands if attachments.sees_images(m["id"])]
            if not cands:
                yield {"type": "error", "code": "no_vision", "message": (
                    "None of your available models can read images. Add a vision model (for example a Gemini "
                    "model, or one with \"vl\" in its name) in Settings → AI providers.")}
                return
            yield {"type": "error", "code": "no_model", "message": "No model with a working key is available. Add a key in Settings → AI providers."}
            return
        for i, m in enumerate(cands):
            modelrouter.note_use(m["id"], task)
            failed: dict[str, Any] | None = None
            got_text = False
            async for ev in _stream_one(messages, thinking, session_id, kind, m["id"], task):
                if ev["type"] == "error" and not got_text and i + 1 < len(cands):
                    failed = ev
                    break
                if ev["type"] in ("token", "reasoning"):
                    got_text = True
                yield ev
            if failed is None:
                return
            yield {"type": "notice", "message": f"{m['label']} was unavailable. Trying {cands[i + 1]['label']} instead."}
        return
    try:
        modelrouter.check_budget(task)
    except RuntimeError as exc:
        yield {"type": "error", "code": "budget", "message": str(exc)}
        return
    modelrouter.note_use(model_id or DEFAULT_CHAT_MODEL, task)
    async for ev in _stream_one(messages, thinking, session_id, kind, model_id, task):
        yield ev


# ── One-shot calls (background jobs, tests) with key failover ─────────────

_MOCK_ONE_SHOT = {
    "extract": "[]",
    "summary": "Mock summary of earlier conversation turns.",
    "note": json.dumps({"title": "Mock note", "tags": ["idea"], "tidy": "- Mock organized note"}),
    "research_report": ("## In short\nMock research summary.\n\n## Key findings\n- Mock finding\n\n"
                        "## Open questions\n- Mock question\n\n## Next steps\n- Mock step"),
    "session_memory": "## Overview\nMock session memory.\n\n## Key points\n- Mock point",
    "profile": "Mock profile summary of what the assistant knows about you.",
    "health": "provider ready.",
}


async def _one_shot(model: dict, ref: keypool.KeyRef, messages: list[dict[str, str]],
                    max_tokens: int, temperature: float = 0.4) -> tuple[int | None, str, str]:
    """One non-streaming call with one key: (http status or None, text, raw error)."""
    url, params, headers, payload = _build_request(
        model, ref, messages, stream=False, max_tokens=max_tokens, temperature=temperature
    )
    try:
        async with httpx.AsyncClient(timeout=60) as client:
            resp = await client.post(url, params=params, headers=headers, json=payload)
    except Exception as e:
        return None, "", str(e)
    if resp.status_code != 200:
        return resp.status_code, "", resp.text
    try:
        return 200, _extract_text(model, resp.json()), ""
    except ValueError:
        return 502, "", "Provider returned a response that is not JSON."


async def _complete_model(
    messages: list[dict[str, str]],
    kind: str,
    session_id: str | None,
    max_tokens: int,
    model_id: str | None,
    task: str | None = None,
) -> str:
    """One non-streaming call on one specific model, trying each of its provider's keys."""
    if not model_id or model_id == "auto":
        model_id = db.get_setting("chat_model", DEFAULT_CHAT_MODEL) or DEFAULT_CHAT_MODEL
        if model_id == "auto":
            model_id = DEFAULT_CHAT_MODEL
    try:
        model = get_chat_model(model_id)
    except ValueError:
        model = get_chat_model(DEFAULT_CHAT_MODEL)
    usage, label = _usage_name(model), model["provider_name"]
    t0 = time.perf_counter()

    if is_mock():
        total_ms = (time.perf_counter() - t0) * 1000
        db.log_usage(usage, kind, True, 200, total_ms, total_ms, 1, "requests", session_id)
        if kind == "plan":
            user_text = next((m["content"] for m in reversed(messages) if m["role"] == "user"), "")
            title = user_text.split("\n")[-1][:60] or "Mock event"
            out = json.dumps({
                "reply": f"[MOCK] Added \"{title}\" to your calendar.",
                "actions": [{"op": "create", "title": title, "start": time.strftime("%Y-%m-%d"),
                             "all_day": True, "category": "task"}],
            })
            if task:
                modelrouter.record(model["id"], task, modelrouter.msg_chars(messages), len(out))
            return out
        out = _MOCK_ONE_SHOT.get(kind, "Mock digest report generated.")
        if task:
            modelrouter.record(model["id"], task, modelrouter.msg_chars(messages), len(out))
        return out

    refs = keypool.candidates(model["pool"])
    if not refs:
        db.log_usage(usage, kind, False, None, None, None, 1, "requests", session_id)
        raise RuntimeError(keypool.unavailable_message(model["pool"]))

    last_error = ""
    for ref in refs:
        status, text, raw = await _one_shot(model, ref, messages, max_tokens)
        # Provider overloads (500/502/503/504) are usually momentary: retry the same key
        # a couple of times with a short pause before treating it as a failure.
        for delay in (1.5, 3.0):
            if status not in (500, 502, 503, 504):
                break
            await asyncio.sleep(delay)
            status, text, raw = await _one_shot(model, ref, messages, max_tokens)
        total_ms = (time.perf_counter() - t0) * 1000
        if status == 200 and text:
            keypool.mark_success(ref)
            db.log_usage(usage, kind, True, 200, total_ms, total_ms, 1, "requests", session_id)
            if task:
                modelrouter.record(model["id"], task, modelrouter.msg_chars(messages), len(text))
            return text
        db.log_usage(usage, kind, False, status or 502, total_ms, total_ms, 1, "requests", session_id)
        last_error = _map_http_error(status, raw, label) if raw else f"{label} returned no text for this {kind} request."
        if status is not None and keypool.is_rotatable(status, raw):
            keypool.mark_failure(ref, status, sanitize(raw))
            continue
        break
    raise RuntimeError(last_error)


async def complete_once(
    messages: list[dict[str, str]],
    kind: str,
    session_id: str | None = None,
    max_tokens: int = 512,
    model_id: str | None = None,
) -> str:
    """Non-streaming call for background jobs (summaries, reports, plans, deep-research steps).

    With no `model_id` the router chooses by task (see modelrouter): the user's choice for
    that task, or "auto" = best-suited and least-loaded model with fallback to the next
    suitable one. An explicit model, or an explicit per-task choice, is never swapped.
    Kinds without a task (e.g. "health") use the default model and are not counted.
    Raises RuntimeError when nothing works or the daily token limit blocks the task.
    """
    task = modelrouter.KIND_TO_TASK.get(kind)
    if model_id or task is None:
        return await _complete_model(messages, kind, session_id, max_tokens, model_id, task)
    modelrouter.check_budget(task)
    cands, explicit = modelrouter.resolve(task)
    if not cands:
        raise RuntimeError("No model with a working key is available. Add a key in Settings → AI providers.")
    max_tokens = modelrouter.limit_for(task, max_tokens)
    last: RuntimeError | None = None
    for m in cands:
        modelrouter.note_use(m["id"], task)
        try:
            return await _complete_model(messages, kind, session_id, max_tokens, m["id"], task)
        except RuntimeError as exc:
            last = exc
            if explicit:
                break
    raise last or RuntimeError("No model answered.")


async def test_key(key_id: str) -> dict[str, Any]:
    """Send a tiny prompt with one specific key and record the outcome."""
    ref = keypool.find_ref(key_id)
    if not ref:
        return {"ok": False, "error": "Key not found."}
    if ref.provider == "gemini":
        model = get_chat_model(DEFAULT_GEMINI_MODEL)
    elif ref.provider == "nvidia":
        model = get_chat_model(DEFAULT_CHAT_MODEL)
    else:
        p = keypool.get_custom(ref.provider)
        if not p or not p["models"]:
            return {"ok": False, "error": "Add at least one model to this provider first."}
        model = get_chat_model(f"custom:{p['id']}:{p['models'][0]}")
    t0 = time.perf_counter()
    if is_mock():
        keypool.mark_success(ref)
        return {"ok": True, "ms": 1.0, "preview": "[MOCK] provider ready.", "error": None}
    status, text, raw = await _one_shot(
        model, ref, [{"role": "user", "content": "Reply with exactly: provider ready."}], 64, 0.1
    )
    ms = round((time.perf_counter() - t0) * 1000, 1)
    db.log_usage(_usage_name(model), "health", status == 200, status, ms, ms, 1, "requests", None)
    if status == 200:
        keypool.mark_success(ref)
        return {"ok": True, "ms": ms, "preview": (text or "(empty reply)")[:200], "error": None}
    if status is not None and keypool.is_rotatable(status, raw):
        keypool.mark_failure(ref, status, sanitize(raw))
    return {"ok": False, "ms": ms, "preview": None, "error": _map_http_error(status, raw, model["provider_name"])}


async def fetch_models(pid: str) -> list[str]:
    """List model ids from a custom provider's OpenAI-compatible /models endpoint."""
    p = keypool.get_custom(pid)
    if not p:
        raise RuntimeError("Provider not found.")
    refs = keypool.all_refs(pid)
    headers = {"Authorization": f"Bearer {refs[0].secret}"} if refs and refs[0].secret else {}
    try:
        async with httpx.AsyncClient(timeout=20) as client:
            resp = await client.get(f"{p['base_url'].rstrip('/')}/models", headers=headers)
    except Exception as e:
        raise RuntimeError(f"Could not reach {p['name']}: {sanitize(str(e))}") from e
    if resp.status_code != 200:
        raise RuntimeError(_map_http_error(resp.status_code, resp.text, p["name"]))
    data = resp.json()
    items = data.get("data", data if isinstance(data, list) else [])
    return sorted({str(m.get("id")) for m in items if isinstance(m, dict) and m.get("id")})


# ── ElevenLabs TTS ────────────────────────────────────────────────────────

async def synthesize_speech(
    text: str,
    voice_id: str | None = None,
    session_id: str | None = None,
    kind: str = "speak",
) -> tuple[bytes, float, float]:
    """Return (mp3_bytes, first_byte_ms, total_ms)."""
    t0 = time.perf_counter()
    vid = voice_id or db.get_setting("elevenlabs_voice_id") or "pNInz6obpgDQGcFmaJgB"
    chars = len(text)

    if is_mock():
        await asyncio.sleep(0.01)
        ms = (time.perf_counter() - t0) * 1000
        db.log_usage("elevenlabs", kind, True, 200, ms, ms, chars, "chars", session_id)
        return _MOCK_MP3_BYTES, round(ms, 1), round(ms, 1)

    key = _get_keys()["elevenlabs"]
    if not key:
        db.log_usage("elevenlabs", kind, False, None, None, None, chars, "chars", session_id)
        raise RuntimeError("ELEVENLABS_API_KEY is not set in .env")

    url = f"https://api.elevenlabs.io/v1/text-to-speech/{vid}/stream?output_format=mp3_44100_128"
    first_ms: float | None = None
    chunks: list[bytes] = []
    async with httpx.AsyncClient(timeout=60) as client:
        async with client.stream(
            "POST",
            url,
            headers={"xi-api-key": key, "Content-Type": "application/json"},
            json={"text": text, "model_id": ELEVENLABS_MODEL},
        ) as resp:
            if resp.status_code != 200:
                raw = (await resp.aread()).decode(errors="replace")
                total_ms = (time.perf_counter() - t0) * 1000
                db.log_usage("elevenlabs", kind, False, resp.status_code, None, total_ms, chars, "chars", session_id)
                raise RuntimeError(_map_http_error(resp.status_code, raw, "ElevenLabs"))
            async for chunk in resp.aiter_bytes():
                if first_ms is None:
                    first_ms = (time.perf_counter() - t0) * 1000
                chunks.append(chunk)

    total_ms = (time.perf_counter() - t0) * 1000
    db.log_usage("elevenlabs", kind, True, 200, first_ms or total_ms, total_ms, chars, "chars", session_id)
    return b"".join(chunks), round(first_ms or total_ms, 1), round(total_ms, 1)


# ── Health checks ─────────────────────────────────────────────────────────

async def _check_chat_provider(pid: str, text: str) -> dict[str, Any]:
    """Check a built-in chat provider through the same key-failover path as chat."""
    model_id = DEFAULT_GEMINI_MODEL if pid == "gemini" else DEFAULT_CHAT_MODEL
    t0 = time.perf_counter()
    result: dict[str, Any] = {"provider": pid, "audioBase64": None, "audioMime": None}
    try:
        reply = await complete_once(
            [{"role": "user", "content": text or "Reply with exactly: pong"}],
            kind="health", model_id=model_id, max_tokens=128,
        )
        ms = round((time.perf_counter() - t0) * 1000, 1)
        preview = ("[MOCK] " if is_mock() else "") + reply[:500]
        return {**result, "ok": True, "httpStatus": 200, "firstByteMs": ms, "totalMs": ms,
                "preview": preview, "error": None}
    except RuntimeError as e:
        ms = round((time.perf_counter() - t0) * 1000, 1)
        return {**result, "ok": False, "httpStatus": None, "firstByteMs": None, "totalMs": ms,
                "preview": None, "error": sanitize(str(e))}


async def health_check_elevenlabs(text: str) -> dict[str, Any]:
    try:
        audio, fb, tot = await synthesize_speech(text, kind="health")
        return {
            "provider": "elevenlabs", "ok": True, "httpStatus": 200, "firstByteMs": fb, "totalMs": tot,
            "preview": f"Audio: {len(audio):,} bytes MP3", "error": None,
            "audioBase64": base64.b64encode(audio).decode(), "audioMime": "audio/mpeg",
        }
    except Exception as e:
        return {
            "provider": "elevenlabs", "ok": False, "httpStatus": None, "firstByteMs": None, "totalMs": None,
            "preview": None, "error": sanitize(str(e)), "audioBase64": None, "audioMime": None,
        }


async def run_all_health_checks(text: str) -> list[dict[str, Any]]:
    return list(await asyncio.gather(_check_chat_provider("gemini", text), _check_chat_provider("nvidia", text)))

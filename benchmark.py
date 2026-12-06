"""Model lab: test every configured model and voice service with real calls.

For each chat model it measures
  - speed        time to first token (streamed) and end-to-end tokens per second
  - intelligence 8 short questions with checkable answers (arithmetic, logic, trick question,
                 word problem, code reading, letter counting, sequence, strict JSON)
  - vision       whether it can read a small generated picture
  - limits       rate-limit headers the provider sends back, quota details inside 429 errors,
                 context window and max output from the provider's model list, OpenRouter key
                 info, plus the provider's published free-tier rules
Voice: Gemini Live (connect, time to first audio) and ElevenLabs (time to first audio,
characters used and left this month).

It is a quick probe (a few dozen calls), not a full benchmark: treat scores as a ranking
aid. Calls run one at a time per provider with gaps that respect free-tier rate limits, and
providers run in parallel. Results are kept in the `model_benchmarks` table.
"""

from __future__ import annotations

import asyncio
import base64
import json
import logging
import re
import struct
import time
import zlib
from typing import Any
from urllib.parse import urlparse

import httpx
from fastapi import APIRouter, Depends, HTTPException

import auth
import db
import keypool
import providers
from deps import body_dict, json_body, parse_json_value

log = logging.getLogger("serdunkin.lab")
router = APIRouter(dependencies=[Depends(auth.require_auth)])

TIMEOUT = 45
STATE: dict[str, Any] = {"running": False, "done": 0, "total": 0, "current": "", "started_at": None, "finished_at": None}
_TASKS: set[asyncio.Task] = set()

# Seconds between calls per provider, to stay inside free-tier per-minute limits.
GAP = {"gemini": 4.5, "nvidia": 1.6}
GAP_BY_HOST = {"openrouter.ai": 3.2, "api.groq.com": 2.1, "api.cerebras.ai": 2.1, "api.mistral.ai": 1.2}

QUESTIONS: list[dict[str, Any]] = [
    {"id": "arith", "skill": "Arithmetic", "q": "What is 17 * 23 + 9? Answer with just the number.", "num": 400},
    {"id": "logic", "skill": "Logic", "q": "All bloops are razzies and all razzies are lazzies. Are all bloops definitely lazzies? Answer only yes or no.", "word": "yes"},
    {"id": "trick", "skill": "Trick question", "q": "A bat and a ball cost $1.10 in total. The bat costs $1.00 more than the ball. How many cents does the ball cost? Answer with just the number.", "num": 5},
    {"id": "word", "skill": "Word problem", "q": "Sarah has 3 times as many apples as Tom. Together they have 24 apples. How many apples does Sarah have? Answer with just the number.", "num": 18},
    {"id": "code", "skill": "Code reading", "q": "What does this Python print?\nprint(sum(i * i for i in range(4)))\nAnswer with just the output.", "num": 14},
    {"id": "letters", "skill": "Attention to detail", "q": "How many times does the letter r appear in the word strawberry? Answer with just the number.", "num": 3},
    {"id": "sequence", "skill": "Pattern", "q": "What comes next: 2, 6, 12, 20, 30, ? Answer with just the number.", "num": 42},
    {"id": "json", "skill": "Following format", "q": 'Give the capital of Japan as JSON exactly like {"city": "...", "country": "..."} and nothing else.', "json_city": "tokyo"},
]

PUBLISHED = {
    "openrouter.ai": "Free (:free) models: about 20 requests/minute and 50 requests/day in total across all free models; "
                     "1,000/day once the account has bought at least 10 credits. Busy free models can also return 429 at peak times.",
    "integrate.api.nvidia.com": "NVIDIA Build (free trial credits): about 40 requests/minute per key. Usage draws on the key's credits.",
    "generativelanguage.googleapis.com": "Gemini free tier: each model has its own requests/minute, tokens/minute and requests/day "
                                         "limits (see Google AI Studio → Rate limits). A 429 reply names the exact quota.",
    "api.groq.com": "Groq free tier: per-model requests and tokens per minute/day, reported in the response headers.",
    "api.cerebras.ai": "Cerebras free tier: per-model requests and tokens per minute/hour/day, reported in the response headers.",
    "api.mistral.ai": "Mistral free (Experiment) plan: about 1 request/second and a monthly token cap.",
    "api.together.xyz": "Together: limits depend on the account tier.",
}


# ── Small helpers ─────────────────────────────────────────────────────────

def _png_red(size: int = 32) -> str:
    """A solid red square, base64 PNG, used for the vision test."""
    row = b"\x00" + b"\xe0\x1b\x1b" * size
    def chunk(t: bytes, d: bytes) -> bytes:
        return struct.pack(">I", len(d)) + t + d + struct.pack(">I", zlib.crc32(t + d) & 0xFFFFFFFF)
    png = (b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", size, size, 8, 2, 0, 0, 0))
           + chunk(b"IDAT", zlib.compress(row * size)) + chunk(b"IEND", b""))
    return base64.b64encode(png).decode()


def _clean(text: str) -> str:
    text = re.sub(r"<think>.*?</think>", "", text or "", flags=re.S | re.I)
    return text.strip()


def grade(q: dict, answer: str) -> bool:
    a = _clean(answer).lower()
    if not a:
        return False
    if "num" in q:
        nums = re.findall(r"-?\d+(?:\.\d+)?", a.replace(",", ""))
        return bool(nums) and float(nums[-1]) == float(q["num"])
    if "word" in q:
        first = re.findall(r"[a-z]+", a)
        return bool(first) and first[0] == q["word"]
    if "json_city" in q:
        data = parse_json_value(a, dict)
        return isinstance(data, dict) and str(data.get("city", "")).strip().lower() == q["json_city"]
    return False


def _gap(model: dict) -> float:
    if model["provider"] in GAP:
        return GAP[model["provider"]]
    host = urlparse(model.get("base_url", "")).hostname or ""
    return GAP_BY_HOST.get(host, 1.0)


def _limit_headers(headers: httpx.Headers) -> dict[str, str]:
    keep = {}
    for k, v in headers.items():
        lk = k.lower()
        if "ratelimit" in lk or lk in ("retry-after", "x-request-limit", "x-tokens-limit"):
            keep[lk] = v[:80]
    return keep


def _quota_from_error(raw: str) -> list[dict]:
    """Gemini (and some others) explain which quota was hit inside the 429 body."""
    out = []
    try:
        data = json.loads(raw)
    except ValueError:
        return out
    for d in ((data.get("error") or {}).get("details") or []) if isinstance(data, dict) else []:
        for v in d.get("violations") or []:
            if isinstance(v, dict) and (v.get("quotaMetric") or v.get("quotaId")):
                out.append({"metric": str(v.get("quotaMetric", ""))[:120], "id": str(v.get("quotaId", ""))[:120],
                            "value": str(v.get("quotaValue", ""))})
    return out


def _usage_tokens(model: dict, data: dict) -> int | None:
    if model["provider"] == "gemini":
        meta = data.get("usageMetadata") or {}
        return meta.get("candidatesTokenCount")
    return (data.get("usage") or {}).get("completion_tokens")


class CallError(Exception):
    def __init__(self, status: int | None, message: str, raw: str = ""):
        super().__init__(message)
        self.status, self.raw = status, raw


async def _call(model: dict, messages: list[dict], max_tokens: int, limits: dict, stream: bool = False) -> dict:
    """One call with the first key of the model's provider that is not rejected."""
    refs = keypool.candidates(model["pool"])
    if not refs:
        raise CallError(None, keypool.unavailable_message(model["pool"]))
    last: CallError | None = None
    for ref in refs:
        url, params, headers, payload = providers._build_request(
            model, ref, messages, stream=stream, max_tokens=max_tokens, temperature=0.0)
        t0 = time.perf_counter()
        try:
            async with httpx.AsyncClient(timeout=TIMEOUT) as client:
                if stream:
                    async with client.stream("POST", url, params=params, headers=headers, json=payload) as resp:
                        limits.setdefault("headers", {}).update(_limit_headers(resp.headers))
                        if resp.status_code != 200:
                            raw = (await resp.aread()).decode(errors="replace")
                            raise CallError(resp.status_code, providers._map_http_error(resp.status_code, raw, model["provider_name"]), raw)
                        first = None
                        text = []
                        async for ev in providers._parse_stream(resp, model):
                            if first is None:
                                first = (time.perf_counter() - t0) * 1000
                            if ev["type"] == "token":
                                text.append(ev["text"])
                        return {"text": "".join(text), "first_ms": first, "total_ms": (time.perf_counter() - t0) * 1000}
                resp = await client.post(url, params=params, headers=headers, json=payload)
                limits.setdefault("headers", {}).update(_limit_headers(resp.headers))
                if resp.status_code != 200:
                    raise CallError(resp.status_code, providers._map_http_error(resp.status_code, resp.text, model["provider_name"]), resp.text)
                data = resp.json()
                return {"text": providers._extract_text(model, data), "tokens": _usage_tokens(model, data),
                        "total_ms": (time.perf_counter() - t0) * 1000}
        except CallError as exc:
            last = exc
            if exc.status in (401, 403):
                continue  # this key is rejected; try the next one
            raise
        except httpx.TimeoutException:
            raise CallError(504, f"No reply within {TIMEOUT} s.") from None
        except Exception as exc:  # network
            raise CallError(None, providers.sanitize(str(exc))[:200]) from None
    raise last or CallError(None, "No key worked.")


# ── Context window / key info lookups ─────────────────────────────────────

async def _catalogue(model: dict, cache: dict) -> dict:
    """Context window and max output from the provider's own model list."""
    key = model["pool"]
    try:
        if model["provider"] == "gemini":
            refs = keypool.candidates("gemini")
            if not refs:
                return {}
            async with httpx.AsyncClient(timeout=20) as c:
                r = await c.get(f"{providers.GEMINI_BASE_URL}/models/{model['model']}", headers={"x-goog-api-key": refs[0].secret})
            if r.status_code == 200:
                d = r.json()
                return {"context": d.get("inputTokenLimit"), "max_out": d.get("outputTokenLimit")}
            return {}
        if key not in cache:
            refs = keypool.candidates(key)
            headers = {"Authorization": f"Bearer {refs[0].secret}"} if refs and refs[0].secret else {}
            async with httpx.AsyncClient(timeout=20) as c:
                r = await c.get(f"{model['base_url'].rstrip('/')}/models", headers=headers)
            items = r.json().get("data", []) if r.status_code == 200 else []
            cache[key] = {str(i.get("id")): i for i in items if isinstance(i, dict)}
        item = cache[key].get(model["model"]) or {}
        top = item.get("top_provider") or {}
        ctx = item.get("context_length") or item.get("context_window") or item.get("max_model_len") or top.get("context_length")
        out = top.get("max_completion_tokens") or item.get("max_completion_tokens") or item.get("max_output_tokens")
        return {"context": ctx, "max_out": out}
    except Exception:
        return {}


async def _openrouter_key(model: dict, cache: dict) -> dict | None:
    if "openrouter.ai" not in model.get("base_url", ""):
        return None
    if "or_key" in cache:
        return cache["or_key"]
    refs = keypool.candidates(model["pool"])
    info = None
    if refs and refs[0].secret:
        try:
            async with httpx.AsyncClient(timeout=20) as c:
                r = await c.get(f"{model['base_url'].rstrip('/')}/key", headers={"Authorization": f"Bearer {refs[0].secret}"})
            if r.status_code == 200:
                d = r.json().get("data") or {}
                info = {k: d.get(k) for k in ("is_free_tier", "limit", "limit_remaining", "usage", "usage_daily", "rate_limit")}
        except Exception:
            info = None
    cache["or_key"] = info
    return info


# ── Per model ─────────────────────────────────────────────────────────────

async def test_model(m: dict, cache: dict) -> dict:
    model = providers.get_chat_model(m["id"])
    gap = _gap(model)
    limits: dict[str, Any] = {}
    host = urlparse(model.get("base_url", "")).hostname or ""
    limits["published"] = PUBLISHED.get(host, "")
    row: dict[str, Any] = {"model_id": model["id"], "label": m["label"], "provider": model["provider_name"],
                           "status": "ok", "error": "", "latency_ms": None, "first_token_ms": None, "tokens_per_s": None,
                           "iq_score": None, "iq_detail": [], "vision": None, "context_tokens": None, "max_output_tokens": None}
    errors: list[CallError] = []
    if not keypool.all_refs(model["pool"]):
        row.update(status="skipped", error="No API key added for this provider.", limits=limits)
        return row
    if not keypool.candidates(model["pool"]):
        row.update(status="limited", error="Every key of this provider is paused after recent limits. Run again later.", limits=limits)
        return row

    # 1. Latency (streamed, so we see the first token)
    try:
        # Room for reasoning models, which think before they write the visible answer.
        r = await _call(model, [{"role": "user", "content": "Reply with exactly the word: ready"}], 600, limits, stream=True)
        row["first_token_ms"] = round(r["first_ms"], 0) if r["first_ms"] else None
        row["latency_ms"] = round(r["total_ms"], 0)
        if not r["text"].strip():
            raise CallError(502, "Returned no text.")
    except CallError as exc:
        errors.append(exc)
        row.update(status=_status(exc), error=str(exc)[:300])
        limits["quota"] = _quota_from_error(exc.raw)
        if row["status"] == "failed":
            row["limits"] = limits
            return row

    # 2. Intelligence probe
    score, detail = 0, []
    for q in QUESTIONS:
        await asyncio.sleep(gap)
        try:
            r = await _call(model, [{"role": "user", "content": q["q"]}], 700, limits)
            ok = grade(q, r["text"])
            score += ok
            detail.append({"id": q["id"], "skill": q["skill"], "ok": ok, "answer": _clean(r["text"])[:80], "ms": round(r["total_ms"])})
        except CallError as exc:
            errors.append(exc)
            detail.append({"id": q["id"], "skill": q["skill"], "ok": False, "answer": "", "error": str(exc)[:120]})
            if exc.status == 429:
                limits["quota"] = _quota_from_error(exc.raw) or limits.get("quota")
                await asyncio.sleep(gap * 2)
    answered = sum(1 for d in detail if "error" not in d)
    row["iq_detail"] = detail
    row["iq_score"] = round(score / len(QUESTIONS) * 100) if answered >= len(QUESTIONS) // 2 else None

    # 3. Throughput
    await asyncio.sleep(gap)
    try:
        r = await _call(model, [{"role": "user", "content": "Write about 150 words explaining why the sky looks blue. Plain text."}], 400, limits)
        toks = r.get("tokens") or max(1, len(r["text"]) // 4)
        row["tokens_per_s"] = round(toks / max(0.001, r["total_ms"] / 1000), 1)
    except CallError as exc:
        errors.append(exc)

    # 4. Vision
    await asyncio.sleep(gap)
    try:
        r = await _call(model, [{"role": "user", "content": "What single colour fills this image? Answer with one word.",
                                 "images": [{"mime": "image/png", "data": _png_red()}]}], 300, limits)
        row["vision"] = 1 if "red" in _clean(r["text"]).lower() else 0
    except CallError as exc:
        row["vision"] = 0 if exc.status in (400, 404, 415, 422) else None

    # 5. Context and key info
    cat = await _catalogue(model, cache)
    row["context_tokens"], row["max_output_tokens"] = cat.get("context"), cat.get("max_out")
    key_info = await _openrouter_key(model, cache)
    if key_info:
        limits["openrouter_key"] = key_info

    # Verdict
    if row["latency_ms"] is None and row["iq_score"] is None:
        row["status"] = _status(errors[0]) if errors else "failed"
    elif errors and row["status"] == "ok" and sum(1 for e in errors if e.status == 429) >= 3:
        row["status"] = "limited"
        row["error"] = "Hit rate limits during the test: " + str(errors[-1])[:200]
    limits["errors"] = len(errors)
    row["limits"] = limits
    return row


def _status(exc: CallError) -> str:
    """'limited' = temporarily rate-limited (model works); 'failed' = not usable."""
    if exc.status == 429:
        quotas = _quota_from_error(exc.raw)
        if any(q.get("value") in ("0", 0) for q in quotas) or "limit: 0" in exc.raw:
            return "failed"  # no free quota at all for this model
        return "limited"
    return "failed"


# ── Voice ─────────────────────────────────────────────────────────────────

async def test_gemini_live() -> dict:
    row = {"model_id": "voice:gemini-live", "label": providers.GEMINI_LIVE_MODEL.split("/")[-1], "provider": "Gemini Live (voice)",
           "status": "ok", "error": "", "latency_ms": None, "first_token_ms": None, "tokens_per_s": None, "iq_score": None,
           "iq_detail": [], "vision": None, "context_tokens": None, "max_output_tokens": None,
           "limits": {"published": "Gemini Live free tier: a few concurrent sessions per key and limited minutes per day; "
                                   "sessions end after about 10-15 minutes of audio."}}
    refs = keypool.candidates("gemini")
    if not refs:
        row.update(status="failed", error="No Gemini key.")
        return row
    url = ("wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1alpha.GenerativeService."
           f"BidiGenerateContent?key={refs[0].secret}")
    t0 = time.perf_counter()
    try:
        from websockets.asyncio.client import connect as ws_connect

        async with ws_connect(url, open_timeout=20) as ws:
            await ws.send(json.dumps({"setup": {"model": providers.GEMINI_LIVE_MODEL,
                                                "generationConfig": {"responseModalities": ["AUDIO"]}}}))
            while True:
                msg = json.loads(await asyncio.wait_for(ws.recv(), timeout=20))
                if "setupComplete" in msg:
                    break
            setup_ms = (time.perf_counter() - t0) * 1000
            t1 = time.perf_counter()
            await ws.send(json.dumps({"realtimeInput": {"text": "Say: hello, this is a voice test."}}))
            first, audio_bytes = None, 0
            while True:
                msg = json.loads(await asyncio.wait_for(ws.recv(), timeout=20))
                sc = msg.get("serverContent") or {}
                for part in (sc.get("modelTurn") or {}).get("parts", []):
                    data = (part.get("inlineData") or {}).get("data")
                    if data:
                        first = first or (time.perf_counter() - t1) * 1000
                        audio_bytes += len(data) * 3 // 4
                if sc.get("turnComplete"):
                    break
        row["latency_ms"] = round(setup_ms)
        row["first_token_ms"] = round(first) if first else None
        row["limits"]["audio_seconds"] = round(audio_bytes / 2 / 24000, 1)
        if not first:
            row.update(status="failed", error="Connected but no audio came back.")
    except Exception as exc:
        row.update(status="failed", error=providers.sanitize(str(exc))[:300])
    return row


async def test_elevenlabs() -> dict:
    row = {"model_id": "voice:elevenlabs", "label": providers.ELEVENLABS_MODEL, "provider": "ElevenLabs (speech)",
           "status": "ok", "error": "", "latency_ms": None, "first_token_ms": None, "tokens_per_s": None, "iq_score": None,
           "iq_detail": [], "vision": None, "context_tokens": None, "max_output_tokens": None, "limits": {}}
    key = providers._get_keys()["elevenlabs"]
    if not key:
        row.update(status="skipped", error="No ElevenLabs key set (optional).")
        return row
    try:
        _, first_ms, total_ms = await providers.synthesize_speech("Voice check. One, two, three.", kind="lab")
        row["first_token_ms"], row["latency_ms"] = first_ms, total_ms
    except Exception as exc:
        row.update(status="failed", error=providers.sanitize(str(exc))[:300])
    try:
        async with httpx.AsyncClient(timeout=20) as c:
            r = await c.get("https://api.elevenlabs.io/v1/user/subscription", headers={"xi-api-key": key})
        if r.status_code == 200:
            d = r.json()
            row["limits"] = {"tier": d.get("tier"), "characters_used": d.get("character_count"),
                             "characters_limit": d.get("character_limit"),
                             "resets_unix": d.get("next_character_count_reset_unix"),
                             "published": "Characters per month by plan (free: 10,000)."}
    except Exception:
        pass
    return row


# ── Orchestration ─────────────────────────────────────────────────────────

def _save(row: dict) -> None:
    with db.get_conn() as conn:
        conn.execute(
            """INSERT INTO model_benchmarks (model_id, label, provider, status, error, latency_ms, first_token_ms,
                   tokens_per_s, iq_score, iq_detail, vision, context_tokens, max_output_tokens, limits, ran_at)
               VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
               ON CONFLICT(model_id) DO UPDATE SET label=excluded.label, provider=excluded.provider, status=excluded.status,
                   error=excluded.error, latency_ms=excluded.latency_ms, first_token_ms=excluded.first_token_ms,
                   tokens_per_s=excluded.tokens_per_s, iq_score=excluded.iq_score, iq_detail=excluded.iq_detail,
                   vision=excluded.vision, context_tokens=excluded.context_tokens,
                   max_output_tokens=excluded.max_output_tokens, limits=excluded.limits, ran_at=excluded.ran_at""",
            (row["model_id"], row["label"], row["provider"], row["status"], providers.sanitize(row["error"]),
             row["latency_ms"], row["first_token_ms"], row["tokens_per_s"], row["iq_score"], json.dumps(row["iq_detail"]),
             row["vision"], row["context_tokens"], row["max_output_tokens"],
             providers.sanitize(json.dumps(row.get("limits") or {})), db.now_iso()),
        )


def _mock_row(m: dict) -> dict:
    h = sum(map(ord, m["id"]))
    return {"model_id": m["id"], "label": m["label"], "provider": m.get("provider_name", ""), "status": "ok", "error": "",
            "latency_ms": 400 + h % 900, "first_token_ms": 200 + h % 500, "tokens_per_s": 20 + h % 80,
            "iq_score": 50 + h % 50, "iq_detail": [], "vision": int("gemini" in m["id"]), "context_tokens": 128000,
            "max_output_tokens": 8192, "limits": {"published": "mock"}}


async def run(model_ids: list[str] | None = None, voice: bool = True) -> None:
    import notify

    models = [m for m in providers.list_models(include_disabled=True) if not model_ids or m["id"] in model_ids]
    STATE.update(running=True, done=0, total=len(models) + (2 if voice else 0), current="", started_at=db.now_iso(), finished_at=None)
    cache: dict = {}
    try:
        by_pool: dict[str, list[dict]] = {}
        for m in models:
            by_pool.setdefault(providers.get_chat_model(m["id"])["pool"], []).append(m)

        async def lane(items: list[dict]) -> None:
            for m in items:
                STATE["current"] = m["label"]
                try:
                    row = _mock_row(m) if providers.is_mock() else await test_model(m, cache)
                except Exception as exc:  # never let one model stop the run
                    log.exception("Model lab: %s crashed", m["id"])
                    row = {**_mock_row(m), "status": "failed", "error": providers.sanitize(str(exc))[:300],
                           "latency_ms": None, "first_token_ms": None, "tokens_per_s": None, "iq_score": None,
                           "vision": None, "limits": {}}
                await asyncio.to_thread(_save, row)
                STATE["done"] += 1

        lanes = [lane(items) for items in by_pool.values()]
        if voice:
            async def voices() -> None:
                for fn in (test_gemini_live, test_elevenlabs):
                    STATE["current"] = "voice"
                    row = await fn() if not providers.is_mock() else {**_mock_row({"id": fn.__name__, "label": fn.__name__}),
                                                                       "model_id": "voice:" + fn.__name__}
                    await asyncio.to_thread(_save, row)
                    STATE["done"] += 1
            lanes.append(voices())
        await asyncio.gather(*lanes)
        rows = await asyncio.to_thread(results)
        bad = sum(1 for r in rows if r["status"] == "failed")
        await asyncio.to_thread(notify.emit, "system", "Model lab finished",
                                f"{len(rows)} tested, {bad} failed. Open Settings → Model lab.", "#settings", "success",
                                f"lab:{STATE['started_at']}")
    finally:
        STATE.update(running=False, current="", finished_at=db.now_iso())


def results() -> list[dict]:
    with db.get_conn() as conn:
        rows = [dict(r) for r in conn.execute("SELECT * FROM model_benchmarks").fetchall()]
    for r in rows:
        r["iq_detail"] = json.loads(r["iq_detail"] or "[]")
        r["limits"] = json.loads(r["limits"] or "{}")
    return rows


def drop_failed() -> dict:
    """Remove failed models: from custom providers' model lists, and hide failed built-in models."""
    rows = [r for r in results() if r["status"] == "failed" and not r["model_id"].startswith("voice:")]
    removed: list[str] = []
    hidden = {m for m in (db.get_setting("disabled_models", "") or "").split(",") if m}
    for r in rows:
        mid = r["model_id"]
        if mid.startswith("custom:"):
            _, pid, name = mid.split(":", 2)
            p = keypool.get_custom(pid)
            if p and name in p["models"]:
                keypool.save_custom(pid, p["name"], p["base_url"], [x for x in p["models"] if x != name], p["needs_key"])
                removed.append(r["label"])
        elif mid not in hidden:
            hidden.add(mid)
            removed.append(r["label"])
        with db.get_conn() as conn:
            conn.execute("DELETE FROM model_benchmarks WHERE model_id = ?", (mid,))
    db.set_setting("disabled_models", ",".join(sorted(hidden)))
    current = db.get_setting("chat_model", "")
    if current and current != "auto" and current in {r["model_id"] for r in rows}:
        db.set_setting("chat_model", "auto")
    return {"removed": removed}


# ── Routes ────────────────────────────────────────────────────────────────

@router.get("/api/lab")
def lab_status():
    return {"state": STATE, "results": results()}


@router.post("/api/lab/run")
async def lab_run(body: Any = Depends(json_body)):
    if STATE["running"]:
        raise HTTPException(status_code=409, detail="The model lab is already running.")
    b = body_dict(body) if body else {}
    ids = [str(x) for x in b.get("models") or []] or None
    task = asyncio.create_task(run(ids, voice=bool(b.get("voice", True))))
    _TASKS.add(task)
    task.add_done_callback(_TASKS.discard)
    await asyncio.sleep(0)
    return {"state": STATE}


@router.post("/api/lab/drop-failed")
def lab_drop_failed():
    if STATE["running"]:
        raise HTTPException(status_code=409, detail="Wait for the model lab to finish.")
    return drop_failed()


@router.post("/api/lab/restore")
def lab_restore():
    """Show hidden built-in models again."""
    db.set_setting("disabled_models", "")
    return {"ok": True}

"""Shared FastAPI dependencies and small parsing helpers."""

from __future__ import annotations

import json
import re
from typing import Any

from fastapi import HTTPException, Request


async def json_body(request: Request) -> Any:
    """Parse the JSON body up front so the handler itself can be a plain `def`.

    FastAPI runs plain `def` handlers in a thread pool, which keeps blocking
    SQLite and scrypt work off the event loop.
    """
    raw = await request.body()
    if not raw:
        return {}
    try:
        return json.loads(raw)
    except (json.JSONDecodeError, UnicodeDecodeError) as exc:
        raise HTTPException(status_code=400, detail="Request body must be valid JSON.") from exc


def body_dict(body: Any) -> dict[str, Any]:
    if not isinstance(body, dict):
        raise HTTPException(status_code=400, detail="Request body must be a JSON object.")
    return body


_JSON_FENCE_RE = re.compile(r"```(?:json)?\s*(.*?)```", re.DOTALL | re.IGNORECASE)


def parse_json_value(raw: str, kind: type) -> Any:
    """Pull a JSON value of the given type (list or dict) out of a model reply.

    Handles replies wrapped in code fences or surrounded by prose. Returns None
    when nothing of that type can be found.
    """
    text = (raw or "").strip()
    if not text:
        return None
    candidates = [text]
    candidates += [m.strip() for m in _JSON_FENCE_RE.findall(text)]
    open_ch, close_ch = ("[", "]") if kind is list else ("{", "}")
    start, end = text.find(open_ch), text.rfind(close_ch)
    if start != -1 and end > start:
        candidates.append(text[start:end + 1])
    for cand in candidates:
        try:
            value = json.loads(cand)
        except (json.JSONDecodeError, ValueError):
            continue
        if isinstance(value, kind):
            return value
    return None

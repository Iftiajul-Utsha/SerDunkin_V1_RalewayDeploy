"""Secret detection filter for memories."""

from __future__ import annotations

import re

_PREFIX_RE = re.compile(r"\b(?:sk_[A-Za-z0-9_-]{8,}|AIza[A-Za-z0-9_-]{12,}|nvapi-[A-Za-z0-9_-]{12,})")
_KEYWORD_VALUE_RE = re.compile(
    r"\b(?:password|passwd|api[\s_-]?key|secret[\s_-]?key|access[\s_-]?token)\b"
    r"(?:\s*(?:is|=|:)\s*|\s+)([^\s,;]{4,})",
    re.IGNORECASE,
)
_LONG_TOKEN_RE = re.compile(r"\b(?=[A-Za-z0-9_-]{28,}\b)(?=.*\d)(?=.*[A-Za-z])[A-Za-z0-9_-]{28,}\b")
_CARD_RE = re.compile(r"\b(?:\d[ -]*?){13,19}\b")


class SecretDetectedError(ValueError):
    """Raised when a memory candidate appears to contain a secret or credential."""


def check_memory_safe(text: str) -> None:
    """Raise SecretDetectedError if text looks like an API key, password, token, or card number."""
    if not text or not text.strip():
        raise SecretDetectedError("Memory text cannot be empty.")
    if _PREFIX_RE.search(text):
        raise SecretDetectedError(
            "Rejected: memory appears to contain an API key (sk_, AIza, or nvapi-)."
        )
    if _KEYWORD_VALUE_RE.search(text):
        raise SecretDetectedError(
            "Rejected: memory appears to contain a password or API key value."
        )
    if _LONG_TOKEN_RE.search(text):
        raise SecretDetectedError(
            "Rejected: memory appears to contain a secret token."
        )
    if _CARD_RE.search(text):
        raise SecretDetectedError(
            "Rejected: memory appears to contain a card-like number sequence."
        )

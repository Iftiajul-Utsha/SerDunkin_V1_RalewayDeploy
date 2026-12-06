"""End-to-end smoke test against a running Sir Dunkin server (MOCK_PROVIDERS=1).

Usage:
  1. Start the server with MOCK_PROVIDERS=1 and APP_PASSWORD=<your-password>
  2. Run: python scripts/smoke_test.py http://127.0.0.1:3000 <your-password>
"""

from __future__ import annotations

import sys
import httpx


def main() -> int:
    base = (sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:3001").rstrip("/")
    password = sys.argv[2] if len(sys.argv) > 2 else "test-pass-123"
    headers = {"Origin": base}

    with httpx.Client(base_url=base, timeout=20.0) as client:
        # 1. Public status
        r = client.get("/api/auth/status")
        assert r.status_code == 200 and r.json()["authenticated"] is False, r.text
        print("[OK] /api/auth/status -> unauthenticated")

        # 2. 401 without login
        for path in ("/api/sessions", "/api/memories", "/api/settings"):
            r = client.get(path)
            assert r.status_code == 401, f"{path} returned {r.status_code}"
        print("[OK] Protected routes return 401 before login")

        # 3. Login
        r = client.post("/api/auth/login", json={"password": password}, headers=headers)
        assert r.status_code == 200 and r.json().get("ok") is True, r.text
        print("[OK] Login succeeded")

        # 4. Health check (mock mode)
        r = client.post("/api/health/check", json={"text": "hello"}, headers=headers)
        assert r.status_code == 200
        results = r.json()["results"]
        assert len(results) == 2 and all(x["ok"] for x in results), results
        assert {result["provider"] for result in results} == {"gemini", "nvidia"}, results
        print("[OK] Gemini and NVIDIA chat health checks returned OK")

        settings = client.get("/api/settings").json()
        assert settings["chat_model"] == "nvidia/nemotron-3-nano-omni-30b-a3b-reasoning", settings
        r = client.put("/api/settings", json={"chat_model": "not-a-supported-model"}, headers=headers)
        assert r.status_code == 400, r.text
        print("[OK] Default chat model is configured and invalid setting values are rejected")

        # 5. Session create
        r = client.post("/api/sessions", json={"title": "Smoke Session"}, headers=headers)
        assert r.status_code == 200
        sid = r.json()["id"]
        print(f"[OK] Created session {sid}")

        # 6. Chat stream completes
        with client.stream(
            "POST",
            "/api/chat",
            json={"session_id": sid, "message": "Hello Sir Dunkin", "memory_enabled": True, "thinking": False},
            headers=headers,
        ) as stream:
            assert stream.status_code == 200
            body = "".join(stream.iter_text())
            assert "event: done" in body, body
        with client.stream(
            "POST",
            "/api/chat",
            json={
                "session_id": sid,
                "message": "Test Gemini model selection",
                "memory_enabled": True,
                "thinking": False,
                "model_id": "gemini-4-hydrogen",
            },
            headers=headers,
        ) as stream:
            assert stream.status_code == 200
            body = "".join(stream.iter_text())
            assert "event: done" in body and "[MOCK]" in body, body

        r = client.post(
            "/api/chat",
            json={
                "session_id": sid,
                "message": "Invalid model test",
                "model_id": "not-a-supported-model",
            },
            headers=headers,
        )
        assert r.status_code == 400, r.text
        print("[OK] NVIDIA default and explicit Gemini model chat streams completed; invalid model rejected")

        # 7. Secret rejection (422)
        r = client.post(
            "/api/memories",
            json={"text": "My key is sk_test_1234567890abcdef", "category": "other"},
            headers=headers,
        )
        assert r.status_code == 422, f"Expected 422, got {r.status_code}: {r.text}"
        print("[OK] Secret rejected with 422")

        # 8. Memory CRUD + cross-chat recall
        r = client.post(
            "/api/memories",
            json={"text": "My favorite color is teal", "category": "preferences", "pinned": True},
            headers=headers,
        )
        assert r.status_code == 200, r.text
        mid = r.json()["id"]

        r = client.get("/api/memories?q=teal")
        assert r.status_code == 200 and any(m["id"] == mid for m in r.json()), r.text

        r = client.patch(f"/api/memories/{mid}", json={"pinned": True}, headers=headers)
        assert r.status_code == 200

        with client.stream(
            "POST",
            "/api/chat",
            json={"session_id": None, "message": "What's my favorite color?", "memory_enabled": True, "thinking": False},
            headers=headers,
        ) as stream:
            assert stream.status_code == 200
            body = "".join(stream.iter_text())
            assert "teal" in body.lower(), body
        print("[OK] Memory CRUD & cross-chat recall verified")

        # 9. Export / Import round trip
        exp = client.get("/api/export").json()
        r = client.post("/api/import", json=exp, headers=headers)
        assert r.status_code == 200 and r.json().get("ok") is True, r.text
        print("[OK] Export / Import round trip succeeded")

        # 10. Usage report returns rows
        r = client.get("/api/reports/usage?days=30")
        assert r.status_code == 200 and len(r.json()["by_provider"]) > 0, r.text
        print("[OK] Usage report returned rows")

        # Cleanup created memory
        r = client.delete(f"/api/memories/{mid}", headers=headers)
        assert r.status_code == 200

    print("\nALL SMOKE TESTS PASSED.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

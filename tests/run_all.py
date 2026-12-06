r"""Run every offline check script and print one summary.

    .\.venv\Scripts\python.exe tests\run_all.py          # offline suites (about 3-4 minutes)
    .\.venv\Scripts\python.exe tests\run_all.py --live   # also check_scholar (calls OpenAlex, Crossref, arXiv, PubMed)
    .\.venv\Scripts\python.exe tests\run_all.py attach lab   # only scripts whose name contains these words

Each check_*.py takes the WebApp folder as its first argument, builds a throwaway database in
a temp folder and never touches data/assistant.db or your real keys. A script passes when it
exits 0 and prints no [FAIL] or FAILURES line.
"""

from __future__ import annotations

import os
import subprocess
import sys
import time
from pathlib import Path

HERE = Path(__file__).resolve().parent
APP = HERE.parent
LIVE_ONLY = {"check_scholar"}  # needs internet


def main() -> int:
    args = [a for a in sys.argv[1:] if not a.startswith("--")]
    live = "--live" in sys.argv
    scripts = sorted(p for p in HERE.glob("check_*.py") if live or p.stem not in LIVE_ONLY)
    if args:
        scripts = [p for p in scripts if any(a in p.stem for a in args)]
    env = {**os.environ, "PYTHONIOENCODING": "utf-8"}
    results = []
    for p in scripts:
        t0 = time.time()
        try:
            r = subprocess.run([sys.executable, str(p), str(APP)], capture_output=True, text=True, timeout=400, env=env, encoding="utf-8", errors="replace")
            out = (r.stdout or "") + (r.stderr or "")
            ok = r.returncode == 0 and "[FAIL]" not in out and "FAILURES" not in out and "Traceback" not in out
            n_ok = out.count("[OK]")
        except subprocess.TimeoutExpired:
            ok, n_ok, out = False, 0, "timed out"
        results.append((p.stem, ok, n_ok, time.time() - t0, out))
        print(f"{'PASS' if ok else 'FAIL'}  {p.stem:<20} {n_ok:>3} checks  {time.time() - t0:5.1f}s", flush=True)
        if not ok:
            print("\n".join("      " + line for line in out.strip().splitlines()[-12:]), flush=True)
    bad = [r for r in results if not r[1]]
    print(f"\n{len(results) - len(bad)}/{len(results)} suites passed")
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main())

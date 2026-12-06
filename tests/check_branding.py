"""Naming: the app is "Sir Dunkin", the assistant is "DUNK"; a customised persona must never be overwritten."""
import os, sys, tempfile
from pathlib import Path
app = Path(sys.argv[1]); sys.path.insert(0, str(app)); os.chdir(app)
os.environ["MOCK_PROVIDERS"] = "1"; os.environ["APP_PASSWORD"] = "pw-for-tests"
import db
db.DB_PATH = Path(tempfile.mkdtemp()) / "b.db"
ok = True
def check(n, v, e=""):
    global ok; ok &= bool(v); print(("[OK]  " if v else "[FAIL]"), n, e)

db.init_db()
check("new databases get the DUNK persona", "DUNK" in db.get_setting("persona") and "Sir Dunkin" in db.get_setting("persona"))
db.set_setting("persona", db.OLD_DEFAULT_PERSONA); db.init_db()
check("a never-customised old default is upgraded", db.get_setting("persona") == db.DEFAULT_PERSONA)
db.set_setting("persona", "You are a pirate. Say arr."); db.init_db()
check("a customised persona is left alone", db.get_setting("persona") == "You are a pirate. Say arr.")

import re
bad = []
for pat in ("frontend/src/**/*.tsx", "frontend/src/**/*.ts", "frontend/index.html", "frontend/public/*.webmanifest", "frontend/public/sw.js", "main.py"):
    for f in app.glob(pat):
        t = f.read_text(encoding="utf-8")
        if re.search(r"Ser ?Dunkin", t): bad.append(f.name)
check("no visible 'SerDunkin' left in the app source", not bad, bad)
check("manifest uses the full name", '"name": "Sir Dunkin"' in (app / "frontend/public/manifest.webmanifest").read_text(encoding="utf-8"))
print("\nALL CHECKS PASSED" if ok else "\nFAILURES"); sys.exit(0 if ok else 1)

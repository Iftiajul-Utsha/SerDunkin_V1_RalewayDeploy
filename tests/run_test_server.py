"""Start Sir Dunkin in mock mode against a throwaway database."""
import os
import sys
import tempfile
from pathlib import Path

app_dir = Path(sys.argv[1]) if len(sys.argv) > 1 else Path(__file__).resolve().parent.parent
port = int(sys.argv[2]) if len(sys.argv) > 2 else 3100
sys.path.insert(0, str(app_dir))
os.chdir(app_dir)

import db  # noqa: E402

db.DB_PATH = Path(tempfile.mkdtemp()) / "test.db"

import auth  # noqa: E402
import main  # noqa: E402  (load_dotenv runs here and won't override vars set below)
import uvicorn  # noqa: E402

os.environ["MOCK_PROVIDERS"] = "1"
os.environ["APP_PASSWORD"] = "smoke-test-pw"
db.init_db()
auth.ensure_password_initialized()
auth.set_allowed_port(port)
print("DB", db.DB_PATH, flush=True)
uvicorn.run(main.app, host="127.0.0.1", port=port, log_level="warning")

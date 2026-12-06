# Deploying Sir Dunkin (domain, HTTPS, iPhone Home Screen)

Sir Dunkin is a single FastAPI process that also serves the built frontend. To use it
from your iPhone, put it behind HTTPS on a domain you control. iOS only allows push
notifications for HTTPS sites that have been added to the Home Screen.

## 1. Environment variables (in `.env`, never committed)

| Variable | Purpose | Example |
| --- | --- | --- |
| `APP_PASSWORD` | First-run password (hashed into the database on first start) | choose a long passphrase |
| `HOST` | Interface to bind. Default `127.0.0.1`. Behind a reverse proxy on the same machine keep it. | `127.0.0.1` |
| `PORT` | Port to bind. Default: first free port from 3000 | `3000` |
| `PUBLIC_HOSTS` | Comma-separated public host names the app should accept (Host and Origin checks) | `assistant.example.com` |
| `TRUST_PROXY` | `1` when a reverse proxy sets `X-Forwarded-For/Proto`. Enables correct client IPs and `Secure` cookies | `1` |
| `VAPID_SUBJECT` | Contact URL for push services (`https://your.domain` or `mailto:you@example.com`). Defaults to the first public host | `https://assistant.example.com` |
| `NO_BROWSER` | `1` stops the app opening a browser tab at start (servers) | `1` |
| `NVIDIA_API_KEY`, `GOOGLE_API_KEY`, `ELEVENLABS_API_KEY` | Provider keys (ElevenLabs optional) | |

Keep `.env` out of backups you share. Push uses a VAPID key pair created on first use
at `data/vapid_private.pem`: back it up with `data/`, because replacing it makes every
device re-subscribe (press Turn on again in Settings, Notifications on each device).

## 2. Run it

```powershell
.\.venv\Scripts\python.exe main.py
```

For a server, run it as a service (systemd, NSSM or Task Scheduler) so it restarts on boot:

```ini
# /etc/systemd/system/serdunkin.service
[Service]
WorkingDirectory=/opt/serdunkin
EnvironmentFile=/opt/serdunkin/.env
ExecStart=/opt/serdunkin/.venv/bin/python main.py
Restart=on-failure
```

Rebuild the frontend before deploying (`cd frontend; npm run build`); the backend serves `frontend/dist`.

## 3. HTTPS with a reverse proxy (Caddy, simplest)

Point your domain's DNS A/AAAA record at the machine, open ports 80 and 443, then:

```
assistant.example.com {
    reverse_proxy 127.0.0.1:3000
}
```

Caddy obtains and renews the certificate automatically. With the variables above
(`PUBLIC_HOSTS`, `TRUST_PROXY=1`) the app then issues `Secure` cookies, sends HSTS and
accepts requests for that host. Do not expose port 3000 directly to the internet.

Hosting on a home PC works with a tunnel (Cloudflare Tunnel or Tailscale Funnel) if you
cannot open ports. Single-user app: keep the password strong, since the login is the only gate.

## 4. iPhone (iOS 16.4 or newer)

1. Open `https://your.domain` in **Safari**.
2. Share, **Add to Home Screen**, Add.
3. Open Sir Dunkin from the new Home Screen icon (not from Safari).
4. Settings, Notifications, **Turn on**, tap **Allow**.
5. **Send a test**. The alert should arrive on the lock screen within seconds.

Notes: permission can only be requested from a tap; a denied permission has to be
re-enabled in iOS Settings, Notifications, Sir Dunkin. Alerts also always appear in the bell
inside the app. Quiet hours hold push messages, not the bell.

## 5. What is and is not verified

Verified locally: alert creation, de-duplication, due-item and token watchers, quiet hours,
Web Push delivery against a fake push endpoint (success and expired-subscription cleanup),
subscription validation (HTTPS endpoints only), service worker and manifest routes.
**Not verifiable on a development machine:** delivery to a real iPhone through Apple's push
service. Test it once after deploying and report failures.

## 6. Backups and safety

- Back up `data/assistant.db` and `data/vapid_private.pem`. Settings, Data has a JSON export.
- Logins are stored hashed in the database, so a restart no longer signs you out.
- Never commit `.env` or `data/`.

## 7. Choosing a host (researched 2026-12-07; prices change, recheck the official pages)

| | Render | Railway |
| --- | --- | --- |
| Free plan | 750 h/month, sleeps after 15 min idle, about 1 min to wake, **no persistent disk** (files lost on every restart), "do not use for production" | $5 usage per cycle (official page; some third-party sites say $1), **sleeps when idle**, 1 vCPU / 0.5 GB, **0.5 GB volume allowed**, no custom domain on Free |
| Cheapest always-on | Starter $7/month (512 MB) + disk $0.25/GB/month | Hobby $5/month incl. $5 usage; 5 GB volume; 2 custom domains |
| WebSocket (voice) | Supported, no max duration | Supported, no max duration |
| Long replies / streams | Limit not stated on the pages read | Up to 15 min per request |
| Free database | Postgres expires after 30 days (then deleted) | Not confirmed (docs page unreadable) |

This app needs an always-on server (scheduler, push) and a persistent disk (SQLite file, uploads, push key in `data/`). Free tiers sleep, so reminders and push do not fire while asleep.
Recommended: Railway Hobby or Render Starter + 1 GB disk, with the disk/volume mounted at `data`.
Start command: `python main.py` with `HOST=0.0.0.0`, `PORT` (platform value), `NO_BROWSER=1`, `TRUST_PROXY=1`, `PUBLIC_HOSTS=<your host>`. Build: `cd frontend && npm ci && npm run build`, then `pip install -r requirements.txt`.

## 8. Free hosting that keeps the app awake (researched 2026-12-07)

The owner wants $0. The app needs an always-on process and a persistent `data/` folder, so the usual
free *platform* plans (Render, Railway, Hugging Face Spaces, Vercel) do not fit: they sleep or wipe files.
These do, with their catches (mostly from third-party sources; confirm on the official pages first):

| Option | Always on | Disk | Card | Catches |
| --- | --- | --- | --- | --- |
| **Oracle Cloud Always Free VM** ([docs](https://docs.oracle.com/en-us/iaas/Content/FreeTier/freetier_topic-Always_Free_Resources.htm)) | yes | yes | phone + credit/debit card, not charged | ARM allowance cut to 2 OCPU / 12 GB; idle ARM VMs (7-day CPU, network and memory under 20%) can be reclaimed; rejected signups and "no capacity" reported; abandoned accounts (30 days) can be suspended |
| **Own PC / Pi + Tailscale Funnel** ([docs](https://tailscale.com/docs/features/tailscale-funnel.md)) | only while the machine is on and awake | yes | no | Funnel is beta, has an unpublished bandwidth cap, ports 443/8443/10000, non-commercial use |
| **Google Cloud e2-micro** ([docs](https://docs.cloud.google.com/free)) | yes | 30 GB | billing account with card | US regions only, 1 GB outbound/month, one user reported a non-zero estimate |
| Fly.io, Koyeb | unclear | unclear | - | sources contradict each other; check their pricing pages |

On a VM or your own PC no code change is needed: `data/` is on the machine's disk. Typical VM steps:
install Python 3.14 and Node, copy the project (without `.env` and `data/`), create `.env` from `.env.example`,
`npm ci && npm run build` in `frontend/`, `pip install -r requirements.txt`, run `python main.py` with
`HOST=127.0.0.1`, `NO_BROWSER=1`, `TRUST_PROXY=1`, `PUBLIC_HOSTS=<your address>`, as a service, and put
HTTPS in front (Tailscale Funnel gives `https://<machine>.<tailnet>.ts.net`; Caddy needs a domain).
Open only the proxy's port to the internet, never port 3000.

Still to do before going public: the `noindex` marker (not built), `git init`, and a test of iPhone push.
If a platform that mounts a volume at a different path is ever used, add a `DATA_DIR` setting first (not built).

## 9. Docker (Dockerfile and .dockerignore are in the repo root)

One image builds the React screen (Node 22) and runs the server (Python 3.14-slim, about 300 MB). It was built and
tested on 2026-12-07 with Docker 29: the page loads, login and mock chat work, and the database, push key and
login survive container restarts when `/app/data` is a volume.

```powershell
docker build -t serdunkin .
docker run -p 3000:3000 -e PORT=3000 -e APP_PASSWORD=choose-one -e NVIDIA_API_KEY=... -v serdunkin-data:/app/data serdunkin
```

The image sets `HOST=0.0.0.0` and `NO_BROWSER=1`. It contains **no secrets**: `.dockerignore` keeps `.env`, `data/`,
`.venv/`, tests and docs out. Give keys and `APP_PASSWORD` as environment variables on the host, never in the
Dockerfile. `APP_PASSWORD` is only read on the very first start (it is hashed into the database in the volume).

**Railway:** New Project, Deploy from GitHub repo. The Dockerfile is at the repo root, so leave **Root Directory** empty. Add a **Volume** mounted at `/app/data`. Add variables: `APP_PASSWORD`,
`NVIDIA_API_KEY`, `GOOGLE_API_KEY`, `TRUST_PROXY=1`, `PUBLIC_HOSTS=<your-app>.up.railway.app` (set it after Railway shows
the address; without it the app rejects that host), `VAPID_SUBJECT=https://<your-app>.up.railway.app`. Railway supplies
`PORT` itself. Do not use the `VOLUME` keyword in the Dockerfile (Railway uses its own volumes).
**Render** works the same way (Docker runtime) but only paid instances can attach a disk. **Oracle/Google VM or your own PC:**
`docker run` as above with `-d --restart unless-stopped`, then put Tailscale Funnel or Caddy in front.

Updating: push to GitHub and the host rebuilds; the volume keeps your data. Take a JSON backup (Settings, Your data)
before big changes. The mounted volume hides anything inside `/app/data` in the image, which is fine because the app
creates its files on first start.

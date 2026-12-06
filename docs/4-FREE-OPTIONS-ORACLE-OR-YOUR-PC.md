# 4. Free ways to host Sir Dunkin (no Railway)

Use this if you want **$0** or Railway's free plan does not work for you. Two routes. Both keep the app awake and keep your data
on a real disk, so nothing has to be rewritten.

> Details below come from vendors' pages and third-party articles read in December 2026 and may have changed.
> Always confirm on the official page before you rely on a number or a command.

## Route A. Your own computer (or a Raspberry Pi) + a free tunnel

**Good:** no credit card, simplest. **Catch:** the computer must be on and awake whenever you want to use the app.

### A1. Run the app
Follow `1-RUN-ON-YOUR-COMPUTER.md` until the app opens at `http://127.0.0.1:3000`. (Or use Docker, below.)

### A2. Give it a free HTTPS address with Tailscale Funnel
1. Make a free account at [tailscale.com](https://tailscale.com/) and install Tailscale on that computer.
2. In the Tailscale admin page, turn on **HTTPS certificates** and allow **Funnel** for your device (the page guides you).
3. In a terminal on that computer:
   ```
   tailscale funnel 3000
   ```
   It prints a public address like `https://my-pc.tailXXXX.ts.net`.
4. Add to your `.env` (then restart the app):
   ```
   PUBLIC_HOSTS=my-pc.tailXXXX.ts.net
   TRUST_PROXY=1
   VAPID_SUBJECT=https://my-pc.tailXXXX.ts.net
   ```
5. Open that address on your phone. You can now add it to the Home Screen.

Limits of the free plan (from Tailscale's docs): Funnel is a beta feature, has a bandwidth cap that is not published, only
listens on ports 443, 8443 and 10000, and the free plan is for personal, non-commercial use.

### Using Docker instead of Python (optional)
Install [Docker Desktop](https://www.docker.com/products/docker-desktop/), then in this folder:
```
docker build -t sir-dunkin .
docker run -d --name sir-dunkin --restart unless-stopped -p 3000:3000 -e PORT=3000 ^
  -e APP_PASSWORD=your-password -e NVIDIA_API_KEY=your-key -e TRUST_PROXY=1 ^
  -e PUBLIC_HOSTS=my-pc.tailXXXX.ts.net -v sir-dunkin-data:/app/data sir-dunkin
```
(On Mac/Linux replace `^` with `\`.) The `-v sir-dunkin-data:/app/data` part keeps your database between restarts.

## Route B. Oracle Cloud "Always Free" server

**Good:** a real server that is always on, free, with its own disk. **Catches (reported by users):**
needs a phone number and a real credit or debit card for verification (it is not charged unless you upgrade); signups are sometimes
rejected or there is "no capacity" in a region; the free ARM allowance was cut to 2 CPU / 12 GB; an almost-idle ARM server can be
reclaimed after a week of very low use; inactive accounts can be suspended.

Outline:
1. Create the account at [oracle.com/cloud/free](https://www.oracle.com/cloud/free/) and a free VM (Ubuntu). Save the SSH key it gives you.
2. Connect: `ssh -i your-key ubuntu@VM-ADDRESS`.
3. Install Docker and Git: `sudo apt update && sudo apt install -y docker.io git`.
4. Get the code: `git clone https://github.com/YOUR-NAME/sir-dunkin.git && cd sir-dunkin`
   (a private repo asks for a GitHub token).
5. Build and run (same `docker run` as above, with `-d --restart unless-stopped`, port 3000).
6. HTTPS: install Tailscale on the VM and run `tailscale funnel 3000` (as in Route A), **or** use a domain name with Caddy.
   Do not leave port 3000 open to the whole internet.
7. Set `PUBLIC_HOSTS`, `TRUST_PROXY=1`, `VAPID_SUBJECT` as in Route A.

## Backups (both routes)
Settings, **Your data**, export now and then. On a server also copy the `sir-dunkin-data` Docker volume if you can.

Not recommended even though free: Render, Hugging Face Spaces and similar free plans. They sleep and/or wipe files, which would
erase your data. Vercel alone cannot run this app (no permanent files, no long-running tasks).

Problems? See [`6-IF-SOMETHING-GOES-WRONG.md`](6-IF-SOMETHING-GOES-WRONG.md).

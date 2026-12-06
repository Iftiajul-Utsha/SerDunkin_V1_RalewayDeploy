# 3. Put Sir Dunkin on the internet with Railway

Goal: open your app from any device (including your iPhone) at an address like `https://sir-dunkin-production.up.railway.app`.

Before you start, finish `1-RUN-ON-YOUR-COMPUTER.md` and `2-PUT-IT-ON-GITHUB.md`.

## Read this first: what Railway's free offer means

What Railway's own pages said when this was written (December 2026). **Sources disagreed with each other, so check the numbers on [railway.com/pricing](https://railway.com/pricing) when you sign up.**

- New accounts get a **one-time $5 credit that expires after 30 days**. After that there is a **Free plan** with a small monthly
  amount of usage (one source says $5, others $1), 1 project, 3 services, and a **0.5 GB volume**.
- **Free services go to sleep when idle.** The first visit after a sleep can take a while and may show an error. Reload once.
- The Free plan may not allow a custom domain (the `*.up.railway.app` address is enough to start).
- Because the app sleeps, **reminders and phone push notifications do not fire while it sleeps**. That is fine: **when you open the app, a pop-up lists everything unfinished** (overdue tasks, today's items, unread alerts). It looks at your data at that moment, so it is right even after a long sleep.
- **Your data lives on the volume.** If the plan ends, volume data can be deleted after a grace period. **Back up first** (Settings, Your data).

If Railway's free plan is not available to you, use `4-FREE-OPTIONS-ORACLE-OR-YOUR-PC.md`.

## Step 1. Create your Railway account

Go to [railway.com](https://railway.com/), choose **Login with GitHub**, and allow it. (Using the same GitHub account as your repository makes the next step easy.)

## Step 2. Create the project from your GitHub repository

1. **New Project**, then **Deploy from GitHub repo**.
2. If asked, allow Railway to see your repositories, then pick `sir-dunkin`.
3. Railway finds the `Dockerfile` at the repo root and builds it. **Leave Root Directory empty.**
4. The first build takes a few minutes. It may fail or stop at "starting" until you add the settings below. That is normal.

## Step 3. Add the Volume (this is where your data lives)

1. In your project, click the service, then look for **Volumes** (in the service's settings or on the project canvas, via the **Add** / **+** menu).
2. **Add Volume** and set the **Mount Path** to exactly:
   ```
   /app/data
   ```
3. Save. Without this step **every update would erase your chats and memories.**

## Step 4. Add the Variables (your secrets)

Service, **Variables**, then add these one by one (names exactly as written, values without quotes):

| Name | Value |
| --- | --- |
| `APP_PASSWORD` | the password you will unlock the app with (long, memorable) |
| `NVIDIA_API_KEY` | your NVIDIA key (optional if you use another provider) |
| `GOOGLE_API_KEY` | your Google Gemini key (optional) |
| `TRUST_PROXY` | `1` |

Do **not** add `HOST` or `PORT`: the Dockerfile and Railway handle them. Do **not** upload `.env`: you type the values here instead.
Other providers (OpenRouter, Groq, ...) are added later inside the app, with clicks.

## Step 5. Get your public address

Service, **Settings**, **Networking**, **Generate Domain**. You get something like `sir-dunkin-production.up.railway.app`.

## Step 6. Tell the app its address (important)

Without this, the app refuses to talk to its own address. Add two more Variables (use your real address, no `https://` in the first):

| Name | Value |
| --- | --- |
| `PUBLIC_HOSTS` | `sir-dunkin-production.up.railway.app` |
| `VAPID_SUBJECT` | `https://sir-dunkin-production.up.railway.app` |

Railway redeploys automatically when you save variables. Wait until the deployment says **Active**.

## Step 7. Open it

Open `https://your-address.up.railway.app`. If you see an error, wait 30 seconds and reload (a sleeping app takes time to wake).
Unlock with your `APP_PASSWORD`, then follow `5-FIRST-DAY-CHECKLIST.md`.

Note: `APP_PASSWORD` is only read the very first time the app starts. To change the password later use **Settings, Security** in the app.

## Updating the live app

Change your files, then `git add .`, `git commit -m "..."`, `git push`. Railway rebuilds and redeploys. Your data stays on the volume.
Hold **Ctrl** and press **F5** (or clear the site's data) if the old screen is still showing.

## iPhone (optional, only works if the app is awake)

1. Open your Railway address in **Safari**.
2. Share button, **Add to Home Screen**, Add.
3. Open it from the new Home Screen icon.
4. Settings, **Notifications**, **Turn on**, Allow, then **Send a test**. Needs iOS 16.4 or newer and an app that is not asleep.

## Back up before anything risky

Settings, **Your data**, export. Keep the downloaded file somewhere safe. Importing it into a fresh install restores your chats,
notes, calendar and memories (not your API keys and not uploaded files).

## Costs and stopping

Watch the **Usage** page in Railway. To stop paying, delete the service or the project. Take the backup first.

Problems? See [`6-IF-SOMETHING-GOES-WRONG.md`](6-IF-SOMETHING-GOES-WRONG.md).

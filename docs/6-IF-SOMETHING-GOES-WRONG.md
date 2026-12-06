# 6. If something goes wrong

Find your symptom, try the fix. Never paste passwords or API keys into any chat, email or issue when asking for help.

## Starting the app on your computer

| What you see | Why | Fix |
| --- | --- | --- |
| `python` is not recognised | Python is not installed or not on PATH | Reinstall Python and tick "Add Python to PATH", then open a new terminal |
| PowerShell says running scripts is disabled | Windows safety setting | `Set-ExecutionPolicy -Scope CurrentUser RemoteSigned`, answer Y |
| `APP_PASSWORD is not set ...` on start | First run needs a password in `.env` | Open `.env`, write `APP_PASSWORD=your-password` (no quotes), start again |
| Page says `frontend/dist/index.html not found` | The screen was never built | `cd frontend`, `npm install`, `npm run build`, `cd ..`, start again |
| `Port 3000 was busy, using 3001` | Another program uses 3000 | Open the address it prints, or stop the other program |
| Browser tab shows "Can't reach Sir Dunkin" | The server is not running | Start it with `python main.py` and keep the window open |
| `pip install` fails | Old Python or no internet | Check `python --version` (3.11+) and your connection |

## Talking to DUNK

| What you see | Why | Fix |
| --- | --- | --- |
| Red message "key invalid" / "rejected" | Wrong or expired key | Settings, AI providers: remove it and paste a new one. NVIDIA needs a **hosted inference** key from build.nvidia.com |
| "rate limited or out of quota" | Free quota used up | Wait, add a second key, or pick another model. OpenRouter free models share one small **daily** allowance |
| "No model with a working key is available" | No key added, or all paused | Add a key in Settings, AI providers |
| Picture attached but "can't read images" | The chosen model cannot see | Pick a model marked "sees images", or choose Auto |
| A scanned PDF is refused | It has no selectable text | Attach page screenshots instead |
| Answer is slow | Big model or busy free tier | Check Settings, Model lab; give "Everyday chat" a fast model |

## On the internet (Railway or another host)

| What you see | Why | Fix |
| --- | --- | --- |
| `Invalid Host header` | The app does not know its public address | Set `PUBLIC_HOSTS` to the address without `https://` and redeploy |
| Build fails | Often a typo or a Docker problem | Open the build log; copy the last 20 lines when asking for help |
| First visit shows an error, reload works | A sleeping app is waking up | Wait 30 seconds and reload |
| **All my chats vanished after an update** | The volume is not mounted at `/app/data` | Add the volume with mount path exactly `/app/data`, then import your backup (Settings, Your data) |
| Cannot log in with the new `APP_PASSWORD` | The password is only read on the very first start | Use the password you first set; change it in Settings, Security |
| Old screen after an update | Browser kept an old copy | Hold Ctrl and press F5 (or clear the site data) |
| The "loose ends" pop-up does not appear | Nothing is unfinished, or the switch is off, or it was dismissed | Settings, Notifications, "When you open the app" must be on. It only lists overdue **tasks, deadlines and reminders** (not meetings), items still ahead today, unread alerts and memory suggestions |
| Push notifications do not arrive | Needs https, a Home Screen app, iOS 16.4+, and an awake server | See `3-DEPLOY-ON-RAILWAY.md`, iPhone section. A sleeping app cannot send push |
| `502` or a blank error page | App crashed or is starting | Look at the deploy logs for a red error line |

## GitHub

| What you see | Why | Fix |
| --- | --- | --- |
| `.env` shows up in `git status` | Wrong folder or `.gitignore` missing | **Do not commit.** Check you are in the right folder and that `.gitignore` exists |
| `git push` asks for a password and rejects it | GitHub no longer accepts account passwords | Sign in through the browser window, or use a Personal Access Token |
| You uploaded a key by mistake | It is now in GitHub's history | **Delete that key at its provider and create a new one.** Then put the new one only in `.env` / host variables |

## Quick health checks

- Run `python tests/run_all.py`. If everything says PASS, the code is fine and the problem is settings, keys or hosting.
- Settings, **AI providers**, test button: proves a key works.
- Settings, **Model lab**: shows which models answer at all.

## Still stuck?

Collect: what you did, the exact red message, the last 20 lines of the log, your device. Do not include keys or passwords.
`docs/HANDOFF.md` section 9 lists known limits that may explain it.

# 2. Put this folder on GitHub (safely)

Goal: a **private** GitHub repository that contains this folder, with **no passwords or keys** in it.
Why: hosting sites such as Railway deploy straight from GitHub, and it gives you a backup and a history of changes.

## What you need

- A free account at [github.com](https://github.com/).
- **Git** installed: [git-scm.com/downloads](https://git-scm.com/downloads) (Windows: accept the defaults). Check with `git --version`.
- Optional and easier for beginners: **GitHub Desktop** ([desktop.github.com](https://desktop.github.com/)). If you use it,
  jump to "Option B".

## Step 1. Create an empty repository on GitHub

1. On github.com press the **+** at the top right, then **New repository**.
2. **Repository name:** for example `sir-dunkin` (lowercase, no spaces; GitHub names can't have spaces).
3. Choose **Private**.
4. Leave **Add a README**, **.gitignore** and **licence** **unticked**. This folder already has them.
5. Press **Create repository**. Keep that page open: it shows the address, like `https://github.com/YOUR-NAME/sir-dunkin.git`.

## Step 2 (Option A, command line)

Open a terminal **in this folder** (see `1-RUN-ON-YOUR-COMPUTER.md`, step 1) and type these one at a time.

```powershell
git init
git config user.name  "Your Name"          # shown on your commits
git config user.email "your-github-email"  # use your own email; GitHub also offers a private "noreply" address
git add .
git status
```

**Stop and read the `git status` list.** Safe means you see files like `main.py`, `Dockerfile`, `frontend/...`.
You must **not** see any of these. If you do, stop and ask for help before going on:

- `.env` (only `.env.example` is allowed)
- anything inside `data/`, or any `*.db` or `*.pem` file
- `node_modules/` or `.venv/`

If all is well:

```powershell
git commit -m "Sir Dunkin version 1"
git branch -M main
git remote add origin https://github.com/YOUR-NAME/sir-dunkin.git
git push -u origin main
```
A browser window may open asking you to sign in to GitHub. Do that, and the upload continues.

## Step 2 (Option B, GitHub Desktop)

1. File, **Add local repository**, choose this folder. If it says "not a Git repository", press **create a repository**
   there, keep the defaults, and create it.
2. In the left list check that **`.env` and the `data` folder do not appear**. (They are hidden by `.gitignore`. If they appear, stop and ask.)
3. Write `Sir Dunkin version 1` in the summary box and press **Commit to main**.
4. Press **Publish repository**, tick **Keep this code private**, and publish.

## Step 3. Check the result on github.com

Open your repository page and look at the file list:

- [ ] You see `main.py`, `Dockerfile`, `frontend`, `docs`, `README.md`.
- [ ] You do **not** see `.env` or a `data` folder.
- [ ] The README shows the "Start here" table.

## Later: saving changes

```powershell
git add .
git status                      # always look before you commit
git commit -m "What I changed"
git push
```
If Railway is connected, every `git push` updates the live app automatically.

## If a key or password was uploaded by mistake

1. **Go to the provider's website, delete that key and create a new one.** This is the important step.
2. Put the new key only in `.env` or in the hosting site's Variables.
3. Deleting the file from GitHub afterwards is not enough: GitHub keeps the old versions.

Next: [`3-DEPLOY-ON-RAILWAY.md`](3-DEPLOY-ON-RAILWAY.md)

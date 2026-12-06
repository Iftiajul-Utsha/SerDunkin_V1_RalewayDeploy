# 1. Run Sir Dunkin on your own computer

Goal: open the app at `http://127.0.0.1:3000` and talk to DUNK. Takes about 15 minutes the first time.

## What you need first

| Tool | Why | Check it is installed |
| --- | --- | --- |
| **Python 3.11 or newer** (tested with 3.14) from [python.org](https://www.python.org/downloads/) | runs the server | `python --version` |
| **Node.js 22 (LTS)** from [nodejs.org](https://nodejs.org/) | builds the screen | `node --version` |
| An **API key** from at least one AI provider | so DUNK can answer | see step 4 |

On Windows, tick **"Add Python to PATH"** during the Python install.

## Step 1. Open a terminal in this folder

Windows: open the folder in File Explorer, click the address bar, type `powershell`, press Enter.
(Everything below is typed into that window. Lines starting with `#` are comments, do not type them.)

## Step 2. Create the Python environment and install packages

**Windows (PowerShell):**
```powershell
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r requirements.txt
```
If PowerShell says scripts are disabled, run `Set-ExecutionPolicy -Scope CurrentUser RemoteSigned`, answer Y, and try again.

**Mac / Linux:**
```bash
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
```

You will see `(.venv)` at the start of the line when it is active.

## Step 3. Create your private settings file

```powershell
Copy-Item .env.example .env        # Mac/Linux: cp .env.example .env
```
Open `.env` in a text editor (Notepad is fine) and fill in:

| Line | What to type |
| --- | --- |
| `APP_PASSWORD=` | A long password you will remember, for example three random words. This is how you unlock the app. No quotes. |
| `NVIDIA_API_KEY=` | Optional. Free key from [build.nvidia.com](https://build.nvidia.com/) (a "hosted inference" key). |
| `GOOGLE_API_KEY=` | Optional. Free key from [aistudio.google.com/apikey](https://aistudio.google.com/apikey). The free tier is small. |
| everything else | leave empty for now |

You need **at least one** provider key. More (OpenRouter, Groq, ...) can be added later inside the app, with clicks only.
**`.env` is private. Never send it to anyone and never upload it.**

## Step 4. Build the screen

```powershell
cd frontend
npm install
npm run build
cd ..
```
This takes a minute or two and creates `frontend/dist` (the app's screen). Do it again after any change to the `frontend` folder.

## Step 5. Start the app

```powershell
python main.py
```
It prints `Sir Dunkin running at http://127.0.0.1:3000` and opens your browser. If the browser does not open, open
that address yourself. To stop the app press `Ctrl + C` in the terminal.

## Step 6. Unlock and say hello

1. Type the `APP_PASSWORD` you chose and press Enter. (It is stored scrambled in the database the first time; after
   that the `.env` value is not used any more. To change it later use Settings, Security.)
2. Type "Hello" in the box on the home screen. DUNK answers.
3. If you see a red error instead of an answer, open **Settings, AI providers** and press the test button for your key,
   or read `docs/6-IF-SOMETHING-GOES-WRONG.md`.

## Step 7 (optional). Add free models with clicks

Settings, **AI providers**, add **OpenRouter**, paste its key. A list of **free models** appears by itself. Click a
model to add it, click again to remove it. Then open **Settings, Model lab** and press **Test all models** to see
which are fast and smart. (A full test uses a little of each free quota, so on free keys test a few at a time.)

## Step 8 (optional). Run the self-checks

```powershell
python tests/run_all.py
```
About 3 minutes. It uses a throwaway database, so your real data is never touched. Every line should say `PASS`.

## Everyday use

- Start: open a terminal in this folder, `.\.venv\Scripts\Activate.ps1`, then `python main.py`.
- Your data is in the `data` folder (created automatically). **Back it up** from Settings, Your data, now and then.
- After you change code in `frontend/`, run `npm run build` inside `frontend` again.

Next: [`2-PUT-IT-ON-GITHUB.md`](2-PUT-IT-ON-GITHUB.md)

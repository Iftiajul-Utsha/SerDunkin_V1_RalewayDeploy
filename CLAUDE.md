# Sir Dunkin AI Assistant — Claude instructions

This repository is the whole app. Read its agent guide first:

@AGENTS.md

## Skills to use in this project

Use these skills for the matching kind of work. Don't load skills outside this list
unless the task clearly needs one.

| When | Skill |
| --- | --- |
| Planning a new feature (capture, tagging, search, digests, integrations) | `superpowers:brainstorming` → `superpowers:writing-plans` |
| Carrying out an approved plan | `superpowers:executing-plans` or `superpowers:subagent-driven-development` |
| Writing or changing backend/frontend logic | `superpowers:test-driven-development` |
| Any bug, failing check, or provider error | `superpowers:systematic-debugging` |
| Before saying something works | `superpowers:verification-before-completion` (run the smoke test / `npm run build`) |
| Reviewing a change | `/code-review`, `superpowers:requesting-code-review`, `superpowers:receiving-code-review` |
| Cleaning up code after a change | `/simplify` |
| Touching auth, sessions, `.env` handling, import/export, or the voice WebSocket | `/security-review` |
| Building or restyling UI in `frontend` | `frontend-design:frontend-design` |
| Charts in the Reports panel | `dataviz` |
| Launching the app to check a change in the browser | `/run` + `anthropic-skills:built-in-browser` |
| Comparing libraries, providers, or similar products | `anthropic-skills:deep-research` |
| Turning a repeated project workflow into a skill | `anthropic-skills:skill-creator` |
| Branch/worktree work (after `git init`) | `superpowers:using-git-worktrees`, `superpowers:finishing-a-development-branch` |

## Handoff file (read first, update last)

[docs/HANDOFF.md](docs/HANDOFF.md) is the single source of truth for any AI continuing this
project: vision, decisions and why, architecture, feature status, current phase,
how to run and test, known issues and the next steps.

- Read it fully before changing anything.
- Before you finish ANY task that changes features, architecture, UX decisions,
  tests or known issues, update docs/HANDOFF.md: the status table, the decision log
  (date, decision, reason), the journey log, "Current phase" and "Next steps".
- Never put secrets, API keys or real personal data in it.

## Ground rules

- Never read, print, or commit `.env` values. Use `.env.example` for names only.
- Don't edit or clear `data/assistant.db` unless the task says so.
- Rebuild `frontend/dist` after frontend changes before testing via `python main.py`.
- Run `tests/run_all.py` (10 offline suites, throwaway DB) before saying backend work is done, and add a
  `tests/check_*.py` for new backend logic.
- The owner logs in to the app themselves; never enter or read their password.
- Use the Edit tool for source changes, not shell heredocs.

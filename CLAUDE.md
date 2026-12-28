# Working on Throughline

Read `HANDOFF.md` (latest entries first) and `docs/WORKBENCH.md` before changing anything.

## The rule (decided 2026-12-28, D10)
Every change to Throughline is a step on its own board: `.throughline/plan.throughline-v1.json` (copied to
`plan.json` when it is the board in use). Pick the task, write or read its steps, do the work on a
`feat/*` branch (a worktree under `_wt/` keeps the running app untouched), run the tests, then
fast-forward `main`. Mark the step done with its result. No change lands from chat alone.

## Never
- Edit `ui/app.css`, `ui/app.js`, `ui/flow.js` with `rgba(` or `opacity`: the board is solid colours only (test/extension.test.js).
- Touch another branch's uncommitted work. Check `git status` in the main checkout first.
- Push: the owner pushes.

## Tests
`node --test` (about 130). Known sandbox-only failures: git-lock EPERM in subtasks/service tests when run from the cloud.

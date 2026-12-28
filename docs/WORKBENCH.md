# The workbench: one thread per task, one run per milestone

How Throughline runs a project for one person with sub-agents, without the agents writing over each
other and without any of them carrying more context than its own step. Built 2026-12-28; the code is
`core/workbench.js`, the tests `test/workbench.test.js`.

## The shape

```
project/
  .throughline/plan.json              the board
  .throughline/work/<TASK>/           the task's workspace
      session.json                    its own Claude Code session id (one thread per task, resumed every time)
  .throughline/mtos/<TASK>/brief.md   the Proctor brief for the task
  .throughline/mtos/milestone-<id>.*  the run of a milestone: drafts, merge order, Proctor brief
  .throughline/wt/<draft>/            a git worktree per editing sub-agent, on branch tl/<draft>
  .agent-terminal/drafts/*.json       what MTOS sends (one sub-agent each)
  .agent-terminal/results/*.json      what came back; the board imports them by itself
```

A task is a folder under the project. Its chat is one Claude Code session: **Insert prompt into
terminal** on the task page starts `claude --session-id <id>` the first time and `claude --resume
<id>` after, so the whole history of the task is one thread you can open again. The **History** tab
reads that thread (from Claude Code's own transcript) and every sub-agent's result on the task, in
time order: what was said, which tools ran, what changed.

## Three ways in, one board

| From | How | What it does |
|---|---|---|
| Throughline | Run on a milestone circle · Insert prompt · Send to MTOS | writes drafts / opens the task's thread / opens MTOS |
| MTOS | the Proctor sends the drafts | sub-agents work; results land in `.agent-terminal/results` |
| PowerShell | `node tools/mtos.js milestone m2`, `merge m2`, `run TASK`, `import` | the same, from a shell |
| Claude desktop app / Claude Code | the Throughline MCP server: `throughline_run_milestone`, `throughline_merge_milestone`, `throughline_task_history`, `throughline_set_step` … | the same, from a chat |

Results come back onto the board without a click: every board refresh imports any ended result
(a step passed → done, by "mtos"; failed → the result and why, step stays open).

## One milestone at a time

**Run** on a milestone circle (or on a stage circle: its tasks are the ones that start there)
writes the drafts of every open task in it at once. A task with a decision step stops at that
step and asks the owner; the rest run. Nothing is sent by Throughline: the Proctor in MTOS sends,
one task's drafts in order, different tasks side by side.

## Not writing over each other

Each editing draft gets its **own git worktree on its own branch** (`.throughline/wt/<draft>`,
`tl/<draft>`). The sub-agent's `folder` is that worktree, so it cannot see, let alone change, the
main working tree or another agent's files. When its result has passed, **Merge** on the circle
merges the passed branches in the run's order (`--no-ff`, one commit each, the step's id in the
message). A conflict stops the merge at that branch and leaves it for the owner; nothing after it
is touched. Merged worktrees can be pruned; the branches stay.

If the project is not a git repository, the old plan holds: each draft may edit only the files it
owns (`owns`), drafts that own the same file go one after the other, and the brief says so. Two
more plans, in case worktrees turn out heavy on a big repo: (a) one worktree per *task* instead of
per step, with the task's steps run in order inside it; (b) a scratch copy per agent (`git clone
--shared`) and a patch (`git diff`) as the result, applied by the owner. Neither is built.

## Context stays small

- A sub-agent's whole prompt is `taskText()`: the fixed rules, one line naming the project, task
  and step, the step's prompt, what it may edit, what done means, and how to end. ≤ 2,000
  characters by construction. It never sees other steps, other results, or the plan.
- The Proctor brief carries the table of drafts and the merge order, not their text.
- The owner's thread per task is the only long context, and it is the owner's to resume or not.
- A step that depends on another waits for that result instead of being handed it in advance.

## What is not built yet

- MTOS does not yet honour `branch`/`worktree` on a draft beyond using `folder`; that is enough
  for isolation. A "thought" stream richer than the result's `said` needs MTOS to write its pane
  transcript next to the result (`.agent-terminal/results/<draft>.log`); History will show it when
  it exists.
- The Claude desktop app has no API: its chats cannot be created from here. The MCP server is the
  way in; a desktop chat with the Throughline connector can read the board, run a milestone and
  mark steps.
- Steps have to exist before a run (Write prompts); a run on a milestone with no steps writes
  briefs and nothing else, and says so.

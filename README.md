# Throughline

**A board that plans and tracks a software project: it breaks the work into tasks and small steps, and shows the exact lines of code each change touched.**

It runs inside VS Code or in its own window. It works with Claude Code, and it needs no API key.

![The Flow view: each day is a circle, with its tasks around it, done on the left and to do on the right](docs/screenshots/flow.png)

## Download

The easiest way is the VS Code extension. It is one file, and you need nothing else.

1. Download the **`.vsix`** file (for example `throughline-0.16.0.vsix`) from the [latest release](https://github.com/Matthew-Hoke/throughline/releases/latest).
2. In VS Code, open the Extensions view (**Ctrl+Shift+X**), click **⋯** at the top, choose **Install from VSIX…** and pick the file.
3. Open your project folder in VS Code.
4. Click **◆ Make a plan** in the status bar at the bottom. If the folder already has a plan, the board opens by itself.

The **desktop app** has no one-click download yet. It runs from the code: see [Run it from the code](#run-it-from-the-code).

## What you can do

- **Plan.** Lay out a project as days, kinds of work (design, build, fix, release) and tasks. Claude can draft the whole plan from an end goal and a timeframe.
- **Break a task into steps.** Each step has a ready-to-copy prompt for a coding agent, a size in lines, and a check that says when it is done.
- **See the code.** Each step shows where its change goes and the lines it changed. Click any line number to open VS Code at that line.
- **Keep a change log.** Every change gets a note: what changed, why, which tasks it belongs to, and the files and line ranges it touched.
- **Let Claude Code update the board.** A connected Claude Code session can read the next step, log what it changed and tick the step off.
- **Share it.** The whole board is one file, `.throughline/plan.json`, kept in your project's git repo.

## How to use it

1. **Make or open a plan.** Click **◆ Make a plan**, type the end goal and how many days or weeks you have, then click **Analyse the project and make the plan**. It takes a few minutes and about $1 to $3 of Claude usage. You can also start empty with *Throughline: Create Plan in This Folder*.
2. **Look at Flow.** Each day is a circle. Its tasks sit around it. The **Next up** list, top right, gives the order of work.
3. **Open a task.** Click its shape. Its steps run top to bottom. Click a step to read its prompt or its code.
4. **Do the step.** Copy the prompt into Claude Code (or any coding agent), or let a connected Claude Code session take it.
5. **Log the change.** On **In progress** or **Commits**, log what you changed as a change note. A connected Claude Code session does this for you.

## Screenshots

All the pictures show "Pocket Pantry", a made-up demo project (see [Try the demo](#try-the-demo)).

**The task list.** Tasks in the order of work, each with its kind, its milestone, what it waits for and its size. The NEXT tag marks the first task of each role. A terminal button opens Claude Code in the project with the task's brief ready to paste.

![The List view: tasks in order of work with their state, size and NEXT tags](docs/screenshots/list.png)

**The pipeline layout.** The same plan turned on its side: milestones run down the left and the kinds of work are the columns. Flow | Pipeline switches between them, and the choice is saved in the plan.

![The Pipeline layout: milestones down the page, kinds of work across, with the open milestone at full size](docs/screenshots/pipeline.png)

**A task's own page.** The Overview tab shows what the task is for, when it is done and the next step. **Insert prompt into terminal** opens Claude Code on the task, and every later click resumes the same conversation; the History tab shows that conversation and what each sub-agent reported. **Task folder** opens the task's brief, steps and file copies in Explorer.

![The task page: the steps on the left, and the Overview tab with the done-when line, the next step and the Insert prompt, Task folder and Send to MTOS buttons](docs/screenshots/task.png)

**A task opened into its steps.** Each step shows its language, the agent that does it, its lines, and its prompt. Steps that don't wait on each other sit side by side.

![The task view: a vertical timeline of steps beside the opened step's prompt](docs/screenshots/task-steps.png)

**The code behind a step.** "Where the change goes" shows the lines as they are now. "Changed" lists what the step changed. *Open in VS Code* jumps there.

![A step's Code tab: where the change goes in app.js and store.js, with the uncommitted lines below](docs/screenshots/step-code.png)

**Every change, what it touched and why.** A change note comes from a commit, or from a snapshot of work you haven't committed yet.

![The Changes page with one change note opened to its files and line ranges](docs/screenshots/changes.png)

**Timeline.** One band per kind of work. Today is shaded and releases are marked.

![The Timeline page with four bands over ten days](docs/screenshots/timeline.png)

**Light theme.** The Light button in the top bar switches the board to a cream background; Dark switches back.

![The Flow view on the light theme](docs/screenshots/flow-light.png)

## The pages of the board

| Page | What it shows |
|---|---|
| Flow | Days as circles with their tasks around them. A task's size is its lines of work. Scroll to zoom, drag to move, click a circle to zoom into that day, press F to fit. Flow | Pipeline switches to the pipeline layout (milestones down, kinds of work across). |
| List | Tasks in the order of work, with role, milestone, what each waits for, state and size. A terminal button opens Claude Code on the task. |
| Task view | One task over the whole window: its steps, each step's prompt and code, and **Changes you want** (Claude rewrites the prompt with your changes, or adds them word for word). **Break into steps with Claude** writes 6 to 12 steps. |
| Status | The day you're on, the latest news, progress, what's waiting on you, and the decisions the plan rests on. |
| Map | Kind of work → task → release. |
| Timeline | All days, one band per kind of work. |
| Days | A card per day. Change a task's status on its card. |
| Reference | Tables and notes that came with the plan. |
| In progress | Everything that differs from the last commit. Open a file to see its changed lines, then log them as a change note. |
| Changes | One entry per change: what, why, tasks, files and line ranges. |
| Commits | Recent commits with their files and lines. Log one as a change note to give it a why. |
| Claude | Propose tasks for a goal, or ask anything about the plan and the code. |

## What you need

- **Windows.** Throughline is built and tested on Windows.
- **VS Code 1.90 or newer**, for the extension.
- **Claude Code, signed in** (optional). Without it the board still works, but the Claude buttons do nothing.
- **Node.js 22 or newer and git**, only to run it from the code or use the desktop app.

## Try the demo

You need Node.js and git. This builds a small made-up project with a board, then opens it in the desktop app:

```
npm install
node examples/demo/make-demo.js
npm run app -- --project test/.tmp/demo-project
```

The demo is a git repo with five commits and 13 tasks. One task, "Undo a delete", is half done. Run `make-demo.js` again to start over.

## Run it from the code

```
git clone https://github.com/Matthew-Hoke/throughline.git
cd throughline
npm run setup
```

`npm run setup` builds the extension and installs it in VS Code, replacing any older version. For the desktop app, run `npm install` once (it downloads Electron), then `npm run app`, or double-click `Throughline.cmd`. Add `-- --project <folder>` to open a project straight away.

| To do this | Run this in the `throughline` folder |
|---|---|
| Install or reinstall the VS Code extension | `npm run setup` |
| Get the newest version and reinstall it | `npm run update` |
| Open the desktop app (after `npm install` once) | `npm run app`, or `Throughline.cmd` |
| Only build the extension file | `npm run package:vsix` (writes `dist/throughline-<version>.vsix`) |
| Run the tests | `npm test` |

## Update

- **Installed the .vsix?** Download the newer one from the [latest release](https://github.com/Matthew-Hoke/throughline/releases/latest) and install it the same way. It replaces the old one.
- **Cloned the code?** Run `npm run update`. It pulls the newest code, then builds and installs the extension again. If it says the dependencies changed, run `npm install` before the desktop app.

Then run **Developer: Reload Window** (Ctrl+Shift+P) in any VS Code window that was already open.

## Open a board someone shared

Clone their project and open its folder in VS Code (or pick it with **Open folder…** in the desktop app). `git pull` gets the latest board. To share your changes, commit `.throughline/plan.json` and push. Pull before you edit and push soon after, or two people's edits will clash in that file.

## Connecting Claude Code

Throughline talks to Claude in two directions. Both use the Claude Code login you already have.

1. **The board asks Claude.** *Make a plan*, *Break into steps*, *Ask Claude* and *Propose tasks* run Claude Code in the background (`claude -p`). Claude may only read the project (Read, Grep and Glob), never change it. Each call loads no extra servers or skills, so it costs a few cents.
2. **Claude updates the board.** In VS Code, run *Throughline: Connect Claude Code (MCP)*. Or run this in your project folder:

   ```
   claude mcp add throughline -- node "<Throughline folder>/mcp/server.js" --root "<project folder>"
   ```

   Then tell Claude something like "do the next Throughline step".

## Where your plan is saved

- `.throughline/plan.json` in your project holds the whole plan: kinds of work, releases, tasks, steps, status and change notes. Commit it with the project, so the plan has history.
- `.throughline/diffs/` holds snapshots of uncommitted code that a change note was logged from. Notes linked to a commit read their lines from git instead.
- A plan can point at code in another folder with `"repo": "<relative path>"`.

## Safety

- Nothing listens on a network port. The desktop app serves the page from a private `tl://` address, and VS Code uses its own panel.
- The board page can't run inline scripts or connect anywhere outside. It reaches files only through a fixed list of requests, and every path and commit id is checked first.
- The desktop app keeps its window settings in `.app-data/` inside the Throughline folder, not in your user profile.
- The board shows no author names, so a board can be shared.

## How the code is organized

The board is one web page (`ui/`). The VS Code extension (`vscode/`) and the desktop app (`app/`) both show that page and pass its requests to one shared engine (`core/service.js`), which reads and writes the plan file and reads git. `mcp/server.js` lets Claude Code sessions use the same engine. There are no packages to install except Electron for the desktop app.

For a plain-words tour of every folder and file, and where to look to change something, read **[CODEBASE.md](CODEBASE.md)**.

## License

All rights reserved. The code is public to read, not to copy, reuse or sell. See [LICENSE](LICENSE).

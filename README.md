# Throughline

A board for mapping out, planning and tracking a software project. Throughline breaks a plan into tasks, and each
task into small steps that each come with a prompt for a coding agent. It shows the exact lines of code each change
touched, and any line number opens VS Code at that line. It works with Claude Code but does not need an API key.

![The Flow view: days as circles, tasks around them, done on the left and to do on the right](docs/screenshots/flow.png)

## The apps

Throughline is one board that runs in two places. Both read and write the same file,
`.throughline/plan.json`, in your project folder, so you can switch between them.

- **VS Code extension.** The board opens as a panel inside the editor. It opens by itself when a folder with a plan
  is opened. A folder without a plan gets a **◆ Make a plan** button in the status bar. Commands (Ctrl+Shift+P):
  *Throughline: Open Board*, *Make a Plan with Claude*, *Create Plan in This Folder*, *Connect Claude Code (MCP)*,
  *Log Uncommitted Change*. Clicking a file or line number on the board jumps to it in the editor.
- **Desktop app.** The same board in its own window (Electron), for when VS Code isn't open. Use **Open folder…**
  to pick a project. Line numbers still open VS Code at that line.

Two more pieces connect coding agents to the board:

- **MCP server** (`mcp/server.js`). Claude Code sessions use it to read the plan, get the next step's prompt, log
  what they changed, and mark steps done. Each connected session shows up on the board as a small figure on the
  task it is working on.
- **Command line** (`tools/board.js`). Join a task, mark steps active or done, and run a step's check command,
  from any terminal.

## Screenshots

All screenshots show the made-up demo project in `examples/demo` (see [Try it](#try-it-with-the-demo)).

**A task opened into its steps.** Each step has its language, the agent that does it, its lines added and deleted,
and a prompt you can copy. A step can wait on another, so two steps can sit side by side.

![Task view: a vertical timeline of steps beside the opened step's prompt](docs/screenshots/task-steps.png)

**The code behind a step.** "Where the change goes" shows the lines as they are now, and "Changed" shows what
changed for the step. Click *Open in VS Code* to jump there.

![A finished step's Code tab, showing the changed lines of store.js](docs/screenshots/step-code.png)

**Every change, what it touched and why.** Each change note links its tasks and files with line ranges. It is
read from a commit or from a snapshot of uncommitted work.

![The Changes page with one change note opened to its files and line ranges](docs/screenshots/changes.png)

**Timeline.** One band per kind of work. Today is shaded and releases are marked.

![The Timeline page with four bands over ten days](docs/screenshots/timeline.png)

## What's on the board

| Page | What it shows |
|---|---|
| Flow | Each day (or stage) is a circle, with a ring showing how much is done. Its tasks sit around it, done on the left and to do on the right. Each task's size shows its lines of work, real once done and estimated before. Scroll to zoom, drag to move, click a circle to zoom into that day, press F to fit. A "Next up" list gives the order of work. **Write prompts for tasks…** lists the open tasks with no steps: tick the ones you want (or All, or Due now) and Claude writes their steps and prompts in the background, about $1–2 a task. Nothing is written by itself. The same list is in Plan settings. |
| Task view | Click a task to open it over the whole window. Its steps run top to bottom. Opening a step shows its prompt (Copy, Edit, Undo last rewrite), its code (where the change goes, and the lines changed), and **Changes you want** (Claude rewrites the prompt with your changes, or adds them word for word). "Break into steps with Claude" writes 6 to 12 small steps from the code. Related tasks are listed on the left. |
| Status | The day you're on, the latest news, progress overall and per kind of work, what's waiting on you, and the decisions the plan rests on. |
| Map | Kind of work → task → release. Below it, the **project map**: what kind of project the code is (one of ten, read from its files and manifests, no Claude usage), the evidence, how that kind differs from the others and its common mistakes, and which parts of the proven layout for it are in place or missing. It states facts and gives no verdict. *This is a…* corrects the kind, *Check again* reads the files again, and *Add restructure tasks to plan* adds one task for each missing part, as normal tasks (once; only when the board is sure of the kind). Whether the structure suits your goal is Claude's call: it judges that when it makes a plan, and **Check fit with Claude** asks it any time (one Claude call). Claude reads the code, says why in a note shown here, and proposes restructure tasks only if the goal needs them, for you to pick. |
| Timeline | All days, one band per kind of work. |
| Days | A card per day. Change a task's status on the card. |
| Reference | Tables and figures that came with the plan. |
| In progress | Everything that differs from the last commit, grouped by folder. Open a file to see its changed lines, then log the files as a change note. |
| Changes | One entry per change: what changed, why, linked tasks, and the files with their line ranges. |
| Commits | Recent commits with their files and lines. Log any of them as a change note to give it a why. |
| Claude | Propose tasks for a goal, or ask anything about the plan and the code. |

## Install

Claude Code is optional: without it, the board works but the Claude buttons do nothing. Throughline is built and
tested on Windows.

### VS Code extension: download one file (nothing else needed)

1. Download `throughline-<version>.vsix` from the [latest release](https://github.com/Matthew-Hoke/throughline/releases/latest).
2. In VS Code, open the Extensions view (Ctrl+Shift+X), click **⋯** at the top, choose **Install from VSIX…** and
   pick the file.
3. Open a folder that has a `.throughline/plan.json`. The board opens by itself.

### From the code: extension and desktop app

You need [Node.js](https://nodejs.org) 22 or newer and git.

```
git clone https://github.com/Matthew-Hoke/throughline.git
cd throughline
npm run setup
```

`npm run setup` builds the extension and installs it in VS Code. If an older version is installed, it replaces it.
For the desktop app, also run `npm install` once (it downloads Electron), then `npm run app` (or `Throughline.cmd` on
Windows). Add `-- --project <folder>` to open a project straight away.

## Update

- **Downloaded the .vsix?** Download the newer one from the [latest release](https://github.com/Matthew-Hoke/throughline/releases/latest)
  and install it the same way. It replaces the old version.
- **Cloned the code?** Run `npm run update` in the `throughline` folder. It pulls the newest code, then builds and
  installs the extension again. If it says the dependencies changed, run `npm install` before the desktop app.

After an update, run **Developer: Reload Window** (Ctrl+Shift+P) in any VS Code window that is already open.

## Open a board someone shared

A board is one file, `.throughline/plan.json`, kept in the project's git repo. Clone that repo and open its folder
in VS Code, or pick it with **Open folder…** in the desktop app. `git pull` gets the latest board. To share your
changes, commit `.throughline/plan.json` and push. Pull before you edit and push soon after: two people editing the
board at the same time will get a merge conflict in that file.

## Try it with the demo

```
npm install
node examples/demo/make-demo.js
npm run app -- --project test/.tmp/demo-project
```

`make-demo.js` builds "Pocket Pantry", a tiny made-up web app, as a git repo with five commits and a board.
One task, "Undo a delete", is half done, with five steps. Run it again to start over.

## Commands

| Do | Command (in the `throughline` folder) |
|---|---|
| Install or reinstall the VS Code extension | `npm run setup` |
| Get the newest version and reinstall | `npm run update` |
| Desktop app (after `npm install` once) | `npm run app`, or `Throughline.cmd` on Windows |
| Only build the extension package | `npm run package:vsix`, which writes `dist/throughline-<version>.vsix` |
| Tests | `npm test` |

## No plan yet? Claude makes one

Open a folder that has no plan: use **Open folder…** in the desktop app, or the **◆ Make a plan** button in VS Code.
Give the end goal and a timeframe. Claude reads the project and lays out a plan: kinds of work, releases with
dates, tasks on their days with sizes and checks, what is already done, and open questions. It takes a few minutes
and about $1 to $3 of Claude usage. You can change everything afterwards.

## The connection to Claude

Throughline talks to Claude in two directions. Both use the Claude Code login you already have.

1. **The board asks Claude.** "Make a plan", "Break into steps", "Ask Claude" and "Propose tasks" run Claude Code
   headless (`claude -p`). Claude can read the project (Read, Grep and Glob only) and can't change anything. Each
   call loads no MCP servers or skills and uses a short prompt, so it costs a few cents.
2. **Claude updates the board.** Connect the MCP server with *Throughline: Connect Claude Code (MCP)* in VS Code, or
   run this in your project folder:

   ```
   claude mcp add throughline -- node "<Throughline folder>/mcp/server.js" --root "<project folder>"
   ```

   Then tell Claude something like "do the next Throughline step" or "log each finished step on the Throughline
   board".

## Where things live

- `.throughline/plan.json` in your project holds the whole plan: kinds of work, releases, tasks, steps, status and
  change notes. Commit it with the project so the plan has history.
- `.throughline/diffs/CH-n.patch` holds the snapshot of uncommitted code a change note was logged from. Notes linked
  to a commit read their lines from git instead.
- A plan can point at code in another folder with `"repo": "<relative path>"`.

## Safety

- Nothing listens on a network port. The desktop page is served from a private `tl://` scheme, and the VS Code
  panel uses VS Code's own webview.
- The board page has a strict content policy: no inline scripts and no outside connections. It reaches files only
  through a fixed list of requests, and every path and commit id is checked first: no `..`, no absolute paths, and
  no option-like ids.
- The desktop app keeps its window profile in `.app-data/` in this folder, not in your user profile.
- The board shows no author names, so a board can be shared.

## Folder map

| Folder | What it is |
|---|---|
| `core/` | Plan file, git reader, diff parser, Claude bridge, importer, project map (`architecture.js` and its data, `architectures.json`), and the request handler both apps use |
| `ui/` | The board itself (HTML, CSS, JavaScript; IBM Plex fonts under the SIL Open Font License) |
| `app/` | Desktop app (Electron) |
| `vscode/` | VS Code extension |
| `mcp/` | MCP server for Claude Code sessions |
| `skills/` | The rules used to write step prompts, and a lab for testing changes to them |
| `brain/` | Fixed rules sent with every prompt, plus reference notes (plain markdown; readable as an Obsidian vault) |
| `tools/` | Command line tools: `setup.js`, `board.js`, `make-vsix.js`, `skill-lab.js`, `import-tracker.js` and more |
| `examples/demo/` | The demo project builder |
| `test/` | `npm test` |

## License

MIT. See [LICENSE](LICENSE).

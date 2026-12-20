# How the Throughline code works

A plain-words tour of the code: what each part does, how the parts talk to each other, and where to look when you want to change something. For what Throughline is and how to install it, see [README.md](README.md).

## The big picture

Throughline is **one web page** shown in **two windows**, with **one engine** behind it.

```
   VS Code panel  (vscode/extension.js)        Desktop window  (app/main.js)
              \                                     /
               \      the board page (ui/)         /
                \     same files in both          /
                 v                               v
            core/service.js  ← the one engine: every request goes through it
              |        |          |            |
         plan file    git     Claude Code   skills/ and brain/
      (core/plan.js) (core/git.js) (core/claude.js)  (prompt rules)
                 ^
                 |
          mcp/server.js  ← Claude Code sessions use the same engine to update the board
```

- The **page** (`ui/`) draws the board. It has no access to files. It sends requests such as `task.status` or `git.log` and gets answers back.
- The **hosts** (`vscode/` and `app/`) only carry those requests to the engine and send events back, like "the plan file changed".
- The **engine** (`core/service.js`) does the real work. It reads and writes `.throughline/plan.json`, reads git, and asks Claude Code.
- The **MCP server** (`mcp/server.js`) lets a Claude Code session read the plan and log its own changes through the same engine.

Throughline has no dependencies except Electron, which only the desktop app needs. Everything else is plain Node.js.

## What happens when you open a board

1. **A host starts.** VS Code loads the extension when a folder has a `.throughline/plan.json`, or after start-up. The desktop app starts with `npm run app`.
2. **It picks the project folder.** VS Code takes the folder with a plan, else the open file's folder, else the first workspace folder. The desktop app takes `--project <folder>`, else the last folder it opened.
3. **It makes the engine.** `createService({ root })` in `core/service.js` gives one `handle(method, params)` function for that folder.
4. **It shows the page.** VS Code puts `ui/index.html` in a webview panel. The desktop app serves `ui/` from a private `tl://app` address, so nothing listens on a network port.
5. **The page asks for the plan.** `ui/app.js` finds which host it is in (VS Code's `acquireVsCodeApi`, or the app's `window.throughlineHost`) and sends its first requests.
6. **The host passes them on.** Methods that start with `host.` (open a folder, open a file in VS Code) are handled by the host. Everything else goes to `service.handle`.
7. **The board stays live.** Each host watches `plan.json`. When it changes, for example because a Claude Code session logged a change, the host sends `plan-changed` and the page redraws.

## Folder map

| Path | What it is |
|---|---|
| `README.md` | What Throughline is, how to download, install and use it. |
| `CODEBASE.md` | This file. |
| `package.json` | Name, version, VS Code commands and settings, and the `npm run` scripts. |
| `Throughline.cmd` | Double-click to start the desktop app on Windows. |
| `ui/` | The board page itself: HTML, CSS and JavaScript, plus the IBM Plex fonts. |
| `core/` | The engine: plan file, git, diffs, Claude, steps, and the logs the prompt lab learns from. |
| `vscode/` | The VS Code extension. |
| `app/` | The desktop app (Electron). |
| `mcp/` | The MCP server that Claude Code sessions connect to. |
| `skills/` | The rules used to write each step's prompt, and a lab for testing changes to them. |
| `brain/` | Fixed rules sent with every prompt, plus reference and research notes (plain markdown). |
| `tools/` | Command-line tools: install, package, board updates from a terminal, and the prompt lab. |
| `examples/demo/` | Builds the made-up "Pocket Pantry" demo project used for the screenshots. |
| `test/` | The tests (`npm test`). |
| `docs/screenshots/` | The pictures in the README. |

### `ui/`: the board page

| File | What it does |
|---|---|
| `index.html` | The page shell. Its content policy allows no inline scripts and no outside connections. Loads the scripts below in order. |
| `app.js` | The main board: talks to the host, keeps the page state, and draws every page except Flow and the task view (Status, Map, Timeline, Days, Reference, In progress, Changes, Commits, Claude). |
| `flow.js` | The Flow view: day circles, task shapes sized by lines of work, curved links, zoom and drag, the "Next up" list. |
| `steps.js` | The task view: the steps timeline, the focus card with prompt, code and "Changes you want". |
| `pets.js` | The 16×16 pixel figures that show who is working on which task. |
| `icons.js` | Small line icons for statuses and kinds of work. |
| `app.css` | All the styling. |
| `fonts/` | IBM Plex Sans and Mono (SIL Open Font License). |

### `core/`: the engine

| File | What it does |
|---|---|
| `service.js` | **The one request handler.** Every button on the board becomes a method here (`task.upsert`, `change.logCommit`, `claude.breakdown`, about 50 in all). It also runs the background queue that writes steps for every open task. |
| `plan.js` | Loads, checks, fills in and saves `.throughline/plan.json`. Saves are safe: it writes a temporary file and renames it, and a revision number stops a whole-plan edit from overwriting a newer file. |
| `subtasks.js` | Steps inside a task: their order (`after`), language, size, prompt, checks, and older prompt versions for undo. |
| `git.js` | Read-only git: commits, the files and lines each one touched, and uncommitted work. It never writes to the repo. |
| `diff.js` | Turns `git diff` output into files, chunks and lines, each with its old and new line number. |
| `claude.js` | Runs Claude Code headless (`claude -p`) with read-only tools (Read, Grep, Glob) and a short prompt, about 4K tokens of setup per call. Writes plans, breakdowns, estimates and answers. |
| `skills.js` | Loads the prompt rules a step prompt is written with: `skills/<name>/SKILL.md`, its adopted notes, and `brain/rules/`. |
| `results.js` | Appends to `.throughline/results.jsonl`: which prompt each step got and what came of it. |
| `promptedits.js` | Appends to `.throughline/prompt-edits.jsonl` when the owner rewrites a prompt, so the lab can learn from it. |
| `skilllab.js` | The prompt lab: test a copy of a skill against the live one with a blind judge, and only promote a clear winner. |
| `cases.js` | Past prompt faults kept as free tests for new breakdowns. |
| `drift.js` | Warns when prompts are now written by a model the rules were never tested on. |
| `importer.js` | Turns an older live-tracker HTML page into a Throughline plan. |

### Hosts and connections

| File | What it does |
|---|---|
| `vscode/extension.js` | The extension: board panel, `◆` status-bar count (or **◆ Make a plan**), the five commands, file watching, and opening a file at a line. |
| `vscode/icon.svg` | The extension's icon. |
| `app/main.js` | The desktop app: window, `tl://` page server, menus, **Open folder…**, opening files in VS Code, and `--screenshot` runs for the README pictures. |
| `app/preload.js` | The only bridge from the page to the app: one request call and one event stream. |
| `mcp/server.js` | MCP server with no dependencies. Gives Claude Code 10 tools: `throughline_read`, `throughline_read_task`, `throughline_next_step`, `throughline_plan_steps`, `throughline_set_step`, `throughline_set_task`, `throughline_set_status`, `throughline_add_task`, `throughline_log_change`, `throughline_working`. |

### `tools/`

| File | What it does |
|---|---|
| `setup.js` | `npm run setup` and `npm run update`: (pull,) build the `.vsix`, install it in VS Code. |
| `make-vsix.js` | Builds `dist/throughline-<version>.vsix` as a plain zip, with no packaging tool needed. |
| `board.js` | Update the board from any terminal: join a task, mark a step active or done, leave. |
| `import-tracker.js` | Imports an old tracker page into a plan. |
| `skill-lab.js` | The prompt lab's command line (`run`, `clone`, `test`, `promote`…). Costs real Claude usage. |
| `prompt-tuner.js` | Reads the owner's prompt edits and proposes rules for the lab. |
| `brain.js` | Writes a daily note into `brain/logs/` and searches the brain notes. |
| `ab-breakdown.js`, `ab-score.js`, `case-score.js` | Compare two versions of the prompt rules on the same task. |
| `import-results.js`, `hold-manifest.js` | Housekeeping for the result log and held results. |

### `skills/` and `brain/`

These are plain text, not code, but they shape every step prompt.

- `skills/step-prompter/` holds the rules for writing step prompts: `SKILL.md` plus dated notes in `knowledge/`. Only notes marked `status: adopted` are sent.
- `skills/active.json` can point the board at a trial copy (`step-prompter-experimental`).
- `brain/rules/` holds rules that are always sent first and never tested away.
- `brain/references/` and `brain/research/` are notes for people and the lab. They are not sent to Claude.

See [skills/README.md](skills/README.md) and [brain/README.md](brain/README.md) for more.

## Where data is saved

Everything about a project lives in **that project's** `.throughline/` folder:

| File | What it holds |
|---|---|
| `plan.json` | The whole board: kinds of work, releases, tasks, steps, status, change notes, workers. Commit it with your project. |
| `diffs/CH-n.patch` | A snapshot of uncommitted code for a change note. Notes linked to a commit read git instead. |
| `results.jsonl` | Every prompt a step got and every result. Added to, never rewritten. |
| `prompt-edits.jsonl` | Every time the owner changed a written prompt. |
| `prompt-preferences.json` | The owner's standing prompt preferences for this project. |
| `autoplan.json` | Which window is running the background step-writing queue. |

The desktop app keeps its own settings (last folder, window) in `.app-data/` inside the Throughline folder. Screenshot runs use `test/.tmp/app-profile` instead.

## The most important files, in more detail

**`core/service.js`** is the heart. Each board action is one entry in a `methods` table. A method checks the request (paths can't contain `..` or be absolute, commit ids must look like commit ids), then loads the plan, makes the change and saves it, bumping the plan's revision number. When the board saves the whole plan at once, it sends the revision it loaded; if the file is newer, the save is refused with "The plan changed on disk" instead of overwriting it. Read this file first: it tells you everything the board can do.

**`core/plan.js`** defines the plan file. `normalize()` fills in missing fields and drops bad ones, so an old or hand-edited `plan.json` still opens. `mutate()` is "load, change, save" in one step.

**`core/claude.js`** is every call to Claude. It finds the `claude` command, starts it with read-only flags, sends a short system prompt, and reads back JSON. To change what Claude is asked, look here. To change the rules for step prompts, edit `skills/step-prompter/` instead.

**`ui/app.js`** is the page's brain. It sets up the host bridge, keeps state in `S`, and has one draw function per page. Clicks are handled through `data-act` attributes on buttons.

**`ui/flow.js`** and **`ui/steps.js`** are the two big views. Flow lays out circles and shapes and handles zoom and drag. Steps lays out the task view so that nothing scrolls: text shrinks to fit, and long prompts open in a dialog.

**`mcp/server.js`** speaks the MCP protocol over stdin and stdout by hand, as newline-separated JSON. Each tool is a thin wrapper around a `service.handle` call.

## Tests

```
npm test
```

This runs every `test/*.test.js` file with Node's own test runner. No packages are needed. There are about 115 tests (3 are skipped in a fresh clone, because they need example files that aren't published), covering the plan file, git and diff reading, the service methods, steps, the MCP server, the extension, the prompt lab, and the logs. Tests build their scratch projects in `test/.tmp/` (git-ignored) and never touch your real boards. `test/helpers.js` holds the shared setup, including a test client for the MCP server.

Tests never call the real Claude: the model calls are swapped for stand-ins.

## To change X, look at Y

| To change… | Look at… |
|---|---|
| How a page looks | `ui/app.css`, then the page's draw function in `ui/app.js` |
| The Flow view | `ui/flow.js` |
| The task and step view | `ui/steps.js` |
| What a button does | Find its `data-act` in `ui/app.js`, then the method it calls in `core/service.js` |
| What is saved in the plan | `core/plan.js` (`normalize`) and `core/subtasks.js` for steps |
| What Claude is asked, or its flags | `core/claude.js` |
| How step prompts are written | `skills/step-prompter/SKILL.md` and its `knowledge/` notes |
| Rules sent with every prompt | `brain/rules/` |
| A VS Code command or setting | `package.json` (`contributes`) and `vscode/extension.js` |
| The desktop window or menus | `app/main.js` |
| What Claude Code sessions can do on the board | `mcp/server.js` |
| What goes into the `.vsix` | `tools/make-vsix.js` |
| The demo project | `examples/demo/make-demo.js` |

## Retaking the README screenshots

After `npm install` once:

```
node examples/demo/make-demo.js
mkdir test/.tmp/shots
node_modules/electron/dist/electron.exe app/main.js --project test/.tmp/demo-project --screenshot test/.tmp/shots/board.png
```

The window stays hidden. It saves one picture per page (`board-flow.png`, `board-1.png`…). Add `--click "<selector> >> <selector>"` to click through to a view first, for example to open a task. Delete `test/.tmp/app-profile` first, because it remembers the last open task.

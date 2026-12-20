# Throughline v1 plan: ready to test on my projects

Written 2026-12-19, before building any of the redesign. Lives beside the skills plan (`.throughline/plan.throughline-skills.json`); the board file for this plan is `.throughline/plan.throughline-v1.json`.

## What v1 means

Throughline runs on five of my projects every day for two weeks, and every action leaves a record the lab can learn from. The redesign is in service of that. If a step does not get us closer to data from real use, it is v2.

Five projects: Thrash Fighters (Godot game), HopUp Alarm (mobile), colorroom (web), MatthewLab (desktop/offline page), padscreen (desktop tool). Between them they cover five of the ten architecture types.

## Where things stand

- Self-updating loop: fixes 1, 2, 3, 6, 7 built; the judge has never been calibrated on the real model; prompts still log the model as "default".
- Project map: detection for 10 types, fit against one layout per type, framework conventions, goal-based fit check. Review of Dec 18 fixed recs 1, 3, 4, 8; recs 2, 5, 6, 7 open. Commit c483318 on `project-mapping` is unpushed.
- Two clones in one folder (outer on main, inner on project-mapping). This has already cost an afternoon.
- Design: a canvas with six pages; the Combined system is the one we are building (paper, ink, cobalt and moss, Fraunces for the day number, title and Now line, Inter elsewhere, rail and side column, Flow v2 circles and cards, light and dark).
- Brain vault, result log, prompt edits, verify-by-command, drift tracking: in and tested.

## Order, and why

Model before skin before screens. The boards show four things the plan cannot store today (where a task lives, its size, its code, the lanes for a type). Building the screens first would mean faking them.

| Week | Milestone | Gate | What is true at the end |
|---|---|---|---|
| 1 | Clean slate | yes | One clone, pushed, calibrated, model set; the mtos adapter in and tested. |
| 2 | System and model | yes | Tokens and fonts in the repo; plan stores where, size, code, states; lanes per type; old plans migrate; data inventory written; 200 labelled repos and generator trees collected. |
| 3 | New skin | no | The whole app wears the new theme, light and dark, with the rail and side column; nothing redesigned yet. |
| 5 | New screens | yes | Flow v2, the lane board, the Task screen, stat strip, Next up; Run in mtos, decision cards and the pop-out; other tabs re-skinned; VS Code parity; restructure history and work sizes researched. |
| 6 | Learning on | no | Architecture outcomes, holds, reviews and baselines are logged; one export command. |
| 7 | On five projects | yes | Start from a goal, import from markdown, detection checked on the five, installer, error states; all five installed. |
| 10 | Test window closes | yes | Fourteen days of use, criteria met or not, export run, retro written, v2 backlog ordered. |

## The team, as a company would staff it

One person does all of this today. Naming the roles says which hat each task wants, and which tasks only the owner can wear.

| Role | Owns | Tasks |
|---|---|---|
| **Product manager** | owns the goal, the test criteria, what is in and out of v1 | HOUSE-5, DATA-0, RES-6, TEST-1, TEST-2, LATER-2, LATER-3, LATER-4 |
| **Tech lead / architect** | owns the data model, the module boundaries, every decision step | MODEL-1, MODEL-3, MODEL-5, MTOS-2, LATER-1 |
| **Product designer** | owns the design system, every screen, the laptop pass, error states | DESIGN-1, DESIGN-2, DESIGN-3, DESIGN-4, ONBOARD-5 |
| **Front-end engineer** | owns ui/: theme, shell, Flow v2, lane board, Task screen | UI-1, UI-2, UI-3, UI-4, UI-5, UI-6, UI-7, UI-8, MTOS-3 |
| **Platform engineer** | owns core/: plan, architecture, service, mtos adapter, migrations | MODEL-2, MODEL-4, MTOS-1, MTOS-4, ONBOARD-1, ONBOARD-2, ONBOARD-3, ONBOARD-6 |
| **Data engineer** | owns the result log, export, baselines, the labelled sets | DATA-1, DATA-2, DATA-3, DATA-4, DATA-5, MTOS-6 |
| **Research engineer** | owns the brain notes, generator trees, restructure history, work sizes | RES-1, RES-2, RES-4, RES-5, RES-7, RES-8 |
| **QA / test engineer** | owns the test suites, the scorecard, the test protocol | RES-3, TEST-3, TEST-4 |
| **Release / DevOps** | owns the installer, backups, one clone, pushes | HOUSE-2, ONBOARD-8, ONBOARD-4 |
| **Technical writer** | owns HANDOFF, docs/, the onboarding page, the data policy | ONBOARD-7, TEST-5 |
| **Security and privacy reviewer** | owns the mtos key rules, what leaves the machine, the export contents | RES-9, MTOS-5 |
| **You (the owner)** | the only one who can push, pay, calibrate, and decide architecture | HOUSE-1, HOUSE-3, HOUSE-4, MTOS-7 |

Decision steps go to the owner by design: when a step changes structure, a contract, or removes something, mtos stops and the board asks. Everything else is meant to run without you watching.


## Tasks


### Housekeeping
_Clear the desk: one clone, pushed, calibrated_

- **HOUSE-1 Push project-mapping** (week 1 · You (the owner)) — done when: `git log origin/project-mapping` shows c483318 and later; nothing unpushed in either clone. From the inner clone: `git push origin project-mapping`. The sandbox cannot push, so this is yours.
- **HOUSE-2 One working copy** (week 1 · Release / DevOps) — done when: One Throughline folder on disk, branch main, project-mapping merged, HANDOFF says so. Merge project-mapping into main, delete the inner clone, point VS Code and the Electron app at the one folder. Two clones in one folder caused the half-switched checkout on Dec 18.
- **HOUSE-3 Calibrate the judge on the real model** (week 1 · You (the owner)) — done when: Two calibration files (same-model, other-model) and both noise numbers in HANDOFF. `node tools/skill-lab.js calibrate`, then with `--judge-model`. ~$2 each. FOUND-3 on the skills board; everything in the lab is a guess until this runs.
- **HOUSE-4 Set the model, settle active.json** (week 1 · You (the owner)) — done when: Board settings name a model; prompts stop logging as "default"; active.json either deleted or deliberately kept. Decide whether step-prompter-experimental stays live or the split v2.5 goes live.
- **HOUSE-5 Triage review recs 2, 5, 6, 7** (week 1 · Product manager) — done when: Each has a task here or a line in HANDOFF saying why not. Rec 5 (detection on real projects) becomes ONBOARD-3. Rec 2, 6, 7 get a yes/no each.

### Design system
_Tokens, type, components, written down once_

- **DESIGN-1 Design system doc and theme tokens** (week 2 · Product designer) — done when: `docs/design-system.md` and `ui/theme.css` exist; light and dark token sets; the Combined boards can be rebuilt from them. Paper/ink/hair/panel/rail; cobalt and moss at two values each; radii 16/10/8; the three Fraunces uses; Inter sizes; card states solid/outlined/dashed/Now; the Chae rules that apply (one action colour, red = alert only, no truncation, 4.5:1).
- **DESIGN-2 Self-host Fraunces, Inter, Lucide subset** (week 2 · Product designer) — done when: No Google Fonts request; fonts load offline like Plex does today; 8 Lucide icons as inline SVG. The app runs offline on a desktop; a font CDN is a bug.
- **DESIGN-3 Component sheet: canvas to code map** (week 2 · Product designer) — done when: One canvas page lists every component with its CSS class and file. Rail item, side panel, Now panel, stat chip, card (4 states), milestone circle, release circle, connector, button (2), fit row, step row, prompt block.
- **DESIGN-4 Laptop pass at 1280 by 800** (week 3 · Product designer) — done when: Flow v2 and Task fit a 13-inch screen without the side column collapsing. Day number drops to 72px, stage scrolls, side column 300px. Designed on the canvas before built.

### Data model
_What the plan must store before the UI can show it_

- **MODEL-1 task.where and lanes per type** (week 2 · Tech lead / architect) — done when: `task.where` saved and read; `architectures.json` has `lanes` for all 10 types; tests cover both. Lanes are the first four top-level folders of each type's layout tree. `where` is a folder path, set by Claude when it writes steps and editable by hand.
- **MODEL-2 task.size and task code** (week 2 · Platform engineer) — done when: Each task has `size` (lines of work, estimated) and a derived code like SIM-24; tests cover the counter. Size comes from the existing line estimate per task. Code = lane prefix + counter; never typed.
- **MODEL-3 Plan migration v1 to v2 with tests** (week 2 · Tech lead / architect) — done when: Old plan.json files open with no data loss; missing fields get defaults; `node --test` green. Missing `where` means the unassigned lane; missing `size` means 3; `milestone` is the existing window id.
- **MODEL-4 Lanes found in this repo** (week 2 · Platform engineer) — done when: `architecture.js` returns the type's lanes with found/missing and the real folder that matched. The lane board shows `game/` not `features/` when that is what the repo has; a missing lane is drawn empty with the suggestion.
- **MODEL-5 Task states incl. hold, with reasons** (week 2 · Tech lead / architect) — done when: States done / wip / now / ahead / hold; a hold needs a reason; reasons are logged. BOARD-3 from the skills board, moved here because the UI needs the state list first.

### UI build
_Theme, shell, Flow v2, Map lanes, Task screen_

- **UI-1 Theme swap and dark mode** (week 3 · Front-end engineer) — done when: `ui/app.css` reads only theme tokens; a theme toggle; lime gone; every existing tab still works. One commit, no markup changes. The cheapest big move; also the first real test of the system on tabs that were not designed.
- **UI-2 Rail and side column shell** (week 3 · Front-end engineer) — done when: Top bar replaced by the 64px rail; side column (Now, tasks done, Next up) on every tab. The Status tab's content becomes the side column; Status as a tab goes away.
- **UI-3 Flow v2 renderer** (week 4 · Front-end engineer) — done when: Milestone circles with progress ring, release circles with dashed ring, cards with code/size squares/four states, connectors unchanged, dark mode works; selecting cards never writes to plan.json. Restyle the existing SVG flow; do not rewrite it. The connection logic stays. Selection is renderer state (S.ui.selected), not a task field: a saved plan must not carry it, and a test asserts that.
- **UI-4 Map tab as the lane board** (week 4–5 · Front-end engineer) — done when: Lanes from MODEL-4, milestone columns, cards from the plan, fit panel with real findings and the restructure tasks button. The first new screen. Replaces the three-panel Map.
- **UI-5 Task screen: steps, prompt, verify** (week 5 · Front-end engineer) — done when: Steps with met-by-check marks, the prompt block with rules first, Run the check, files this task touches. Verify results come from `subtask.verify` which already exists.
- **UI-6 Stat strip, Next up, Write prompts menu** (week 4 · Front-end engineer) — done when: done / lines / every open task has steps; Next up lists the next five in order; the Write prompts button is the one primary action with For selected / For all open / Only Now, and quotes the last run (tasks, seconds, dollars) from autoState().lastRun, or says "no run yet". No invented cost or time anywhere on the board. service.js keeps ms and at per task in the queue (added 2026-12-19) so lastRun is measured.
- **UI-7 Other tabs in the system** (week 5 · Front-end engineer) — done when: Timeline, Days, Changes, Commits, Claude pass a Chae checklist in both themes. Not redesigned, re-skinned, and the worst offenders (equal panels, caps labels) fixed.
- **UI-8 VS Code extension parity** (week 5 · Front-end engineer) — done when: The webview shows the same UI; theme follows the editor theme. Same ui/ folder, so mostly a check, plus the theme bridge.

### Data capture
_Every action leaves a record the lab can learn from_

- **DATA-1 Architecture suggestions logged with outcomes** (week 6 · Data engineer) — done when: Every fit check and restructure suggestion is a record: what was suggested, accepted or not, and what happened to the task. DATA-4 on the skills board. Without this the architecture advice can never be measured.
- **DATA-2 Hold and overrule reasons logged** (week 6 · Data engineer) — done when: Each hold and each overruled check writes a line to results.jsonl with the reason. Feeds the prompt tuner the same way prompt edits do.
- **DATA-3 Review step after each task** (week 6 · Data engineer) — done when: Finishing a task asks one question: what would you change about how it was broken down; answer goes to prompt-edits. BOARD-4 on the skills board.
- **DATA-4 Baseline snapshot on first open** (week 6 · Data engineer) — done when: First open of a project saves file count, type, fit, lane fill; later opens diff against it. Day 0 for growth curves (DATA-3 on the skills board). Cheap now, impossible later.
- **DATA-5 `tl export-data` bundle** (week 6 · Data engineer) — done when: One command zips results, prompt edits, plan snapshots, map scans and baselines with paths anonymised. What you hand to the lab, or to me, after the test window.
- **DATA-0 Data inventory: have, missing, not needed** (week 2 · Product manager) — done when: `brain/research/data-inventory.md` lists every number the UI shows or the lab uses, where it comes from today, and whether it is measured, estimated or invented. Starts honest: "lines done (est.)" and "hours left" are invented until TEST-3 gives real numbers. Anything with no path to real data gets removed from the UI or marked as a guess.

### Research: the data we lack
_Find or make the data the advice and the estimates rest on_

- **RES-1 Labelled project set: 200 public repos** (week 2–3 · Research engineer) — done when: `brain/research/project-set.md` + `data/labels.csv`: 200 repos labelled type, framework, size, monorepo yes/no, by manifest and tree; 20 per type. Sources: GitHub topics per type, the SWE-bench Verified repo list, framework showcases. Labels by manifest and tree, spot-checked by hand. DATA-1 on the skills board widened from "my projects" to a set detection can be scored on.
- **RES-2 Generator trees for every framework** (week 2 · Research engineer) — done when: `data/generators/<framework>/tree.txt` for Next, Nuxt, SvelteKit, Angular, Rails, Django, Laravel, NestJS, Spring, Expo, Flutter, Godot, Unity, Cookiecutter DS, Terraform. Run each generator once in a temp folder, keep the tree only. Ground truth for `conventions`; DATA-2 on the skills board.
- **RES-3 Detection scorecard** (week 3 · QA / test engineer) — done when: Confusion matrix of `architecture.js` on RES-1; precision per type in HANDOFF; every miss is a test in architecture.test.js. The first time detection has a number. Rerun after every change to signals.
- **RES-4 Restructure history from real repos** (week 4–5 · Research engineer) — done when: `brain/research/restructures.md`: 30 folder-move commits or PRs from 15 repos, with the stated reason and what the tree was before and after. `git log --diff-filter=R --stat` finds moves; the PR or commit message gives the reason. DATA-3 and DATA-5 on the skills board. This is the evidence the fit check cites instead of "the research says".
- **RES-5 How work is really sized** (week 4–5 · Research engineer) — done when: `brain/research/work-sizes.md`: PR size (lines, files) and PRs per milestone for 15 repos, by project type; a default `size` per kind of task derived from it. REF-3 on the skills board. Replaces the made-up 3-to-9 squares with distributions. Also the basis of the step count the step prompter asks for.
- **RES-6 Hours per line: what we can and cannot know** (week 5 · Product manager) — done when: One page: why public data cannot give hours per line, what the test window will log instead (start/stop per task), and how the stat strip phrases it until then. COCOMO-style tables are decades old and per-language; do not import them. Until TEST-3 the strip says "≈ N lines left", not hours.
- **RES-7 Reference tasks with hidden tests** (week 6–7 · Research engineer) — done when: 20 tasks from SWE-bench Verified mapped to Throughline tasks (where, size, kind) with the hidden test as the check. REF-1 and REF-2 on the skills board. What the outcome lab will run; collecting them is research, running them is v2.
- **RES-8 Judge calibration on the real model** (week 1 · Research engineer) — done when: Same as HOUSE-3; listed here so the research category shows what the lab rests on. FOUND-3. Noise numbers go in the data inventory.
- **RES-9 Privacy line for exported data** (week 6 · Security and privacy reviewer) — done when: `docs/data-policy.md`: what `tl export-data` includes (paths anonymised, no file contents, no secrets, no prompts with code pasted in) and what it never includes. Written before the first export exists, so the exporter is built to it.

### Proctor: mtos runs tasks
_Throughline hands whole tasks to mtos; you decide the architecture steps_

- **MTOS-1 Adapter: steps to drafts, decisions held, results back** (week 1 · Platform engineer · done) — done when: core/mtos.js + tools/mtos.js + 6 tests green; `node tools/mtos.js run <TASK>` writes drafts and a brief and stops at the first decision. Built 2026-12-19. A step is a decision when flagged, or when its name or first lines choose, change a contract, rename, move, delete or migrate. Nothing sends a request: only the Proctor key can.
- **MTOS-2 Decision steps written by the step prompter** (week 2 · Tech lead / architect) — done when: The step prompter marks `decide: true` on steps that change structure, a contract or remove something, with 2-3 options and a recommendation; tests cover it. So the owner answers a question with options, not a blank prompt. The regex in the adapter is the fallback, not the rule.
- **MTOS-3 Board: Run in mtos, decision cards, import** (week 4–5 · Front-end engineer) — done when: A task has "Run in mtos"; open decisions show as cards in the side column with the options and an answer box; results import on refresh. Decision cards are the owner-in-the-loop surface: critical thinking and architecture live here, everything else runs.
- **MTOS-4 Pop-out: Throughline opens mtos on this project in Proctor mode** (week 5 · Platform engineer) — done when: A button launches mtos with the project folder and the brief, Proctor pane ready; mtos reads the brief on start. mtos side: accept `--project <dir> --brief <file>` in launch.cjs and show the brief in the Proctor pane's first message. Small change in the mtos repo.
- **MTOS-5 Security review of the hand-off** (week 5 · Security and privacy reviewer) — done when: Written review: the key never reaches Throughline, drafts carry no secrets, owns paths are inside the project, read-only steps get read-only agents, nothing in results.jsonl holds code. Done before MTOS-3 ships. Rules already in mtos are re-checked from Throughline's side.
- **MTOS-6 Proctor run logged as data** (week 6 · Data engineer) — done when: Each mtos result lands in results.jsonl by "mtos" with check outcome; a decision answer is a request on the step; the export includes both. What makes the Proctor runs part of the data the lab learns from.
- **MTOS-7 Dogfood: a real task end to end** (week 7 · You (the owner)) — done when: One Thrash Fighters task runs through mtos from the board: drafts sent by the Proctor, one decision answered by you, results imported, step marked done by mtos. The first time the loop closes without hand-copying a prompt.

### Onboarding and install
_From a bare repo to a board in one sitting_

- **ONBOARD-7 Onboarding page and first-run guide** (week 7 · Technical writer) — done when: docs/START.md: install, open a folder, start from a goal, run a task in mtos, answer a decision, read the board; one screenshot per step from the new UI. A new user, or you in two months.
- **ONBOARD-8 Release checklist and version bump** (week 7 · Release / DevOps) — done when: docs/RELEASE.md: tests green, scorecard not worse, plan backup verified, CHANGELOG line, version tag; v1.0.0-test tagged. The thing that stops a half-built installer going on five machines.

### Test window
_Two weeks on five real projects_

- **TEST-5 Support playbook for the window** (week 8 · Technical writer) — done when: One page: what to do when Claude is off, when a check hangs, when a plan will not open, when mtos rejects a draft; where the logs are. Written by the person who will be woken by it: you.

### Onboarding and install
_From a bare repo to a board in one sitting_

- **ONBOARD-1 Start from a goal** (week 7 · Platform engineer) — done when: A bare repo plus a typed goal becomes a plan with milestones, lanes and tasks in one run. BOARD-1 on the skills board. The first thing a new project sees.
- **ONBOARD-2 Import a plan from markdown** (week 7 · Platform engineer) — done when: DEVELOPMENT_PLAN.md style milestone tables become tasks with milestones and lanes. Thrash Fighters already has one. Cheaper than retyping and a real test of the importer.
- **ONBOARD-3 Detection checked on your projects** (week 7 · Platform engineer) — done when: Thrash Fighters, HopUp, colorroom, MatthewLab, padscreen hand-labelled; detection agrees or the miss is a test case. DATA-1 on the skills board and review rec 5. Labels: type, framework, size, restructure yes/no.
- **ONBOARD-4 Installer and plan backups** (week 7 · Release / DevOps) — done when: A Windows installer builds; plan.json is backed up before every write; a bad write cannot lose a plan. No auto-update for v1.
- **ONBOARD-5 Error states** (week 7 · Product designer) — done when: No Claude, no git, no plan, repo over 5k files, Claude timeout: each has a screen that says what to do. Designed on the canvas first, in the system.
- **ONBOARD-6 Installed on five projects** (week 7 · Platform engineer) — done when: Each of the five opens, detects, has a plan, and the baseline snapshot exists. Thrash Fighters by import, the others from a goal.

### Test window
_Two weeks on five real projects_

- **TEST-1 Test protocol** (week 8 · Product manager) — done when: A one-page protocol: use it daily, what to note, when to overrule, what never to do by hand. Written before day 1 of the window so the data is comparable.
- **TEST-2 Success and kill criteria** (week 8 · Product manager) — done when: Numbers agreed up front: tasks finished per day, checks met without overrule, prompt edits per task, detection hits on five projects. If the kill criteria hit in week 1, stop and fix rather than finish the window.
- **TEST-3 Two weeks of use, with time logged** (week 8–10 · QA / test engineer) — done when: Fourteen days of results across the five projects; start/stop per task so hours per line exists for the first time; weekly brain log entries. The point of v1. Nothing new gets built during the window except bug fixes.
- **TEST-4 Retro and v2 backlog** (week 10 · QA / test engineer) — done when: `tl export-data` run; a retro in the brain vault; v2 backlog ordered by what the data says. Also the moment to run the habits review you asked for.

### Deferred to v2
_Known, wanted, not before the test_

- **LATER-1 Structural pattern detection** (week 10 · Tech lead / architect) — done when: Second detection pass: layered, hexagonal, vertical slice, event-driven. After the test, with real repos to test against.
- **LATER-2 Skills 1 to 8 beyond the step prompter** (week 10 · Product manager) — done when: Interviewer, planner, verifier, reviewer, guardian, coordinator, coach. SKILL-1..8 on the skills board. The step prompter is the only one v1 needs.
- **LATER-3 Outcome lab and reference tasks** (week 10 · Product manager) — done when: REF-1, REF-2, REF-3 on the skills board. Needs the export bundle from the test window first.
- **LATER-4 Live sharing, crew figures, monthly lab run** (week 10 · Product manager) — done when: LIVE_SHARING_PLAN.md, the mascots, KEEP-1 and KEEP-2. Wanted, not before the test.

## Data: what we have, what is missing, what we do not need

| Number or claim | Where it shows | Today | Needed for | How we get it | Task |
|---|---|---|---|---|---|
| Project type and framework | Map, lanes, fit | Detected from manifests, never scored | Advice that is right more often than not | 200 labelled repos, scorecard | RES-1, RES-3 |
| Framework conventions | Fit ("Rails's own layout") | 13 hand-written | Not fighting the framework | Generator trees | RES-2 |
| Lanes per type | Lane board | Not stored | Putting a card in a lane | `lanes` in architectures.json, found-in-repo | MODEL-1, MODEL-4 |
| Why to restructure, and when | Fit check note, restructure tasks | "the research says" | Evidence a person can check | 30 real restructure commits with reasons | RES-4 |
| Task size (squares) | Cards, Next up | Invented 3–9 | Honest sizes and step counts | PR size distributions by type | RES-5 |
| Lines done (est.) | Stat strip | Estimated, basis unclear | Progress that means something | Keep, but label as estimate until TEST-3 | DATA-0 |
| Hours left, days at 6 h | Stat strip | Invented | Scheduling | Start/stop per task in the test window; no public source | RES-6, TEST-3 |
| Judge noise | Lab gate, ablate, retest | Never measured on the real model | Trusting any promote/retire | Calibrate twice | RES-8 / HOUSE-3 |
| Did a suggestion help | Nowhere | Not logged | Measuring architecture advice | Outcome log per suggestion | DATA-1 |
| Why a check was overruled or a task held | results.jsonl partly | Reason not captured | Tuning the prompter on real friction | Reason fields | DATA-2 |
| Repo growth over time | Nowhere | No day 0 | Growth curves | Baseline snapshot on first open | DATA-4 |
| Reference tasks with hidden tests | Lab | None | Outcome lab (v2) | 20 from SWE-bench Verified | RES-7 |

Not needed for v1, and not collected: file contents, prompts with pasted code, anything that leaves the machine, per-keystroke telemetry, model token counts beyond cost, other people's projects. The export is paths-anonymised plan snapshots, results, prompt edits, map scans and baselines, and nothing else (RES-9).


## Decisions already made

- Whole tasks run in mtos through the adapter; a step that changes structure, a contract, or removes something stops for the owner. The step prompter will flag those (MTOS-2); until then the adapter's word list is the fallback.
- Model before skin before screens.
- Milestones reuse the existing windows and releases; Flow v2 is a re-skin of the existing renderer, connectors unchanged.
- The step prompter is the only skill in v1. Interviewer, planner, verifier, reviewer, guardian, coordinator and coach wait for test-window data.
- Research runs beside the build, not before it: RES-1 to RES-3 in weeks 2–3, RES-4 to RES-6 in weeks 4–5, RES-7 and RES-9 in weeks 6–7. Each lands as a brain note with a Dataview tag so the lab can read it.
- Numbers the UI cannot back are labelled as estimates or removed; nothing is shown as measured that is not.
- The test window has written criteria before day 1 and allows bug fixes only.
- Fonts self-hosted; no CDN in a desktop app.

## Waiting on you

- HOUSE-1 to HOUSE-4: push, merge to one clone, calibrate (~$4 total), set the model.
- Confirm the five projects.
- Confirm a week is 5 days at 6 h.

## Risks

- The theme swap (UI-1) exposes tabs the design never looked at. Budget a day for surprises there.
- Detection on your real projects (ONBOARD-3) may miss; each miss is a test case, not a blocker, unless it misses on three of five.
- The two-week window is fragile if life happens. Fourteen days of use is the deliverable, not fourteen calendar days.

## Deferred to v2

Structural-pattern detection (layered, hexagonal, vertical slice, event-driven); skills 1–8; outcome lab and reference tasks; live sharing; crew figures; monthly lab run and model-change re-test.

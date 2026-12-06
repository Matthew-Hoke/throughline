# Skills

Everything Throughline's skills know lives in this folder. Plain text files: open and edit them in VS Code.

| Folder | What it is |
|---|---|
| `step-prompter/` | Skill 1. Writes the prompt for each step handed to a coding agent. |
| `step-prompter-experimental/` | A copy of step-prompter with its trial notes switched on; `active.json` says the board uses it. Delete `active.json` to go back. |
| `prompt-tuner/` | Runs only when you change a prompt (Changes you want, or typing over it). Learns your standing preferences for the project and proposes rule changes for the lab. `node tools/prompt-tuner.js report` / `prefs`. |
| `_template/` | Copy of an empty skill. Do not edit; `new` copies it. |
| `_lab/` | The testing area: project types and tasks, candidate copies, results, retired versions. |

## Inside a skill
- `SKILL.md` is the stable rules. Change it on purpose, rarely.
- `knowledge/` holds dated notes (one per finding). Each has `status:` (experimenting, adopted or retired), `reviewed:` (yes or no), a source link and the model it was tested on. Set `status: retired` to switch a note off without deleting it.
- `skill.json` holds the version number.

## Everyday jobs
- Make a new skill: `node tools/skill-lab.js new my-skill-name`
- Look for new ideas and test them: `node tools/skill-lab.js run`
- Read the new notes in `skills/_lab/candidates/<id>/knowledge/`, then: `node tools/skill-lab.js approve <id>`
- Install the winner: `node tools/skill-lab.js promote <id>` (the old version is kept in `_lab/retired/`)
- Test another skill: add `skills/_lab/types-<skill-name>.json` (same shape as `project-types.json`) and use `--skill <skill-name>`
- Add a project type or task: edit `skills/_lab/project-types.json`. Two tasks per type minimum.

Never edit files inside `_lab/candidates/` once a test has run on them; make a new candidate instead.

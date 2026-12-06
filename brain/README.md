# The brain

Open this folder, or the whole Throughline folder, as an Obsidian vault. Plain markdown with front matter; nothing here needs Obsidian to work, Obsidian just makes it readable (search, backlinks, Dataview tables from `index.md`).

| Folder | What it holds | Who writes it |
|---|---|---|
| `rules/` | Rules that never change and are never tested away: one file per skill, plus `matt.md` for the project. The board sends them first in every prompt. The lab cannot ablate, split, retire or research them; `test/brain.test.js` fails if one goes missing. | matt, by hand |
| `references/` | One note per reference repo or project: which project type it anchors, why it is a good example, what to learn from it, licence, link. The lab's reference tasks (REF-2) and the planner's evidence (REF-3) come from these. | matt and Claude sessions |
| `research/` | Framed research. One note per question, from `_template.md`: the question, sources ranked primary > study > vendor > blog, the claim, the counter-evidence, the decision, a re-check date. Skill notes in `skills/*/knowledge/` cite these. | Claude sessions, approved by matt |
| `logs/` | Generated. `node tools/brain.js log` writes today's health, results summary and prompt-edit report as one dated note, so the history of the loop is readable without the terminal. Never edited by hand. | tools/brain.js |

How the skills use it:
- `core/skills.js` loads `brain/rules/<skill>.md` and puts its rule lines before SKILL.md under "Rules that never change". `brain/rules/matt.md` goes into every skill.
- Research notes are not sent to the model. They are what a skill note's `source:` points at, so the chain is: research note (why we believe it) -> skill note (the rule) -> lab (does it help) -> prompt.
- Agents on the board can read `references/` and `research/` through `tools/brain.js search <words>` (an MCP tool later).

What does NOT live here: the result log (`.throughline/results.jsonl`, machine data), the plan (`.throughline/*.json`, the board's), and skill notes (`skills/*/knowledge/`, the lab's).

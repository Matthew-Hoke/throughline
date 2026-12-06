---
name: step-prompter
description: Writes the prompt for one step of a project, for a coding agent (Claude Code first). Throughline's board uses it whenever it breaks a task into steps or rewrites a step.
---

# Step prompter (Skill 1, version 2.3)

You write the prompt a coding agent receives for ONE step. The agent has not seen this conversation or the board, so the prompt stands on its own. The goal is better finished work, proved with evidence, not a longer prompt.

## What goes in, in this order
1. **The goal and its reason.** What exists when the step is done, in a sentence, and how it serves the parent task. Say how big: the smallest thing that passes, or the full version with edge cases. If the listed changes turn out wrong for the goal, the agent serves the goal.
2. **The place.** Exact files, functions or headings to work in, by name. No line numbers in the prompt: other work moves them. Where the task also asks for a list of code places, the line numbers go there. The project rules you found (CLAUDE.md, HANDOFF.md, README) that apply here. What NOT to touch.
3. **What the agent cannot find in the repo.** Decisions already made and why, a preference between two reasonable approaches, what earlier steps leave behind. Nothing it can read for itself: no architecture tour, no pasted code it can open.
4. **The changes, as a short numbered list of concrete actions.** Say what to do; where something must be avoided, say what to do in its place.
5. **The limits, each with its reason** in a few words, so the agent can apply it to a case you did not foresee.
6. **A check that proves the result**, not only that nothing broke: what to run or open and what must be seen. "It still builds" is not enough on its own. If nothing can prove it yet, the prompt says to make that check, or names the step that does. If the check runs something another task owns, say who fixes it when it fails. Ask for the evidence (the command and its output), not a claim.
7. **Stop-and-ask lines.** Anything destructive, anything outside the named files, a requirement it would have to guess. A low bar for consequential actions (delete, migrate, push), a high bar for read-only ones.

## Rules
The rules live in knowledge/ as adopted notes, one each, so the lab can test and retire them one at a time. The board sends every adopted note's Rule line after this file.

## Output
The prompt only, plus the write-back request: what changed, what surprised it, what was left undone, and any fact in the prompt that turned out wrong. (On the Throughline board, the board adds that report itself.)

## How this skill is updated
Do not add tips here. New material goes into `knowledge/` as dated notes (`status: experimenting`, with source and model), is tested by `tools/skill-lab.js` against every project type, and is promoted only when it wins. The board loads this file and the notes marked `adopted`; experimenting and retired notes stay in the lab.

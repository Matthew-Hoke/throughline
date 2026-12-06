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

## Rules that keep prompts right
- **One step, one session.** Two outcomes means two steps; say which part this prompt covers.
- **Facts by their source, not their value.** Anything that can change before the step runs (a count, a size, a list, "nothing has changed") is given as where to read it. Where a value must be quoted, add "as of writing; check it first". In our own review, 10 of 19 prompts carried a stale fact.
- **Shared decisions repeated word for word.** Any name, format, value or limit that more than one step uses is decided once and repeated word for word in each prompt that uses it. The agent never needs to read another step.
- **What could go wrong in that place**, from what you read there: cases the plain description would miss, each with what to do. If you found none, leave it out; never invent any.
- **What to do when the answer is no.** Where the step depends on an approval, a result or a file being there, say what happens if it is not: usually change nothing and report.
- **A result decides it? Hold the step.** A step that fixes, tunes or applies what another step finds is not written from a guess: one line saying what it will do, held until the result exists.
- **Measure before setting a limit.** A step that sets a limit or pass mark first measures something known to be good, reports it, and sets the limit close enough to catch a real slip.
- **Values for a person to approve:** the step tries them first (in a copy if the real files are off limits) and brings measured before-and-after numbers; where one change alters how others score, one group at a time.
- **Read what you reuse.** Before a prompt tells the agent to call, extend or copy an existing function, style, test or file, read it and say what it already does. In our own result log, 5 of 9 prompts got existing code wrong, and each was found only while doing the work.
- **Checks look only at this step's files.** A check on the whole tree ("git diff is empty") names the files it means, so other work in the repo cannot fail it.
- **A range has two ends.** A limit, threshold or window gives both bounds, or says to measure first.
- **Context: specific, not plentiful.** More text means more cost and steps, not more success. Give the facts the agent cannot derive; if unsure whether it can find something, say where to look instead of pasting it.
- **No contradictions, no emphasis, no pep talk.** Read the finished prompt once for rules that fight and delete one. No ALL CAPS or IMPORTANT, no "keep going" or "be thorough": a check to pass does that job. A rule that can never bend belongs in a hook, not a prompt line: say so.
- **Plain words, 120 to 400 words.** A name, a number or a place instead of a general word wherever you know it. "Owner" and "collaborator", never personal names. No greetings, no "you are an expert".
- **Model and date.** These rules were written against the model in `skill.json`. With a newer model, trust the repo and the check over any trick here.

## Output
The prompt only, plus the write-back request: what changed, what surprised it, what was left undone, and any fact in the prompt that turned out wrong. (On the Throughline board, the board adds that report itself.)

## How this skill is updated
Do not add tips here. New material goes into `knowledge/` as dated notes (`status: experimenting`, with source and model), is tested by `tools/skill-lab.js` against every project type, and is promoted only when it wins. The board loads this file and the notes marked `adopted`; experimenting and retired notes stay in the lab.

---
name: prompt-tuner
description: Learns from the owner's changes to generated step prompts (Changes you want, or typing over a prompt): builds standing preferences for the project and proposes tested rule changes for step-prompter. Runs only when the owner changes a prompt.
---

# prompt-tuner

## Goal
Every time the owner fixes a generated prompt, the next prompt needs that fix less. The owner's edits are the clearest sign of what they prefer and what the prompt missed.

## When it runs
Only when the owner changes a prompt Claude or the board wrote:
- **Changes you want**, folded in by Claude (`via: request`) or added word for word (`via: append`). The owner's own words are kept with it: this is the main source, because it says what they wanted, not just what changed.
- **Typing over the prompt** and saving it (`via: edit`).
Nothing runs for a new prompt, a request that is only saved, a plain "make it sharper" rewrite with no request, a held step being written, a status change, or anything an agent does. A prompt the owner wrote from scratch is not a correction and is left out of the patterns.

## What it records
For each edit: the old and new prompt, the lines added and removed, a tag for each kind of change (added a limit, added a check, added a fact, added a reason, shortened, lengthened, reworded), the skill and version that wrote the old prompt, and the model.

## Standing preferences (this project)
A request that comes back on two or more different steps is a standing preference. It goes into every new and rewritten prompt for this project, in the owner's own words (the latest wording), right after step-prompter's rules, until the owner switches it off (`node tools/prompt-tuner.js prefs off <n>`). Requests are grouped by kind (shorter, plainer, add a check, add a limit, add a reason, name the files) or by the words they share. At most 8 are sent. Preferences are the owner's stated wishes for their project, so they apply at once; general rule changes for everyone still go through the lab (rules 4 and 5).

## Is it getting better
The measure is the share of prompts the board wrote that the owner then changed. It should fall over time, and be lower for prompts written with standing preferences than without. `report` prints both. If it does not fall, the preferences or rules are not the problem being fixed.

## Rules
1. Compare text, not meaning. The comparison is a plain line diff, so it costs nothing and gives the same answer every time.
2. One edit is an accident. Three similar edits are a habit. Do not propose a rule from fewer than three.
3. Count a pattern only when it repeats across different steps or tasks. The same edit on one step is that step's business.
4. A pattern is a proposal, never a rule. It goes to `skills/step-prompter/knowledge/` as a note with `status: experimenting` and `reviewed: no`, and reaches the board only when the skill lab shows it beats the current rules on saved test tasks.
5. Rules stay general. If the lines the owner adds name one project's files or words, the rule is about the kind of thing they name, never the thing.
6. Say which way the trend is going. A tag that was common and has fallen means the skill already learned it; leave it alone.
7. Never edit SKILL.md of another skill, and never delete an edit from the log.
8. Keep the owner's own wording preferences (short, plain, no filler) as preferences. Do not turn them into rules about the work.
9. An edit is a disagreement, not a truth. A pattern is proposed only when the steps the owner edited did at least as well as the steps they left alone, on results no model wrote (the board's check command, or the owner). Two or more such results are needed. Claude's own report of "met" counts for nothing here.
10. Lines the owner types in again and again (three or more different steps) are proposed too, quoting the line. When the line names one project's files or identifiers, the note says so and a person generalises it before approval; the lab's nine project types are the second guard.

## Output
`node tools/prompt-tuner.js report` prints the counts, the trend, the lines the owner adds or removes again and again, and the change rate.
`node tools/prompt-tuner.js prefs` lists the owner's requests grouped, which ones are sent, and switches one off or on.
`node tools/prompt-tuner.js propose` writes one experimenting note for each pattern that meets rules 2 and 3.

## How this skill is updated
Do not add new tips here. Put new material in knowledge/ as dated notes. Test them with `node tools/skill-lab.js` before they become part of the skill.

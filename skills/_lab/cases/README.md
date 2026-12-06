# Fault cases

Each file here is one prompt fault from a result log (`.throughline/results.jsonl`, fault `stale`, `missed` or
`wrong`), turned into a test that code scores for free. A case says what a correct breakdown of that task had to
say (`must`) or must not say (`mustNot`). A skill change can then be checked against the failures already seen,
with no model call. The cases are test data: the skill's rules stay general and never name a project.

Code: `core/cases.js` (load, validate, score). Command line: `tools/case-score.js`.

## Shape

```json
{
  "id": "am-build-21-s9-shell-in-test",
  "project": "../AlarmMe",
  "task": "BUILD-21",
  "step": "S9",
  "fault": "missed",
  "about": "One plain sentence: what the prompt got wrong.",
  "must": [{ "in": "prompt", "pattern": "SHELL[^.\\n]{0,120}test" }],
  "mustNot": [{ "in": "prompt", "pattern": "\\blines?\\s+\\d+", "flags": "i" }],
  "quote": "The words of the result the case was taken from (optional)."
}
```

- `project`: the project folder relative to the Throughline folder. `.` is the board kept in this folder (today
  the Thrash Fighters beta board); `../AlarmMe` is alarmMe. If a board moves, change `project` in its cases.
- `task`, `step`: where the fault was found. A case is scored against a breakdown of the whole task, not one step.
- `fault`: `stale`, `missed` or `wrong`, as the result said.
- `must` / `mustNot`: rules. Each is `{ in, pattern, flags? }`. `pattern` is a JavaScript regular expression
  source; `flags` may hold `i`, `m`, `s`, `u` (not `g` or `y`). At least one rule in all.
- `in` picks the text, built from every written step of the breakdown (held steps, which wait on a result, are
  left out):
  - `prompt`: each step's name, prompt and checks;
  - `files`: the steps' file lists, one path per line;
  - `anchors`: the code places' file names, one per line;
  - `any`: all three.

A case passes when every `must` rule matches and no `mustNot` rule does. A failure says which rule and, for a
`mustNot`, the text it matched.

## Scoring

```
node tools/case-score.js skills/_lab/runs/<breakdown>.json [...]    a saved breakdown (tools/ab-breakdown.js writes these)
node tools/case-score.js --project ../AlarmMe <breakdown>.json      when the file does not say its project
node tools/case-score.js --plan ../AlarmMe BUILD-21                 the steps a plan holds now: the baseline
```

Only the cases for the run's project and task are scored. The project comes from `--project`, a `project`
field in the file, or the case project whose plan title equals the file's `plan`. When no case matches, the
tool says so and lists the tasks the cases cover.

Every seeded case fails on its baseline (the prompts that were run), checked 2026-12-03:
`--plan . ART-6` 0 of 5 pass, `--plan . SOUND-2` 0 of 1, `--plan . SOUND-3` 0 of 1, `--plan . ENGINE-7` 0 of 3,
`--plan ../AlarmMe BUILD-21` 0 of 5.

## How to add a case

1. Find a result with fault `stale`, `missed` or `wrong` in a board's `.throughline/results.jsonl`.
2. From the result's own words, write what a correct prompt had to contain: a file name, a function, a fact, a
   bound. If the words are too vague for that, do not invent it: add the fault to the list below with the reason.
3. Write the rule as narrow as the fault: name the file or fact, not a common word that any breakdown of the task
   would contain. A `mustNot` that would also catch a correct sentence in another step is too wide.
4. Save it as `<id>.json` here (lower-case id: project, task, step, a few words).
5. Check it fails on the prompts that faulted: `node tools/case-score.js --plan <project> <TASK>`. A case that
   passes there tests nothing.
6. Run `npm test`: `test/cases.test.js` loads every case here and fails on a bad one.

## Seeded cases (2026-12-03)

| Case | Fault | A correct breakdown |
|---|---|---|
| tf-art-6-s2-loadouts-at-profile-load | missed | says the converter needs the loadouts loaded at profile load |
| tf-art-6-s3-arenaname-needs-spec | missed | gives ArenaName a form that takes the StageSpec (a second overload) |
| tf-art-6-s4-five-mechs-and-repaint | stale | does not say four mechs or 16 names; says text is measured during a repaint |
| tf-art-6-s5-mechs-json-lines | stale | does not find Mechs.json names by line number |
| tf-art-6-s6-handoff-entry-line | stale | does not find the HANDOFF.md entry by line number |
| tf-sound-2-s10-calm-not-orchestral | stale | does not call the loops orchestral; no HANDOFF.md / make_plan.py line numbers |
| tf-sound-3-s1-match-plays-on | missed | says the test match plays on during the 2 s wait (hold it still) |
| tf-engine-7-s3-effect-on-press-frame | missed | uses an effect that fires on the press frame (a special), or finds one |
| tf-engine-7-s6-whole-src-diff | stale | does not check with git diff over all of src/ or for MatchSimulation |
| tf-engine-7-s9-make-plan-lines | stale | no make_plan.py / ENGINE-7 line numbers; no git diff check on make_plan.py |
| am-build-21-s3-classrow-chevron | missed | says the class rows draw a tap chevron |
| am-build-21-s4-link-js-and-sensor-grant | missed | names link.js; says the browser test must grant sensor access |
| am-build-21-s6-nap-lower-bound | wrong | gives the sleep hint a lower bound as well as the 12 h upper one |
| am-build-21-s7-spoken-already-says | missed | says spoken() already says the high and the advice |
| am-build-21-s9-shell-in-test | missed | says the browser test hard-codes the SHELL name |

`tf-` cases come from the board in this folder, `am-` cases from alarmMe.

## Not turned into a case

All 15 faulted results (10 on the board here, 5 on alarmMe) have a case. These parts of their results were left
out, because the words give no fact a regular expression can check honestly:

- ART-6.S2, "ids equal names today, so only arenas actually convert": the prompt already said ids equal names;
  what it lacked was the conclusion, which has no fixed wording.
- ART-6.S3, "the missing-name refusal is coded but not run": whether a check really runs is not visible in text.
- ART-6.S5, "it assumed at least one rename": no wording marks a prompt that allows for no rename at all.
- ENGINE-7.S6 and S9: the logged result text is cut at 600 characters; the cases use only the part that is there.

Not faults by the record, so not cases:

- ENGINE-7.S8 says "Prompt wrong: ending the match on Confi…" but was recorded with fault `none`.
- alarmMe's first nine BUILD-21 results carry no fault; the same results were logged again with a fault later,
  and the cases come from those.

## Limits

- Text only. A pass says the breakdown names what the failed prompt missed; it does not say the steps would work.
- A case describes the project as it was when the step ran. A breakdown made later, from a changed repo, may
  rightly say something else; read a failure next to the step names before trusting it.

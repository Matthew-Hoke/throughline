# Brain index

Open this file in Obsidian with the Dataview plugin on. Each block below is a live table.

## Rules that never change
Edit by hand only. Sent first in every prompt. `brain/rules/`.
```dataview
TABLE title, applies_to, edited_by FROM "brain/rules"
```

## Adopted skill notes and what they were tested on
`tested_models` is the machine list; `evidence: untested` means moved out of SKILL.md and never tested alone. Ablate those first when there is budget.
```dataview
TABLE status, evidence, tested_models, added FROM "skills" WHERE status = "adopted" SORT added ASC
```

## Notes waiting for a person (the approve step)
Read the note, open its source, then `node tools/skill-lab.js approve <candidate>`.
```dataview
TABLE status, source, added FROM "skills" WHERE reviewed = "no" SORT added DESC
```

## References by project type
```dataview
TABLE kind, project_types, licence, status, checked FROM "brain/references" SORT file.name ASC
```

## Research
```dataview
TABLE status, project_types, decision, re_check FROM "brain/research" WHERE file.name != "_template" SORT asked DESC
```

## Loop logs, newest first
Written by `node tools/brain.js log`.
```dataview
TABLE project, skill, ok, due, rules_chars FROM "brain/logs" SORT date DESC LIMIT 30
```

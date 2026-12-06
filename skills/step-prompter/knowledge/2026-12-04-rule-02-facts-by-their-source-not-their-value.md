---
title: Facts by their source, not their value.
status: adopted
added: 2026-12-04
evidence: untested (moved out of SKILL.md so the lab can ablate it)
source: SKILL.md v2.4, "Rules that keep prompts right"
applies_to: all
tested_on_model: claude-code (never tested on its own)
reviewed: yes (was in the skill)
---
Claim: This rule was part of the skill's fixed text in v2.4. It has never been tested on its own against prompts written without it.

Rule: **Facts by their source, not their value.** Anything that can change before the step runs (a count, a size, a list, "nothing has changed") is given as where to read it. Where a value must be quoted, add "as of writing; check it first". In our own review, 10 of 19 prompts carried a stale fact.

---
title: Checks look only at this step's files.
status: adopted
added: 2026-12-04
evidence: untested (moved out of SKILL.md so the lab can ablate it)
source: SKILL.md v2.4, "Rules that keep prompts right"
applies_to: all
tested_on_model: claude-code (never tested on its own)
reviewed: yes (was in the skill)
---
Claim: This rule was part of the skill's fixed text in v2.4. It has never been tested on its own against prompts written without it.

Rule: **Checks look only at this step's files.** A check on the whole tree ("git diff is empty") names the files it means, so other work in the repo cannot fail it.

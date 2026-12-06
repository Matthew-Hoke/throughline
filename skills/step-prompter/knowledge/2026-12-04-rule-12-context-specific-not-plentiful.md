---
title: Context specific, not plentiful.
status: adopted
added: 2026-12-04
evidence: untested (moved out of SKILL.md so the lab can ablate it)
source: SKILL.md v2.4, "Rules that keep prompts right"
applies_to: all
tested_on_model: claude-code (never tested on its own)
reviewed: yes (was in the skill)
---
Claim: This rule was part of the skill's fixed text in v2.4. It has never been tested on its own against prompts written without it.

Rule: **Context: specific, not plentiful.** More text means more cost and steps, not more success. Give the facts the agent cannot derive; if unsure whether it can find something, say where to look instead of pasting it.

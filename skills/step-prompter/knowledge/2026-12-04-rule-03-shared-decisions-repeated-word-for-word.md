---
title: Shared decisions repeated word for word.
status: adopted
added: 2026-12-04
evidence: untested (moved out of SKILL.md so the lab can ablate it)
source: SKILL.md v2.4, "Rules that keep prompts right"
applies_to: all
tested_on_model: claude-code (never tested on its own)
reviewed: yes (was in the skill)
---
Claim: This rule was part of the skill's fixed text in v2.4. It has never been tested on its own against prompts written without it.

Rule: **Shared decisions repeated word for word.** Any name, format, value or limit that more than one step uses is decided once and repeated word for word in each prompt that uses it. The agent never needs to read another step.

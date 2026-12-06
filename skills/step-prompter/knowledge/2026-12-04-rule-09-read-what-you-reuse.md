---
title: Read what you reuse.
status: adopted
added: 2026-12-04
evidence: untested (moved out of SKILL.md so the lab can ablate it)
source: SKILL.md v2.4, "Rules that keep prompts right"
applies_to: all
tested_on_model: claude-code (never tested on its own)
reviewed: yes (was in the skill)
---
Claim: This rule was part of the skill's fixed text in v2.4. It has never been tested on its own against prompts written without it.

Rule: **Read what you reuse.** Before a prompt tells the agent to call, extend or copy an existing function, style, test or file, read it and say what it already does. In our own result log, 5 of 9 prompts got existing code wrong, and each was found only while doing the work.

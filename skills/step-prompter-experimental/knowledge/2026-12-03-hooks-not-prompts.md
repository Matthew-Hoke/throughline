---
title: Rules with zero exceptions belong in hooks, not prompt lines
status: experimenting
added: 2026-12-03
evidence: documented
source: https://code.claude.com/docs/en/best-practices
applies_to: all
tested_on_model: Claude Code
reviewed: yes (source opened and checked 2026-12-03)
---
Claim: A CLAUDE.md line works most of the time, not every time; a hook or deny rule runs every time regardless of what the model decided. If you keep adding emphasis to a line, it belongs in a hook. Keep the enforced set small: at forty hooks most are preferences.

Rule: When a prompt rule must never bend (never edit migrations/, typecheck before finishing), say so in the write-back so Throughline can suggest a hook instead of repeating the line in every prompt.

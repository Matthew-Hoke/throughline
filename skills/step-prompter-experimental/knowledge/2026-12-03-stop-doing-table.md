---
title: Anthropic's own list of advice that is now obsolete
status: experimenting
added: 2026-12-03
evidence: documented
source: https://code.claude.com/docs/en/best-practices
applies_to: all
tested_on_model: Claude Code, current models (1M context)
reviewed: yes (source opened and checked 2026-12-03)
---
Claim: Anthropic's best-practices page now has a 'What you can stop doing' table: aggressive context management, IMPORTANT/ALL CAPS, subagents to save context, 'think hard'/'be thorough', 'keep going, don't be lazy', and describing architecture in CLAUDE.md are all listed as outdated. Emphasis makes the model over-apply a rule; pep talk causes over-work. 'be ambitious' is the one phrase still noted as useful, because it tells the model about scope, which only the owner knows.

Rule: Strip emphasis words and persistence pep talk from every prompt. Replace them with a check to pass. State the intended size of the result (smallest passing thing or the ambitious version).

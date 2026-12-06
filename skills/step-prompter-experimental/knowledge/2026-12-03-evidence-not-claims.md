---
title: Ask for evidence, not a claim of done
status: experimenting
added: 2026-12-03
evidence: documented
source: https://code.claude.com/docs/en/best-practices
applies_to: all
tested_on_model: Claude Code, current models
reviewed: yes (source opened and checked 2026-12-03)
---
Claim: The page says 'All tests pass' on its own tells you very little; ask for the command it ran and its output, or a screenshot. For unattended runs it lists five questions: does it know what done looks like, can it check its own work, what may it touch, what stops it, where does the result go and who signs off.

Rule: Every step prompt names the exact check and asks for the command output or screenshot as the write-back. Unattended steps must answer all five questions in the prompt.

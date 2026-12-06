---
title: Cursor: when a run goes off track, revert and re-plan rather than steer mid-stream
status: experimenting
added: 2026-12-03
evidence: opinion
source: https://cursor.com/blog/dynamic-planning-agents
applies_to: all
tested_on_model: Cursor Plan Mode, Jan 2026
reviewed: yes (source opened and checked 2026-12-03)
---
Claim: Cursor's planning post (no benchmarks, assertions only): the agent asks clarifying questions, researches the codebase, writes an editable plan file with steps it checks off, and when work goes wrong the team reverts, refines the plan and reruns, which they say gives cleaner results than patching with follow-up prompts. Plans live in .cursor/plans/ under git. Anthropic's power-user guide says the same: switch back to plan mode and re-plan the moment something goes sideways.

Rule: If a step's write-back shows the prompt was wrong, do not send a fix-up prompt. Mark the step held, correct the plan, and send a fresh prompt for the step.

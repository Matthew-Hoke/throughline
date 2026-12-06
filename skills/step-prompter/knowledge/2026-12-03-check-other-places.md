---
title: Before writing a step, find every other place that checks or hard-codes what it changes
status: experimenting
added: 2026-12-03
evidence: measured (own data, small)
source: Throughline result log, CLAUDES PLAN CODE/AlarmMe/.throughline/results.jsonl (BUILD-21, 9 steps)
applies_to: all
tested_on_model: claude-opus-5-5
reviewed: yes (own data)
---
Claim: In the first real run of step-prompter v2.1 (alarmMe 1.21, 9 steps), all 9 steps met their done-when, but 5 of 9 prompts had a wrong or missing fact that only showed up during the work. 4 of the 5 were the same kind: another file that validates or hard-codes the thing being changed (a second list of allowed settings in the wake link, a test with the cache name written in, a CSS class that adds a tap arrow, a helper that already says what the prompt asked to add). Caveat: the same model wrote and ran the prompts, so this is not an independent test.

Rule: Before writing a step that adds or changes a setting, name, value or output, search the project for every other place that checks, lists or hard-codes it (allowed-value lists, tests, styles, helpers that already produce it) and name those places in the prompt.

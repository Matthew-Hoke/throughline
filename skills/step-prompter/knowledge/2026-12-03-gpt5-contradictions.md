---
title: GPT-5: contradictions waste reasoning; set eagerness and stop conditions explicitly
status: experimenting
added: 2026-12-03
evidence: documented
source: https://developers.openai.com/cookbook/examples/gpt-5/gpt-5_prompting_guide
applies_to: all
tested_on_model: GPT-5 (Aug 2025), GPT-5.1 guide Nov 2025
reviewed: yes (source opened and checked 2026-12-03)
---
Claim: OpenAI's coding guide: GPT-5 follows instructions closely, so vague or contradictory instructions waste reasoning reconciling them; removing contradictions 'drastically streamlined and improved' results. It recommends explicit stop conditions and check-ins (low uncertainty threshold for consequential tools such as delete or checkout, high for read-only), tool-call budgets with an escape hatch, structured XML-style sections, splitting distinct tasks across separate turns, and asking for readable code with no clever one-liners.

Rule: Before sending, read the prompt for rules that fight and delete one. Name the stop-and-ask moments with a low bar for destructive actions and a high bar for reads. These rules carry over to non-Claude agents, which matters for later integrations.

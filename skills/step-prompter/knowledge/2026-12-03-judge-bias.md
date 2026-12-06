---
title: Judge bias: use chain-of-thought and a rubric; swap positions with care; control for length
status: retired
retired: 2026-12-02, not about writing a step prompt (it is about splitting work or about the lab judge)
added: 2026-12-03
evidence: measured
source: https://arxiv.org/abs/2604.23178
applies_to: lab only (how we score prompts)
tested_on_model: judges: Claude Sonnet 4, Gemini 2.5 Flash/Pro, GPT-4o, Llama 3.3 (Apr 2026)
reviewed: yes (source opened and checked 2026-12-03)
---
Claim: Soumik (Apr 2026, independent, single author): asking the judge to reason before its verdict was the most broadly helpful fix (+7 to +13 points agreement with humans). A combined rubric+reasoning prompt with position swap gave the best natural-data results (Sonnet 4: 58% to 69.5%). Position swap alone hurt some judges on adversarial pairs by 6-11 points. Style and formatting bias was large across all judges, so normalize formatting before comparing. Verbosity bias direction varies by judge family and must be measured per model.

Rule: Lab judge: require reasoning before scores, use the fixed rubric, keep random A/B order, cap or normalize prompt length before judging, and measure the judge's own noise (same skill vs itself) before trusting any gain.

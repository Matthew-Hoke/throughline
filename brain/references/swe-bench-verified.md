---
title: SWE-bench Verified
kind: dataset
org: Princeton NLP + OpenAI (dataset)
project_types: [data-ml, backend-api, legacy-refactor]
licence: Dataset: see its card; repos: their own licences.
url: https://huggingface.co/datasets/princeton-nlp/SWE-bench_Verified
status: candidate      # candidate | chosen | dropped  (chosen = tasks or evidence were taken from it)
checked: 2026-12-04    # when activity, licence and quality were last looked at
---
## Why it is a reference
500 human-checked tasks: a real GitHub issue, the repo at that commit, and hidden tests that decide pass/fail. Twelve Python repos (django, scikit-learn, pandas, sympy, matplotlib and others). The ready-made outcome judge for REF-1.

## What to learn from it
Take 10-20 tasks as the lab's reference set; run two prompts per task; count passes. Python-heavy, so pair with own-stack tasks. Models have seen these repos: fine for comparing prompts, not for measuring the model.

## Taken from it so far
Nothing yet. When a lab task or a research note comes from here, list it: the task id or note file, and the issue or PR it came from.

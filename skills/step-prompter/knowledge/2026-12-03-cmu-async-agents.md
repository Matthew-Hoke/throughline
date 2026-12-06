---
title: CMU study: parallel agents help only with dependency-aware splits and isolated worktrees
status: retired
retired: 2026-12-02, not about writing a step prompt (it is about splitting work or about the lab judge)
added: 2026-12-03
evidence: measured
source: https://arxiv.org/abs/2603.21489
applies_to: all; mainly team and parallel work
tested_on_model: Claude Sonnet 4.5, MiniMax 2.5, GLM 4.7 (Mar 2026)
reviewed: yes (source opened and checked 2026-12-03)
---
Claim: Geng and Neubig (CMU, Mar 2026) tested a manager that builds a dependency graph and hands tasks to engineers in separate git worktrees. It beat a single agent on every model (Sonnet 4.5: 57.2 to 63.3 on PaperBench, 53.1 to 59.1 on Commit0-Lite) at 2-4x the cost and no real wall-clock saving. Sharing one workspace with 'avoid conflicts' instructions scored below the single agent. 4 engineers beat 2; 8 got worse. Tightly coupled files must go to one engineer. Structured JSON task specs beat free-form chat. Which task you assign matters more than how many agents: assigning the critical file gave 34.3% vs 8.7%.

Rule: When Throughline splits work across people or agents: split by dependency, keep coupled files with one worker, give each an isolated branch or worktree, merge only through tests, and write task specs as structured fields not prose. Do not parallelize small sequential work.

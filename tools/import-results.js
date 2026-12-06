'use strict';
// Copies step results that live only in a plan (written before the result log existed) into that
// project's .throughline/results.jsonl, so the skill lab and `skill-lab.js log` can see them.
// Append only, and safe to run twice: a step that already has a result row in the log is skipped
// unless a fault is given for it and the log has none.
//
//   node tools/import-results.js [project folder] [faults.json]
//
// faults.json (optional): { "TASK.S1": "none|stale|missed|wrong", ... } from a person's review.

const fs = require('fs');
const path = require('path');
const P = require('../core/plan');
const R = require('../core/results');
const SUB = require('../core/subtasks');

const root = path.resolve(process.argv[2] || path.join(__dirname, '..'));
const faults = process.argv[3] ? JSON.parse(fs.readFileSync(process.argv[3], 'utf8')) : {};
const plan = P.load(root);
const have = new Map(R.steps(root).map(r => [`${r.task}.${r.step}`, r]));

let prompts = 0, results = 0, marked = 0;
for (const t of plan.tasks) for (const s of t.subtasks || []) {
  if (!s.result) continue;
  const key = `${t.id}.${s.id}`;
  const row = have.get(key);
  const fault = SUB.FAULTS.includes(faults[key]) ? faults[key] : undefined;
  if (!row || !row.prompts) {
    // written by the board's built-in rules before the skill was wired in
    if (R.recordPrompt(root, { task: t.id, step: s.id, prompt: s.prompt, by: s.promptBy || 'claude', skill: { skill: 'prompt-rules', skillVersion: 'pre-skill', wired: false }, at: s.promptAt, imported: true })) prompts++;
  }
  if (!row || !row.results) {
    R.recordResult(root, { task: t.id, step: s.id, text: s.result.text, met: s.result.met, fault: s.result.fault || fault, by: s.result.by || 'owner', at: s.result.at, imported: true });
    results++;
  } else if (fault && !row.fault) {
    // the result is in the log already; add what the review said about the prompt
    R.recordResult(root, { task: t.id, step: s.id, text: row.result, met: row.met, fault, by: row.resultBy || 'owner', imported: true });
    marked++;
  }
}
console.log(`${plan.title}: ${prompts} prompts and ${results} results copied into the log, ${marked} existing results given a fault.`);

'use strict';
// Breaks ONE task into steps with ONE copy of the step-prompter skill and writes what came back to a file.
// Nothing is saved to the plan or the result log, so two copies can be compared on the same task.
// Costs real Claude usage (one breakdown, about $1.50 to $2).
//
//   node tools/ab-breakdown.js <project folder> <TASK-ID> <skill folder name> <output.json>

const fs = require('fs');
const path = require('path');

const [, , projectArg, taskId, copy, outFile] = process.argv;
if (!projectArg || !taskId || !copy || !outFile) { console.error('usage: ab-breakdown.js <project> <TASK-ID> <skill copy> <out.json>'); process.exit(2); }
process.env.THROUGHLINE_SKILL_COPY = copy;

const P = require('../core/plan');
const C = require('../core/claude');
const G = require('../core/git');
const SUB = require('../core/subtasks');
const R = require('../core/results');

(async () => {
  const root = path.resolve(projectArg);
  const plan = P.load(root);
  const task = plan.tasks.find(t => t.id === taskId);
  if (!task) throw new Error(`No task ${taskId} in ${plan.title}.`);
  const src = C.promptSource();
  if (src.skill !== copy) throw new Error(`Asked for ${copy} but the board would send ${src.skill}.`);
  const repo = plan.repo ? path.resolve(root, plan.repo) : root;
  const info = await G.info(repo);
  const cwd = info.isRepo ? info.top : repo;
  const started = Date.now();
  const r = await C.breakdownTask({ cwd, plan, task, goal: '', helpers: SUB.findHelpers([repo, root]), settings: { mode: 'cli' }, improve: false, prefs: [], lessons: R.lessons(root) });
  const out = { task: taskId, plan: plan.title, skill: src.skill, skillVersion: src.skillVersion, at: new Date().toISOString(), seconds: Math.round((Date.now() - started) / 1000), cost: r.cost || 0, note: r.note || '', steps: r.steps };
  fs.mkdirSync(path.dirname(path.resolve(outFile)), { recursive: true });
  fs.writeFileSync(outFile, JSON.stringify(out, null, 1));
  console.log(`${src.skill} v${src.skillVersion}: ${r.steps.length} steps, $${(r.cost || 0).toFixed(2)}, ${out.seconds} s -> ${outFile}`);
})().catch(e => { console.error(String(e && e.stack || e)); process.exit(1); });

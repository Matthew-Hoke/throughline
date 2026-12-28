#!/usr/bin/env node
'use strict';
// Throughline -> mtos from a terminal.
//   node tools/mtos.js plan <TASK>              what a run would do, nothing written
//   node tools/mtos.js run <TASK> [--model m]   write drafts + brief; stop at the first decision
//   node tools/mtos.js decisions                open decisions across tasks
//   node tools/mtos.js answer <TASK> <STEP> "text"
//   node tools/mtos.js import                   bring mtos results onto the board
// Run it from the project folder that holds .throughline/plan.json (or pass --root).
const path = require('path');
const P = require('../core/plan');
const M = require('../core/mtos');
const R = require('../core/results');
const SUB = require('../core/subtasks');

const argv = process.argv.slice(2);
const flag = n => { const i = argv.indexOf(n); return i >= 0 ? argv[i + 1] : undefined; };
const root = path.resolve(flag('--root') || process.cwd());
const cmd = argv[0];
const rules = () => { try { const r = require('../core/skills').fixedRules('step-prompter'); return typeof r === 'string' ? r : Array.isArray(r) ? r.join('\n') : String(r && r.text || ''); } catch { return ''; } };

function out(x) { process.stdout.write(typeof x === 'string' ? x + '\n' : JSON.stringify(x, null, 2) + '\n'); }

if (!P.exists(root)) { console.error(`no .throughline/plan.json in ${root}`); process.exit(2); }

if (cmd === 'plan') {
  const p = P.load(root); const t = p.tasks.find(x => x.id === argv[1]);
  if (!t) { console.error(`no task ${argv[1]}`); process.exit(2); }
  const run = M.planRun(t);
  out(`${t.id} · ${t.name}`);
  for (const s of run.auto) out(`  sub-agent  ${s.id} ${s.name}  -> ${M.draftName(t, s)}${s.verify ? '  check: ' + s.verify : ''}`);
  for (const b of run.blocked) out(`  waits      ${b.step.id} ${b.step.name}  after ${b.after.join(', ')}`);
  if (run.decide) out(`  DECIDE     ${run.decide.id} ${run.decide.name}  <- you, in Throughline`);
  for (const s of run.later) out(`  later      ${s.id} ${s.name}`);
} else if (cmd === 'run') {
  const p = P.load(root);
  const w = M.writeRun(root, p, argv[1], { model: flag('--model'), rules: rules(), force: argv.includes('--force') });
  out(w);
  out(`Brief for the Proctor: ${w.brief}. In mtos, open this project in Proctor mode and ask it to read the brief and send the drafts.`);
  if (w.decision) out(`Stopped at ${w.decision.step} (${w.decision.name}): answer it on the board or with: node tools/mtos.js answer ${argv[1]} ${w.decision.step} "your call"`);
} else if (cmd === 'decisions') {
  out(M.decisions(root).map(d => ({ task: d.task, step: d.step, name: d.name, answered: !!d.answer })));
} else if (cmd === 'answer') {
  const [, task, step, ...rest] = argv;
  const text = rest.filter(a => !a.startsWith('--')).join(' ');
  if (!task || !step || !text) { console.error('usage: answer <TASK> <STEP> "text"'); process.exit(2); }
  const p = P.load(root);
  const dec = M.answerDecision(root, p, task, step, text);
  P.save(root, p);
  out(`Recorded. Run again to write the drafts that waited: node tools/mtos.js run ${task}`);
  out(dec.answer);
} else if (cmd === 'milestone') {
  // node tools/mtos.js milestone <id|day:n>   every open task of the milestone to drafts, one worktree each
  const W = require('../core/workbench');
  out(W.runMilestone(root, P.load(root), argv[1], { model: flag('--model'), rules: rules() }));
} else if (cmd === 'merge') {
  const W = require('../core/workbench');
  out(W.mergeMilestone(root, String(argv[1]).replace(/^day:/, 'day-')));
} else if (cmd === 'import') {
  const p = P.load(root);
  const done = M.importResults(root, p, {
    setResult: (step, r, by) => SUB.setResult(step, r, by),
    record: (r, e) => R.recordResult(r, e),
  });
  P.save(root, p);
  out(done.length ? done : 'nothing new from mtos');
} else {
  out('usage: plan <TASK> | run <TASK> [--model m] [--force] | milestone <id|day:n> [--model m] | merge <id> | decisions | answer <TASK> <STEP> "text" | import   [--root dir]');
  process.exit(cmd ? 2 : 0);
}

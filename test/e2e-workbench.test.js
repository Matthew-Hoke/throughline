'use strict';
// The whole chain with a stand-in for MTOS: Run writes drafts and worktrees → "agents" commit in
// their worktrees and write running results, pane logs and passed results the way MTOS does →
// the board imports them by itself → agents() shows who is where → Merge lands the branches.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const P = require('../core/plan');
const MT = require('../core/mtos');
const W = require('../core/workbench');
const { createService } = require('../core/service');

test('end to end: run, fake MTOS, import, agents, merge', async () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'tl-e2e-'));
  const g = (a, cwd = d) => execFileSync('git', a, { cwd, stdio: 'pipe' }).toString().trim();
  g(['init', '-q', '-b', 'main']); g(['config', 'user.email', 't@t']); g(['config', 'user.name', 't']); g(['config', 'core.autocrlf', 'false']);
  fs.mkdirSync(path.join(d, 'src')); fs.writeFileSync(path.join(d, 'src', 'a.js'), 'a\n'); fs.writeFileSync(path.join(d, 'src', 'b.js'), 'b\n');
  g(['add', '.']); g(['commit', '-qm', 'init']);
  P.init(d, { title: 'E2E', days: 3 });
  const plan = P.load(d);
  plan.milestones = [{ id: 'm1', name: 'First', day: 2 }];
  plan.tasks = [{ id: 'T-1', name: 'Two files', cat: plan.categories[0].id, start: 1, end: 1, feeds: 'm1', status: 'todo', subtasks: [
    { id: 'S1', name: 'Change a', status: 'todo', prompt: 'edit a', files: ['src/a.js'], verify: 'node -e 0' },
    { id: 'S2', name: 'Change b', status: 'todo', prompt: 'edit b', files: ['src/b.js'] },
  ] }];
  P.save(d, plan);
  const svc = createService({ root: d, settings: () => ({ mode: 'cli' }) });

  // Run
  const run = await svc.handle('milestone.run', { id: 'm1' });
  assert.equal(run.merge.length, 2, 'disjoint files: one branch per step');
  // the folder view followed the save
  assert.ok(fs.existsSync(path.join(d, '.throughline', 'work', 'm1 First', 'T-1 Two files', 'CLAUDE.md')));

  // fake MTOS: both agents start (running results + logs), S1 finishes and passes
  const resDir = path.join(d, MT.RESULTS); fs.mkdirSync(resDir, { recursive: true });
  for (const b of run.merge) {
    fs.writeFileSync(path.join(resDir, `${b.draft}.json`), JSON.stringify({ status: 'running', name: b.draft }));
    fs.appendFileSync(path.join(resDir, `${b.draft}.log`), `> working on ${b.step}\nEditing ${b.step === 'S1' ? 'src/a.js' : 'src/b.js'}\n`);
  }
  let ag = await svc.handle('agents.state');
  assert.deepEqual(ag['T-1'].counts, { running: 2 });
  const s1 = run.merge.find(b => b.step === 'S1');
  fs.writeFileSync(path.join(d, s1.folder, 'src', 'a.js'), 'a2\n');
  g(['commit', '-qam', 'S1 done'], path.join(d, s1.folder));
  fs.writeFileSync(path.join(resDir, `${s1.draft}.json`), JSON.stringify({ status: 'passed', name: s1.draft, said: 'changed a', check: { command: 'node -e 0', exitCode: 0 }, changes: ['src/a.js'] }));

  // the board imports on its own
  const st = await svc.handle('state');
  const t = st.plan.tasks[0];
  assert.equal(t.subtasks[0].status, 'done'); assert.equal(t.subtasks[0].doneBy, 'mtos');
  assert.equal(t.subtasks[1].status, 'todo');
  ag = await svc.handle('agents.state');
  assert.deepEqual(ag['T-1'].counts, { passed: 1, running: 1 });
  const h = await svc.handle('work.history', { taskId: 'T-1' });
  assert.ok(h.entries.some(e => e.kind === 'log' && /Editing src\/a.js/.test(e.text)), 'the pane log is in the history');

  // Merge: S1 lands, S2 waits
  const m = await svc.handle('milestone.merge', { id: 'm1' });
  assert.deepEqual(m.merged, [s1.branch]);
  assert.equal(m.skipped.length, 1);
  assert.equal(fs.readFileSync(path.join(d, 'src', 'a.js'), 'utf8'), 'a2\n');
  assert.equal((await svc.handle('milestone.state', { id: 'm1' })).counts.merged, 1);
  ag = await svc.handle('agents.state');
  assert.equal(ag['T-1'].counts.merged, 1);
});

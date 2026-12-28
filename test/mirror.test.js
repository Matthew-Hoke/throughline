'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const MI = require('../core/mirror');
const P = require('../core/plan');

test('the folder view mirrors milestones, tasks, steps and the files they touch, and follows renames', () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'tl-mi-'));
  fs.mkdirSync(path.join(d, 'src')); fs.writeFileSync(path.join(d, 'src', 'a.js'), 'x');
  const plan = { title: 'P', milestones: [{ id: 'm1', name: 'Shell', when: 'Fri' }], tasks: [
    { id: 'A-1', name: 'Build: the shell?', feeds: 'm1', status: 'todo', doneWhen: 'opens', subtasks: [{ id: 's1', name: 'Write it', status: 'todo', prompt: 'do', files: ['src/a.js', 'src/missing.js'] }] },
    { id: 'B-1', name: 'Loose', status: 'todo', subtasks: [] },
  ] };
  const r = MI.sync(d, plan);
  assert.deepEqual(r, { milestones: 1, tasks: 2, files: 1 });
  const td = MI.taskDir(d, plan, plan.tasks[0]);
  assert.equal(path.basename(td), 'A-1 Build the shell');
  assert.ok(fs.readFileSync(path.join(td, 'CLAUDE.md'), 'utf8').includes('Done when:** opens'));
  assert.ok(fs.existsSync(path.join(td, 'steps', '1 Write it.md')));
  assert.equal(fs.readFileSync(path.join(td, 'files', 'src', 'a.js'), 'utf8'), 'x');
  assert.ok(fs.existsSync(path.join(d, MI.WORK, 'unassigned No milestone', 'B-1 Loose', 'CLAUDE.md')));
  plan.tasks[0].name = 'Build the shell v2';
  MI.sync(d, plan);
  assert.ok(fs.existsSync(path.join(d, MI.WORK, 'm1 Shell', 'A-1 Build the shell v2', 'CLAUDE.md')));
  assert.ok(!fs.existsSync(td), 'the old folder was renamed, not left beside');
});

test('every save of the plan refreshes the view', () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'tl-mi-'));
  const seen = [];
  P.onSave((root, plan) => seen.push(plan.title));
  P.init(d, { title: 'Hooked', days: 3 });
  assert.ok(seen.includes('Hooked'));
});

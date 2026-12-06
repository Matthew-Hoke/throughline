'use strict';
// Round 2 of the prompt review (2026-12-03): the look-first line, the free length and line-number
// checks, a fault with no other result, and past faults handed to the next breakdown.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const SUB = require('../core/subtasks');
const R = require('../core/results');
const C = require('../core/claude');

const words = n => Array.from({ length: n }, (_, i) => 'w' + i).join(' ');

test('the look-first line opens a written prompt and stays off a held one', () => {
  const task = { id: 'T-1', name: 'Tune', subtasks: SUB.normalize([
    { id: 'S1', name: 'Measure', prompt: 'Measure it.' },
    { id: 'S2', name: 'Fix', prompt: 'Fix what S1 finds.', waitsOn: ['S1'], held: true },
  ]) };
  const plan = { title: 'B' };
  const first = SUB.promptFor(plan, task, task.subtasks[0]);
  assert.ok(first.startsWith(SUB.LOOK_FIRST));
  assert.equal(first.split(SUB.LOOK_FIRST).length, 2, 'once, not twice');
  const held = SUB.promptFor(plan, task, task.subtasks[1]);
  assert.equal(task.subtasks[1].held, true);
  assert.match(held, /^THE PROMPT FOR THIS STEP IS NOT WRITTEN YET/);
  assert.doesNotMatch(held, /Before you change anything: open the files/);
});

test('length and line numbers are counted without a model', () => {
  assert.deepEqual(SUB.promptFlags({ prompt: words(400) }), { words: 400, long: false, lineNumbers: 0 });
  assert.equal(SUB.promptFlags({ prompt: words(401) }).long, true);
  assert.equal(SUB.promptFlags({ prompt: words(900), held: true }).long, false, 'a held step has no prompt to judge');
  assert.equal(SUB.promptFlags({ prompt: 'Change line 12 and lines 40 to 44 in a.js.' }).lineNumbers, 2);
  assert.equal(SUB.promptFlags({ prompt: 'Keep each line under 80 characters; outline the 3 cases.' }).lineNumbers, 0);
  assert.deepEqual(SUB.promptFlags({}), { words: 0, long: false, lineNumbers: 0 });
  assert.deepEqual(SUB.promptFlags(undefined), { words: 0, long: false, lineNumbers: 0 });

  const task = { id: 'T-1', name: 'Tune', subtasks: SUB.normalize([
    { id: 'S1', name: 'Long', prompt: words(450) },
    { id: 'S2', name: 'Numbered', prompt: 'Edit line 7.' },
    { id: 'S3', name: 'Done and long', prompt: words(450) + ' line 9', status: 'done' },
    { id: 'S4', name: 'Fine', prompt: 'Add the check to the save function.' },
  ]) };
  const lines = SUB.flagLines(task);
  assert.equal(lines.length, 2);
  assert.match(lines[0], /^Over 400 words: T-1\.S1 \(450 words\)\./);
  assert.match(lines[1], /^Line numbers quoted in the prompt text: T-1\.S2\./);
  assert.deepEqual(SUB.flagLines({ id: 'T-2', name: 'Empty' }), []);
});

test('a result may carry only the fault', () => {
  const task = { id: 'T-1', name: 'Tune', subtasks: SUB.normalize([{ id: 'S1', name: 'Measure', prompt: 'Measure it.' }]) };
  SUB.setResult(task.subtasks[0], { fault: 'missed' }, 'claude');
  assert.equal(task.subtasks[0].result.fault, 'missed');
  const again = SUB.normalize(JSON.parse(JSON.stringify(task.subtasks)));
  assert.equal(again[0].result.fault, 'missed', 'it survives a save and a load');
  const other = SUB.normalize([{ id: 'S1', name: 'x', prompt: 'y', result: { fault: 'nonsense' } }]);
  assert.equal(other[0].result, undefined, 'an unknown fault alone is no result');
});

test('past faults reach the next breakdown, newest first, and only real faults', t => {
  const root = path.join(__dirname, '.tmp', `lessons-${process.pid}-${Date.now()}`);
  fs.mkdirSync(root, { recursive: true });
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  assert.deepEqual(R.lessons(root), [], 'no log, no lessons');
  const say = (id, fault, text, at) => R.recordResult(root, { task: 'A-1', step: id, text, met: true, fault, at });
  say('S1', 'none', 'All fine.', '2026-12-01T10:00:00.000Z');
  say('S2', 'missed', 'A second file checks the same setting.', '2026-12-01T11:00:00.000Z');
  say('S3', 'stale', 'The count was 17, not 16.', '2026-12-02T11:00:00.000Z');
  say('S4', undefined, 'No fault said.', '2026-12-02T12:00:00.000Z');
  const got = R.lessons(root);
  assert.equal(got.length, 2);
  assert.match(got[0], /^A-1\.S3 \(a quoted fact was out of date\): The count was 17, not 16\./);
  assert.match(got[1], /^A-1\.S2 \(existing code was missed or misdescribed\)/);
  assert.equal(R.lessons(root, 1).length, 1);

  const block = C.lessonsBlock(got);
  assert.match(block, /WHAT EARLIER PROMPTS ON THIS PROJECT GOT WRONG/);
  assert.match(block, /- A-1\.S3 /);
  assert.equal(C.lessonsBlock([]), '');
  assert.equal(C.lessonsBlock(undefined), '');
  assert.equal(C.lessonsBlock(['', '  ']), '');
});

test('a copied prompt is flagged only for commits made after it was written', async t => {
  const { execFileSync } = require('child_process');
  const P = require('../core/plan');
  const { createService } = require('../core/service');
  const { repo, cleanup } = require('./helpers');
  const dir = repo('changedsince');
  t.after(() => cleanup(dir));
  const svc = createService({ root: dir, settings: { mode: 'off' } });
  await svc.handle('plan.init', { title: 'Demo', days: 3 });
  const { id } = await svc.handle('task.upsert', { task: { cat: 'build', name: 'Jump', start: 1 } });
  await svc.handle('subtask.upsert', { taskId: id, step: { name: 'Change jump', files: ['leap.js'], prompt: 'Change jump().' } });
  const setAt = at => { const p = P.load(dir); p.tasks[0].subtasks[0].promptAt = at; P.save(dir, p); };
  const commitAt = (when, text) => {
    fs.writeFileSync(path.join(dir, 'leap.js'), text);
    const env = { ...process.env, GIT_AUTHOR_DATE: when, GIT_COMMITTER_DATE: when };
    execFileSync('git', ['add', 'leap.js'], { cwd: dir, env });
    execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', 'commit', '-q', '-m', 'edit'], { cwd: dir, env });
  };
  commitAt('2026-06-01T10:00:05Z', '// one\n');

  setAt('2026-06-01T10:00:05.900Z'); // written later in the same second as the commit
  let r = await svc.handle('subtask.prompt', { taskId: id, stepId: 'S1' });
  assert.deepEqual(r.changed, [], 'the same second is not "since"');
  assert.equal(r.note, '');
  assert.ok(r.text.startsWith('Before you change anything'));

  setAt('2026-06-01T10:00:04.100Z'); // written before the commit
  r = await svc.handle('subtask.prompt', { taskId: id, stepId: 'S1' });
  assert.deepEqual(r.changed, ['leap.js']);
  assert.match(r.text, /^Note from the board: this file has been committed to since this prompt was written \(2026-06-01\): leap\.js\./);

  setAt('not a date');
  r = await svc.handle('subtask.prompt', { taskId: id, stepId: 'S1' });
  assert.deepEqual(r.changed, [], 'an unreadable time flags nothing');

  commitAt('2026-06-02T09:00:00Z', '// two\n');
  setAt('2026-06-01T12:00:00.000Z');
  r = await svc.handle('subtask.prompt', { taskId: id, stepId: 'S1' });
  assert.deepEqual(r.changed, ['leap.js'], 'one file, listed once');
});

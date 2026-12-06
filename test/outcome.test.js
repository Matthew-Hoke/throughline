'use strict';
// What a finished step leaves behind with no model call: a done row in the result log with the files git saw
// committed while it was worked on (touched) and those its file list does not name (outside); the summary
// numbers built on it; and the MCP reply that names the result fields still missing.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const P = require('../core/plan');
const R = require('../core/results');
const { createService } = require('../core/service');
const { freshDir, repo, cleanup, mcpClient } = require('./helpers');

// a repo whose first commit is dated well before the times the tests use
function oldRepo(name) {
  const dir = freshDir(name);
  const g = (args, when) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false', '-c', 'core.autocrlf=false', ...args],
    { cwd: dir, env: { ...process.env, ...(when ? { GIT_AUTHOR_DATE: when, GIT_COMMITTER_DATE: when } : {}) } });
  g(['init', '-q', '-b', 'main']);
  fs.writeFileSync(path.join(dir, 'game.js'), '// game\n');
  g(['add', '-A']);
  g(['commit', '-q', '-m', 'first'], '2026-01-01T00:00:00Z');
  const commitAt = (when, files) => {
    for (const f of files) fs.writeFileSync(path.join(dir, f), `// ${when}\n`);
    g(['add', ...files]);
    g(['commit', '-q', '-m', `edit ${files.join(' ')}`], when);
  };
  return { dir, commitAt };
}
const doneRows = dir => R.read(dir).filter(e => e.kind === 'done');
const setStep = (dir, fields) => { const p = P.load(dir); Object.assign(p.tasks[0].subtasks[0], fields); P.save(dir, p); };

test('marking a step done records the files committed since its prompt, and those outside its list', async t => {
  const { dir, commitAt } = oldRepo('outcome-git');
  t.after(() => cleanup(dir));
  const svc = createService({ root: dir, settings: { mode: 'off' } });
  await svc.handle('plan.init', { title: 'Demo', days: 3 });
  const { id } = await svc.handle('task.upsert', { task: { cat: 'build', name: 'Jump', start: 1 } });
  await svc.handle('subtask.upsert', { taskId: id, step: { name: 'Change jump', files: ['leap.js', 'docs/'], prompt: 'Change jump().' } });
  setStep(dir, { promptAt: '2026-06-01T10:00:05.900Z' });
  commitAt('2026-06-01T10:00:05Z', ['other.js']); // same second as the prompt: not "since"
  fs.mkdirSync(path.join(dir, 'docs'), { recursive: true });
  commitAt('2026-06-02T09:00:00Z', ['leap.js', 'extra.js', 'docs/jump.md']); // later: counts

  const r = await svc.handle('subtask.status', { taskId: id, stepId: 'S1', status: 'done' });
  assert.equal(r.ok, true);
  assert.deepEqual([...r.outcome.touched].sort(), ['docs/jump.md', 'extra.js', 'leap.js']);
  assert.deepEqual(r.outcome.outside, ['extra.js'], 'a listed folder covers the files in it');
  const rows = doneRows(dir);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].by, 'owner');
  assert.equal(rows[0].since, '2026-06-01T10:00:05.900Z');
  assert.equal(rows[0].sinceFrom, 'prompt');
  assert.deepEqual(rows[0].files, ['leap.js', 'docs/']);
  assert.ok(!rows[0].touched.includes('other.js'));
  assert.equal(R.read(dir).filter(e => e.kind === 'result').length, 0, 'a done row is not a result');

  // already done: marking it done again writes nothing new; reopening and finishing again does
  await svc.handle('subtask.status', { taskId: id, stepId: 'S1', status: 'done' });
  assert.equal(doneRows(dir).length, 1);
  await svc.handle('subtask.status', { taskId: id, stepId: 'S1', status: 'active' });
  await svc.handle('subtask.upsert', { taskId: id, step: { id: 'S1', name: 'Change jump', status: 'done' } });
  const again = doneRows(dir);
  assert.equal(again.length, 2, 'finishing it in the edit dialog writes the row too');
  // started just now, so its window starts then: the June commits are not this round's work
  assert.equal(again[1].sinceFrom, 'started');
  assert.deepEqual(again[1].touched, []);
  const row = R.steps(dir).find(x => x.step === 'S1');
  assert.equal(row.done, 2);
  assert.deepEqual(row.outside, []);
});

test('no git repository or no prompt time: the step is still done, the row has no git fields', async t => {
  const dir = freshDir('outcome-nogit');
  t.after(() => cleanup(dir));
  const svc = createService({ root: dir, settings: { mode: 'off' } });
  await svc.handle('plan.init', { title: 'Demo', days: 3 });
  const { id } = await svc.handle('task.upsert', { task: { cat: 'build', name: 'Jump', start: 1 } });
  await svc.handle('subtask.upsert', { taskId: id, step: { name: 'With prompt', files: ['a.js'], prompt: 'Do it.' } });
  await svc.handle('subtask.upsert', { taskId: id, step: { name: 'No prompt', files: ['b.js'] } });
  const r = await svc.handle('subtask.status', { taskId: id, stepId: 'S1', status: 'done' });
  assert.equal(r.ok, true);
  assert.equal(P.load(dir).tasks[0].subtasks[0].status, 'done');
  await svc.handle('subtask.status', { taskId: id, stepId: 'S2', status: 'done' });
  const rows = doneRows(dir);
  assert.deepEqual(rows.map(x => x.step), ['S1', 'S2']);
  for (const x of rows) { assert.equal(x.touched, undefined); assert.equal(x.outside, undefined); }
  assert.ok(rows[0].promptAt, 'the prompt time is kept when there is one');
  assert.equal(rows[1].promptAt, undefined);
});

test('the window starts at the latest of the prompt, the start, and the task\'s previous finished step', () => {
  const task = { subtasks: [
    { id: 'S1', status: 'done', doneAt: '2026-06-01T12:00:00.000Z' },
    { id: 'S2', status: 'todo', promptAt: '2026-06-01T10:00:00.000Z' },
    { id: 'S3', status: 'done', doneAt: '2026-06-09T00:00:00.000Z' }, // after "now" below: ignored
  ] };
  const now = Date.parse('2026-06-05T00:00:00Z');
  assert.deepEqual(R.windowStart(task, task.subtasks[1], now), { at: '2026-06-01T12:00:00.000Z', from: 'S1 done' });
  assert.deepEqual(R.windowStart(task, { ...task.subtasks[1], startedAt: '2026-06-02T08:00:00.000Z' }, now), { at: '2026-06-02T08:00:00.000Z', from: 'started' });
  assert.deepEqual(R.windowStart({ subtasks: [] }, task.subtasks[1], now), { at: '2026-06-01T10:00:00.000Z', from: 'prompt' });
  assert.equal(R.windowStart(task, { id: 'S9' }, now), null, 'no prompt time, no window');
  assert.deepEqual(R.outsideOf(['src/A.js', 'docs/x.md', 'b.js'], ['SRC\\a.js', './docs']), ['b.js'], 'case and slashes do not matter');
});

test('the summary counts the missing results, who said them, outside files, first tries and rework', t => {
  const root = path.join(__dirname, '.tmp', `outcome-sum-${process.pid}-${Date.now()}`);
  fs.mkdirSync(root, { recursive: true });
  t.after(() => cleanup(root));
  // S4 was marked done before done rows existed: only the plan knows
  P.save(root, P.normalize({ title: 'Demo', tasks: [{ id: 'A-1', name: 'Login', subtasks: ['S1', 'S2', 'S3', 'S4', 'S5'].map(id => ({ id, name: id, status: 'done' })) }] }));
  const skill = { skill: 'step-prompter', skillVersion: '9', wired: true };
  for (const step of ['S1', 'S2', 'S3', 'S4', 'S5']) R.recordPrompt(root, { task: 'A-1', step, prompt: 'Goal: x', skill, at: '2026-06-01T09:00:00.000Z' });
  R.recordPrompt(root, { task: 'B-1', step: 'S1', prompt: 'Goal: y', skill: { skill: 'step-prompter', skillVersion: '8' } });
  // S1: met, said by claude, done once, all its files listed
  R.recordResult(root, { task: 'A-1', step: 'S1', text: 'ok', met: true, fault: 'none', by: 'claude' });
  R.recordDone(root, { task: 'A-1', step: 'S1', by: 'claude', files: ['a.js'], since: 'x', touched: ['a.js'], at: '2026-06-01T10:00:00.000Z' });
  // S2: done with no result; touched a.js again (rework of S1) and a.js is not in its list (outside)
  R.recordDone(root, { task: 'A-1', step: 'S2', by: 'owner', files: ['b.js'], since: 'x', touched: ['b.js', 'a.js'], at: '2026-06-01T11:00:00.000Z' });
  // S3: claude said not met, the owner overruled it
  R.recordResult(root, { task: 'A-1', step: 'S3', text: 'no', met: false, by: 'claude' });
  R.recordResult(root, { task: 'A-1', step: 'S3', text: 'yes it is', met: true, by: 'owner', previous: { text: 'no', met: false, by: 'claude' } });
  R.recordDone(root, { task: 'A-1', step: 'S3', by: 'owner', files: ['c.js'], at: '2026-06-01T12:00:00.000Z' });
  // S5: met, but marked done twice (opened again in between)
  R.recordResult(root, { task: 'A-1', step: 'S5', text: 'ok', met: true, fault: 'stale', by: 'claude' });
  R.recordDone(root, { task: 'A-1', step: 'S5', by: 'claude', files: ['e.js'], touched: [], at: '2026-06-01T13:00:00.000Z' });
  R.recordDone(root, { task: 'A-1', step: 'S5', by: 'claude', files: ['e.js'], touched: ['e.js'], at: '2026-06-01T14:00:00.000Z' });

  const s = R.summary(root).find(x => x.skill === 'step-prompter@9');
  assert.deepEqual(
    { prompted: s.prompted, finished: s.finished, markedDone: s.markedDone, noResult: s.noResult, byOwner: s.byOwner, byClaude: s.byClaude, firstTry: s.firstTry, withOutside: s.withOutside, rework: s.rework, redone: s.redone, stale: s.stale },
    { prompted: 5, finished: 3, markedDone: 5, noResult: 2, byOwner: 1, byClaude: 2, firstTry: 1, withOutside: 1, rework: 1, redone: 1, stale: 1 },
  );
  const other = R.summary(root).find(x => x.skill === 'step-prompter@8');
  assert.deepEqual([other.markedDone, other.noResult, other.rework], [0, 0, 0], 'a step not finished is not missing a result');
  assert.deepEqual(R.rework(root), [{ task: 'A-1', step: 'S2', earlier: ['S1'], files: ['a.js'] }]);
  // the existing fields keep their meaning: a done row is never a result
  const row = R.steps(root).find(x => x.step === 'S2');
  assert.equal(row.results, 0);
  assert.equal(row.met, undefined);
  assert.equal(R.lessons(root).length, 1);
});

test('MCP: a step marked done without met or fault is still done, and the reply names what to send', async t => {
  const dir = repo('outcome-mcp');
  const c = mcpClient(dir);
  t.after(() => { c.close(); cleanup(dir); });
  await c.rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '0' } });
  P.init(dir, { title: 'Game', days: 4 });
  await c.tool('throughline_add_task', { cat: 'build', name: 'Wall jump', start: 1 });
  await c.tool('throughline_plan_steps', { task: 'BUILD-1', steps: [
    { name: 'Read jump code', prompt: 'Read game.js jump().', files: ['game.js'] },
    { name: 'Add wall jump', prompt: 'Add wallJump().', files: ['game.js'] },
  ] });

  let r = await c.tool('throughline_set_step', { step: 'BUILD-1.S1', status: 'done' });
  assert.equal(r.isError, false, r.text);
  const lines = r.text.split('\n').filter(l => /came with it/.test(l));
  assert.equal(lines.length, 1, 'one line');
  assert.match(lines[0], /BUILD-1\.S1 is done, but no met or fault or result came with it: send throughline_set_step again with step "BUILD-1\.S1" and result \(one or two lines\), met \(true or false\), fault \(none, stale, missed or wrong\)\./);
  assert.equal(P.load(dir).tasks[0].subtasks[0].status, 'done', 'the status change is not refused');

  r = await c.tool('throughline_set_step', { step: 'BUILD-1.S2', status: 'done', result: 'Added it.', met: true });
  assert.match(r.text, /no fault came with it: send throughline_set_step again with step "BUILD-1\.S2" and fault \(none, stale, missed or wrong\)\./);
  assert.doesNotMatch(r.text, /no met/);
  r = await c.tool('throughline_set_step', { step: 'BUILD-1.S2', status: 'done', fault: 'none' });
  assert.doesNotMatch(r.text, /came with it/, 'nothing missing, nothing said');

  const rows = doneRows(dir);
  assert.deepEqual(rows.map(x => [x.step, x.by]), [['S1', 'claude'], ['S2', 'claude']], 'one done row per step finished, from the agent');
  assert.ok(rows.every(x => Array.isArray(x.touched)), 'a git repo: touched is recorded (empty: nothing was committed since the prompts)');
  assert.deepEqual(rows[0].touched, []);
});

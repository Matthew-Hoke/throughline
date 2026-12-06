'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { createService } = require('../core/service');
const P = require('../core/plan');
const { repo, freshDir, git, cleanup } = require('./helpers');

test('plan: create, add tasks, move status, guard stale saves', async t => {
  const dir = freshDir('plan');
  t.after(() => cleanup(dir));
  const svc = createService({ root: dir, settings: { mode: 'off' } });
  let st = await svc.handle('state');
  assert.equal(st.exists, false);
  assert.equal(st.git.isRepo, false);
  st = await svc.handle('plan.init', { title: 'Demo', days: 10 });
  assert.equal(st.plan.title, 'Demo');
  assert.equal(st.plan.days, 10);
  assert.equal(st.plan.categories.length, 4);

  const { id } = await svc.handle('task.upsert', { task: { cat: 'build', name: 'Jump physics', start: 2, end: 3 } });
  assert.equal(id, 'BUILD-1');
  const { ids } = await svc.handle('tasks.addMany', { tasks: [{ cat: 'build', name: 'Landing', start: 3 }, { cat: 'ship', name: 'Zip', start: 9 }] });
  assert.deepEqual(ids, ['BUILD-2', 'SHIP-1']);
  await svc.handle('task.status', { id: 'BUILD-1', status: 'done' });
  await assert.rejects(svc.handle('task.status', { id: 'BUILD-1', status: 'finished' }), /Unknown status/);
  await svc.handle('status.update', { today: 3, dayState: 'paused', latest: 'Half way.', waiting: ['Say **go**', ''] });

  st = await svc.handle('state');
  assert.equal(st.stats.done, 1);
  assert.equal(st.stats.total, 3);
  assert.equal(st.plan.today, 3);
  assert.deepEqual(st.plan.waiting, ['Say **go**']);
  const stale = st.plan.rev - 1;
  await assert.rejects(svc.handle('plan.save', { plan: { ...st.plan, title: 'X' }, rev: stale }), e => e.code === 'CONFLICT');
  await svc.handle('plan.save', { plan: { ...st.plan, title: 'Renamed' }, rev: st.plan.rev });
  assert.equal(P.load(dir).title, 'Renamed');
  assert.equal(P.load(dir).tasks.length, 3, 'whole-plan save keeps tasks');

  await svc.handle('task.remove', { id: 'BUILD-2' });
  assert.deepEqual(P.load(dir).tasks.map(x => x.id), ['BUILD-1', 'SHIP-1']);
});

test('git: a named new file is logged even behind hundreds of other new files', async t => {
  const dir = repo('many-untracked');
  t.after(() => cleanup(dir));
  const svc = createService({ root: dir, settings: { mode: 'off' } });
  await svc.handle('plan.init', { title: 'Game' });
  // 450 new files that sort before the one we name, more than the 400 the working list shows
  fs.mkdirSync(path.join(dir, 'art'));
  for (let i = 0; i < 450; i++) fs.writeFileSync(path.join(dir, 'art', `f${String(i).padStart(3, '0')}.txt`), 'x\n');
  fs.mkdirSync(path.join(dir, 'tools'));
  fs.writeFileSync(path.join(dir, 'tools', 'check.py'), 'print(1)\nprint(2)\n');
  const { id } = await svc.handle('change.logWorking', { title: 'Checker', paths: ['tools/check.py'] });
  const ch = P.load(dir).changes.find(c => c.id === id);
  assert.deepEqual(ch.files.map(f => [f.path, f.added]), [['tools/check.py', 2]]);
  assert.match(fs.readFileSync(path.join(dir, '.throughline', 'diffs', `${id}.patch`), 'utf8'), /\+print\(2\)/);
});

test('git: working tree, line-level patches, and logging a change', async t => {
  const dir = repo('wip');
  t.after(() => cleanup(dir));
  const svc = createService({ root: dir, settings: { mode: 'off' } });
  await svc.handle('plan.init', { title: 'Game' });
  await svc.handle('task.upsert', { task: { cat: 'build', name: 'Better jump', start: 1 } });

  // edit a tracked file and add a new one
  fs.writeFileSync(path.join(dir, 'game.js'), ['function jump() {', '  return 10; // higher', '}', '', 'function land() {', '  return 2;', '}', ''].join('\n'));
  fs.mkdirSync(path.join(dir, 'src'));
  fs.writeFileSync(path.join(dir, 'src', 'dash.js'), 'export const dash = 3;\nexport const air = 1;\n');

  const w = await svc.handle('git.working');
  assert.equal(w.isRepo, true);
  const byPath = Object.fromEntries(w.files.map(f => [f.path, f]));
  assert.ok(byPath['game.js'] && byPath['src/dash.js'], `files: ${Object.keys(byPath)}`);
  assert.equal(byPath['game.js'].added, 1);
  assert.equal(byPath['game.js'].removed, 1);
  assert.equal(byPath['src/dash.js'].untracked, true);
  assert.equal(byPath['src/dash.js'].added, 2);
  assert.ok(!Object.keys(byPath).some(p => p.startsWith('.throughline/')), "the board's own files are not listed as work");

  const { file } = await svc.handle('git.workingFile', { path: 'game.js' });
  const changed = file.hunks.flatMap(h => h.lines).filter(l => l.t !== ' ');
  assert.deepEqual(changed.map(l => [l.t, l.o, l.n]), [['-', 2, null], ['+', null, 2]]);
  const nf = (await svc.handle('git.workingFile', { path: 'src/dash.js', untracked: true })).file;
  assert.equal(nf.status, 'added');
  assert.equal(nf.hunks[0].lines[1].n, 2);

  const { id } = await svc.handle('change.logWorking', {
    title: 'Higher jump', what: 'Jump returns 10.', why: 'Jumps felt short.', tasks: ['BUILD-1'],
    paths: ['game.js', 'src/dash.js'], complete: ['BUILD-1'],
  });
  assert.equal(id, 'CH-1');
  const plan = P.load(dir);
  const ch = plan.changes[0];
  assert.equal(ch.patch, 'CH-1.patch');
  assert.deepEqual(ch.files.map(f => [f.path, f.added, f.removed, f.ranges]), [['game.js', 1, 1, 'L2'], ['src/dash.js', 2, 0, 'L1–2']]);
  assert.equal(plan.tasks[0].status, 'done', 'complete marks the task done');
  assert.ok(fs.existsSync(path.join(dir, '.throughline', 'diffs', 'CH-1.patch')));

  const one = (await svc.handle('change.patch', { id: 'CH-1', path: 'src/dash.js' })).file;
  assert.equal(one.added, 2);
  const all = (await svc.handle('change.patch', { id: 'CH-1' })).files;
  assert.equal(all.length, 2);

  // commit it, then link the commit as its own change
  git(dir, 'add', 'game.js', 'src/dash.js');
  git(dir, 'commit', '-q', '-m', 'Higher jump and dash');
  const log = await svc.handle('git.log', { limit: 5 });
  assert.equal(log.commits[0].subject, 'Higher jump and dash');
  assert.equal(log.commits[0].files, 2);
  const sha = log.commits[0].sha;
  const cf = await svc.handle('git.commitFiles', { sha });
  assert.deepEqual(cf.files.map(f => [f.path, f.status]).sort(), [['game.js', 'modified'], ['src/dash.js', 'added']]);
  const k = (await svc.handle('git.commitFile', { sha, path: 'game.js' })).file;
  assert.equal(k.added, 1);
  const r = await svc.handle('change.logCommit', { sha: log.commits[0].short, why: 'Linked.' });
  const linked = P.load(dir).changes[0];
  assert.equal(r.id, 'CH-2');
  assert.equal(linked.title, 'Higher jump and dash');
  assert.deepEqual(linked.commits, [sha]);
  assert.equal(linked.files.find(f => f.path === 'game.js').ranges, 'L2');
  assert.equal((await svc.handle('change.patch', { id: 'CH-2', path: 'game.js' })).file.added, 1);
  const log2 = await svc.handle('git.log', { limit: 5 });
  assert.equal(log2.commits[0].change, 'CH-2');

  // editing a change keeps its files; deleting removes its snapshot
  await svc.handle('change.upsert', { change: { id: 'CH-1', title: 'Higher jump (edited)', files: [] } });
  assert.equal(P.load(dir).changes.find(c => c.id === 'CH-1').files.length, 2);
  await svc.handle('change.remove', { id: 'CH-1' });
  assert.ok(!fs.existsSync(path.join(dir, '.throughline', 'diffs', 'CH-1.patch')));
});

test('refuses paths outside the project and option-like commit ids', async t => {
  const dir = repo('guard');
  t.after(() => cleanup(dir));
  const svc = createService({ root: dir, settings: { mode: 'off' } });
  await svc.handle('plan.init', {});
  for (const p of ['../secret.txt', 'C:/Windows/win.ini', '/etc/passwd', 'a/../../b']) {
    await assert.rejects(svc.handle('git.workingFile', { path: p }), /Not a project file path/);
    await assert.rejects(svc.resolveFile(p), /Not a project file path/);
  }
  for (const sha of ['--output=x', 'HEAD', 'abc def', '']) {
    await assert.rejects(svc.handle('git.commitFiles', { sha }), /Not a commit id/);
  }
  // a plan that points a change at another file cannot read it
  P.mutate(dir, p => { p.changes.push({ id: 'CH-9', title: 'x', patch: '../../README.md', tasks: [], commits: [], files: [] }); });
  const r = await svc.handle('change.patch', { id: 'CH-9' });
  assert.deepEqual(r.files, []);
  await assert.rejects(svc.handle('nope'), /Unknown request/);
});

test('Claude off: status says so and calls fail cleanly', async t => {
  const dir = freshDir('off');
  t.after(() => cleanup(dir));
  const svc = createService({ root: dir, settings: { mode: 'off' } });
  await svc.handle('plan.init', {});
  const st = await svc.handle('claude.status');
  assert.equal(st.available, false);
  await assert.rejects(svc.handle('claude.ask', { question: 'hi' }), /Turned off/);
});

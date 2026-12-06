'use strict';
// Work numbers that size the Flow shapes: real lines once done, estimates
// before that, a marked guess when there is neither.
const test = require('node:test');
const assert = require('node:assert/strict');
const P = require('../core/plan');
const { createService } = require('../core/service');
const { freshDir, cleanup } = require('./helpers');

test('sizes come from real lines, then estimates, then a marked guess', () => {
  const plan = P.normalize({
    tasks: [
      { id: 'A-1', name: 'done with code', start: 1, status: 'done', estimate: { lines: 999 } },
      { id: 'A-2', name: 'estimated', start: 2, end: 3, estimate: { lines: '400', hours: '3.5' } },
      { id: 'A-3', name: 'guessed', start: 4, end: 5 },
      { id: 'A-4', name: 'done, no code', start: 1, status: 'done', estimate: { lines: 120, hours: 1 } },
    ],
    changes: [
      { id: 'CH-1', title: 'one', tasks: ['A-1'], files: [{ path: 'a.js', added: 90, removed: 10 }], minutes: 120 },
      { id: 'CH-2', title: 'shared', tasks: ['A-1', 'A-2'], files: [{ path: 'b.js', added: 40, removed: 0 }] },
    ],
  });
  const M = P.metrics(plan);
  const a1 = M.byTask['A-1'];
  assert.deepEqual([a1.added, a1.removed, a1.lines, a1.size, a1.sizeFrom], [110, 10, 120, 120, 'actual'], 'a shared note is split between its tasks');
  assert.equal(a1.tokens, 120 * P.TOKENS_PER_LINE);
  assert.equal(a1.spent, 2, 'minutes on change notes count as time spent');
  const a2 = M.byTask['A-2'];
  assert.deepEqual([a2.size, a2.sizeFrom, a2.hoursLeft], [400, 'estimate', 3.5]);
  const a3 = M.byTask['A-3'];
  assert.equal(a3.sizeFrom, 'guess');
  assert.equal(a3.size, 2 * 150);
  assert.equal(M.byTask['A-4'].sizeFrom, 'estimate');
  assert.equal(M.totals.linesDone, 120);
  assert.equal(M.totals.doneEst, 120, 'finished work with no code logged is counted as estimated');
  assert.equal(M.totals.hoursLeft, 3.5 + 5);
  assert.equal(M.totals.unestimated, 1);
  assert.equal(M.totals.guessed, 1);
});

test('estimates and links are cleaned up; bad numbers are dropped', () => {
  const p = P.normalize({ tasks: [
    { id: 'A-1', name: 'x', start: 1, estimate: { lines: 'lots', hours: -2 }, after: [] },
    { id: 'A-2', name: 'y', start: 2, estimate: { lines: 12.6 }, after: ['A-1', ''] },
  ] });
  assert.deepEqual(p.tasks[0].estimate, { lines: undefined, hours: 0, by: undefined, note: undefined });
  assert.equal(p.tasks[0].after, undefined, 'an empty list means the default order');
  assert.equal(p.tasks[1].estimate.lines, 13);
  assert.deepEqual(p.tasks[1].after, ['A-1']);
});

test('status changes record when work started and finished', async t => {
  const dir = freshDir('times');
  t.after(() => cleanup(dir));
  const svc = createService({ root: dir, settings: { mode: 'off' } });
  await svc.handle('plan.init', {});
  const { id } = await svc.handle('task.upsert', { task: { cat: 'build', name: 'Timed', start: 1 } });
  await svc.handle('task.status', { id, status: 'active' });
  let tk = P.load(dir).tasks[0];
  assert.ok(tk.startedAt && !tk.doneAt);
  await svc.handle('task.status', { id, status: 'done' });
  tk = P.load(dir).tasks[0];
  assert.ok(tk.doneAt);
  const st = await svc.handle('state');
  assert.ok(st.metrics.byTask[id].spent !== undefined, 'state carries the work numbers');
  await svc.handle('task.status', { id, status: 'active' });
  assert.equal(P.load(dir).tasks[0].doneAt, undefined, 'reopening clears the finish time');
});

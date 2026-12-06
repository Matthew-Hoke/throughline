'use strict';
// 0.15: one figure for each worker on a task (three sets of six pixel
// figures), and nothing is planned for work that is already finished.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const P = require('../core/plan');
const C = require('../core/claude');
const { createService } = require('../core/service');
const { freshDir, cleanup } = require('./helpers');

function loadPets() {
  const box = { window: {} };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '..', 'ui', 'pets.js'), 'utf8'), box);
  return box.window.TLPets;
}

test('three sets of six figures, each a clean 16 x 16 sprite', () => {
  const Pets = loadPets();
  assert.deepEqual([...Pets.SET_IDS], ['tools', 'pets', 'creatures']);
  const seen = new Set();
  for (const id of Pets.SET_IDS) {
    const kinds = Pets.SETS[id].kinds;
    assert.equal(kinds.length, 6, `${id} has six figures`);
    for (const k of kinds) {
      assert.ok(!seen.has(k), `${k} is in one set only`);
      seen.add(k);
      const s = Pets.SPRITES[k];
      assert.equal(s.body.length, 14, `${k}: 14 rows of body`);
      const feet = Array.isArray(s.feet) ? s.feet.flat() : [];
      for (const row of [...s.body, ...feet]) {
        assert.equal(row.length, 16, `${k}: a row is 16 wide`);
        for (const ch of row) assert.ok(ch === '.' || ch === 'e' || s.pal[ch], `${k}: colour "${ch}" is in its palette`);
      }
      assert.ok(s.body.some(r => r.includes('e')), `${k} has eyes`);
      const art = Pets.art(k);
      for (const frame of ['fa', 'fb', 'fz']) assert.ok(art.includes(`class="${frame}"`), `${k} has frame ${frame}`);
    }
  }
  assert.equal(seen.size, 18);
  // every worker on a task gets its own figure; a seventh starts again
  assert.deepEqual([1, 2, 3, 4, 5, 6, 7].map(n => Pets.kindFor('tools', n)), ['cone', 'hammer', 'wrench', 'laptop', 'lens', 'brush', 'cone']);
  // a choice saved by an older version (one figure's name) still means its set
  assert.equal(Pets.setOf('cone'), 'tools');
  assert.equal(Pets.setOf('bunny'), 'pets');
  assert.equal(Pets.setOf('slime'), 'creatures');
  assert.equal(Pets.setOf(undefined), 'tools');
});

test('workers join a task, are seen by every board, and leave', async t => {
  const dir = freshDir('crew');
  t.after(() => cleanup(dir));
  const svc = createService({ root: dir, settings: { mode: 'off' } });
  await svc.handle('plan.init', { title: 'W', days: 3 });
  const { ids } = await svc.handle('tasks.addMany', { tasks: [{ cat: 'build', name: 'One', start: 1 }, { cat: 'build', name: 'Two', start: 1 }] });
  const [one, two] = ids;

  const a = await svc.handle('worker.join', { taskId: one });
  const b = await svc.handle('worker.join', { taskId: one });
  const c = await svc.handle('worker.join', { id: 'my-window', name: 'Sound window', taskId: two });
  assert.deepEqual([a.n, b.n, c.n], [1, 2, 3]);
  assert.equal(c.name, 'Sound window');
  // a second board on the same folder sees them (they are kept in the plan)
  const other = createService({ root: dir, settings: { mode: 'off' } });
  assert.deepEqual((await other.handle('worker.list')).workers.map(w => [w.n, w.task]), [[1, one], [2, one], [3, two]]);
  assert.equal((await other.handle('state')).plan.workers.length, 3);

  // joining again with the same id moves that worker, it does not add one
  await svc.handle('worker.join', { id: 'my-window', taskId: one });
  assert.deepEqual(P.load(dir).workers.map(w => [w.n, w.task]), [[1, one], [2, one], [3, one]]);

  // six to a task
  for (let i = 0; i < 3; i++) await svc.handle('worker.join', { taskId: one });
  await assert.rejects(svc.handle('worker.join', { taskId: one }), /already has 6 workers/);

  // leaving frees the number for the next one
  await svc.handle('worker.leave', { id: b.id });
  assert.equal((await svc.handle('worker.join', { taskId: two })).n, 2);

  // nobody is put on finished work, and a finished task lets its workers go
  await svc.handle('task.status', { id: two, status: 'done' });
  await assert.rejects(svc.handle('worker.join', { taskId: two }), /is finished/);
  assert.ok((await svc.handle('worker.list')).workers.every(w => w.task === one));
});

test('nothing is planned for work that is already finished', () => {
  assert.match(C.DONE_RULE, /Plan only what is left/);
  assert.match(C.DONE_RULE, /do not make a step for it/);
  assert.doesNotMatch(C.DONE_RULE, /packet|netcode|Unity|C#|npm|fighter/i);
});

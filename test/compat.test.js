'use strict';
// An older copy of the board (still open in a window) must not drop fields a
// newer version wrote when it saves the plan.
const test = require('node:test');
const assert = require('node:assert/strict');
const P = require('../core/plan');
const { mergeKept } = require('../core/importer');

test('unknown fields survive a load and save', () => {
  const p = P.normalize({
    future: { layout: 'rings' }, notes: [{ id: 'gap', title: 'Gap', svg: '<svg></svg>' }],
    tasks: [{ id: 'A-1', name: 'a', start: 1, colour: 'teal' }],
    changes: [{ id: 'CH-1', title: 't', mood: 'calm' }],
  });
  const again = P.normalize(JSON.parse(JSON.stringify(p)));
  assert.deepEqual(again.future, { layout: 'rings' });
  assert.equal(again.tasks[0].colour, 'teal');
  assert.equal(again.changes[0].mood, 'calm');
  assert.equal(again.notes[0].title, 'Gap');
  assert.equal(P.normalize(JSON.parse('{"__proto__": {"polluted": 1}}')).polluted, undefined);
  assert.equal({}.polluted, undefined);
});

test('re-importing a tracker page keeps work done on the board', () => {
  const old = P.normalize({
    rev: 4,
    tasks: [{ id: 'A-1', name: 'a', start: 1, estimate: { lines: 300, hours: 2 }, after: ['A-0'], startedAt: '2026-11-29T10:00:00Z' }],
    changes: [
      { id: 'CH-1', title: 'from the page' },
      { id: 'CH-9', title: 'logged with code', files: [{ path: 'x.js', added: 3 }], patch: 'CH-9.patch' },
    ],
  });
  const fresh = P.normalize({ tasks: [{ id: 'A-1', name: 'a', start: 1 }], changes: [{ id: 'CH-1', title: 'from the page, newer words' }] });
  const m = mergeKept(old, fresh);
  assert.equal(m.rev, 5);
  assert.deepEqual(m.tasks[0].estimate, { lines: 300, hours: 2, by: undefined, note: undefined });
  assert.deepEqual(m.tasks[0].after, ['A-0']);
  assert.equal(m.tasks[0].startedAt, '2026-11-29T10:00:00Z');
  assert.deepEqual(m.changes.map(c => c.id), ['CH-9', 'CH-1']);
  assert.equal(m.changes[1].title, 'from the page, newer words');
});

test('layout is flow or pipeline, flow by default, picked by hand', () => {
  assert.equal(P.normalize({ title: 'x' }).layout, 'flow');
  assert.equal(P.normalize({ title: 'x', layout: 'pipeline' }).layout, 'pipeline');
  assert.equal(P.normalize({ title: 'x', layout: 'spiral' }).layout, 'flow');
});

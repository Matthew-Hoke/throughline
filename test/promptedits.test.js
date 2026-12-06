'use strict';
// The prompt tuner: edits are recorded only when the owner changes an existing prompt, tagged by what
// changed, and a pattern needs several edits across several steps before it is called one.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { freshDir, cleanup } = require('./helpers');
const PE = require('../core/promptedits');

const BASE = 'Goal: add the setting.\nFiles: a.js';

test('a changed prompt is recorded with what was added and its tags', () => {
  const d = freshDir('pe');
  try {
    const r = PE.record(d, { task: 'T-1', step: 'S1', before: BASE, after: BASE + '\nDo not change b.js because it is shared.\nRun the tests and show the output.' });
    assert.deepEqual(r.added.length, 2);
    for (const t of ['added-limit', 'added-check', 'added-reason']) assert.ok(r.tags.includes(t), t);
    assert.equal(PE.read(d).length, 1);
  } finally { cleanup(d); }
});

test('nothing is recorded for an empty or unchanged prompt', () => {
  const d = freshDir('pe');
  try {
    assert.equal(PE.record(d, { task: 'T', step: 'S1', before: '', after: 'x' }), null);
    assert.equal(PE.record(d, { task: 'T', step: 'S1', before: BASE, after: BASE }), null);
    assert.equal(PE.read(d).length, 0);
  } finally { cleanup(d); }
});

test('a pattern needs three edits, and prompts the owner wrote are left out', () => {
  const d = freshDir('pe');
  try {
    for (let i = 1; i <= 2; i++) PE.record(d, { task: 'T', step: `S${i}`, before: BASE, after: BASE + '\nRun the tests.' });
    assert.equal(PE.patterns(d).enough, false);
    PE.record(d, { task: 'T', step: 'S3', before: BASE, after: BASE + '\nRun the tests.' });
    PE.record(d, { task: 'T', step: 'S4', before: BASE, after: BASE + '\nRun the tests.', fromGenerated: false });
    const p = PE.patterns(d);
    assert.equal(p.edits, 3);
    assert.equal(p.enough, true);
    assert.equal(p.tags.find(t => t.tag === 'added-check').n, 3);
    assert.equal(p.addedLines[0].n, 3);
  } finally { cleanup(d); }
});

test('saving a changed prompt through the service logs it; other saves do not', async () => {
  const { repo } = require('./helpers');
  const { createService } = require('../core/service');
  const P = require('../core/plan');
  const d = repo('pe-service');
  try {
    const svc = createService({ root: d, settings: { mode: 'off' } });
    const plan = P.normalize({ title: 't', tasks: [{ id: 'T-1', title: 'one', subtasks: [{ id: 'S1', name: 'a', prompt: BASE, promptBy: 'claude' }] }] });
    P.save(d, plan);
    await svc.handle('subtask.upsert', { taskId: 'T-1', step: { id: 'S1', name: 'a', note: 'only a note' } });
    assert.equal(PE.read(d).length, 0, 'a note change is not a prompt edit');
    await svc.handle('subtask.upsert', { taskId: 'T-1', step: { id: 'S1', name: 'a', prompt: BASE + '\nRun the tests.' } });
    const e = PE.read(d);
    assert.equal(e.length, 1);
    assert.equal(e[0].fromGenerated, true);
  } finally { cleanup(d); }
});

// Issue 3 of the self-updating loop: an edit is a disagreement, not a truth. A pattern becomes a proposal
// only when the edited steps did at least as well as untouched ones on results no model wrote.
test('outcome support: edits that go with failing checks are held; claude-said results count for nothing', () => {
  const d = freshDir('pe');
  try {
    const R = require('../core/results');
    const mk = (step, by, met) => { R.recordPrompt(d, { task: 'T', step, prompt: 'p' }); R.recordResult(d, { task: 'T', step, met, by }); };
    const edited = [];
    for (const s of ['S1', 'S2', 'S3']) { edited.push(PE.record(d, { task: 'T', step: s, before: BASE, after: BASE + '\nRun the tests.' })); mk(s, 'check', false); }
    for (const s of ['S4', 'S5', 'S6']) mk(s, 'check', true);
    const bad = PE.outcomeSupport(d, edited);
    assert.equal(bad.supported, false); assert.match(bad.why, /did not help/);
    // the same edits, but the checks passed: supported
    const d2 = freshDir('pe2');
    try {
      const ed2 = [];
      for (const s of ['S1', 'S2', 'S3']) { ed2.push(PE.record(d2, { task: 'T', step: s, before: BASE, after: BASE + '\nRun the tests.' })); mk2(d2, s, 'check', true); }
      mk2(d2, 'S4', 'check', false);
      const good = PE.outcomeSupport(d2, ed2);
      assert.equal(good.supported, true); assert.equal(good.editedResults, 3);
      // only claude's word on the edited steps: not enough
      const d3 = freshDir('pe3');
      try {
        const ed3 = [];
        for (const s of ['S1', 'S2', 'S3']) { ed3.push(PE.record(d3, { task: 'T', step: s, before: BASE, after: BASE + '\nRun the tests.' })); mk2(d3, s, 'claude', true); }
        const weak = PE.outcomeSupport(d3, ed3);
        assert.equal(weak.supported, false); assert.match(weak.why, /independent result/);
      } finally { cleanup(d3); }
    } finally { cleanup(d2); }
    function mk2(root, step, by, met) { R.recordPrompt(root, { task: 'T', step, prompt: 'p' }); R.recordResult(root, { task: 'T', step, met, by }); }
  } finally { cleanup(d); }
});

test('project words in an added line are spotted, so the rule is marked for generalising', () => {
  assert.deepEqual(PE.projectWords('Do not change `link.js` or the STOP_LIST in core/wake.js').sort(), ['STOP_LIST', 'core/wake.js', 'link.js']);
  assert.deepEqual(PE.projectWords('Run the tests and show the output.'), []);
});

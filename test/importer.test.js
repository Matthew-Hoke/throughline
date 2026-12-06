'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { fromTrackerHtml } = require('../core/importer');
const P = require('../core/plan');

const SRC = path.join(__dirname, '..', 'examples', 'thrash-fighters-beta', 'tracker-source.html');

test('imports the live tracker page', { skip: !fs.existsSync(SRC) && 'example tracker page not present' }, () => {
  const { plan, missingDays } = fromTrackerHtml(fs.readFileSync(SRC, 'utf8'));
  const st = P.stats(plan);
  assert.equal(plan.title, 'Thrash Fighters Beta Plan');
  assert.equal(plan.tag, 'v0.7.0-beta.1');
  assert.equal(plan.days, 14);
  assert.equal(plan.categories.length, 6);
  assert.deepEqual(plan.categories.map(c => c.id), ['art', 'modes', 'fight', 'sound', 'engine', 'ship']);
  assert.equal(st.total, 40);
  assert.equal(plan.milestones.length, 4);
  assert.deepEqual(plan.milestones.map(m => [m.id, m.day, m.gate]), [['beta1', 9, false], ['steam', null, true], ['online', 12, true], ['beta2', 14, false]]);
  assert.equal(plan.changes.length, 18, 'the day-9 page');
  assert.equal(plan.changes[0].id, 'CH-18');
  assert.ok(plan.changes.every(c => c.what && c.title), 'every change has words');
  assert.equal(plan.waiting.length, 7);
  assert.match(plan.waiting[0], /^Play-test beta\.1 \(SHIP-7\)/);
  assert.equal(plan.today, 9);
  assert.equal(plan.dayState, 'paused', 'waiting on you reads as paused');
  assert.equal(st.done, 29);
  assert.equal(plan.decisions.length, 4);
  assert.deepEqual(missingDays, []);
  const cpu = plan.tasks.find(t => t.name === 'CPU levels 1–5');
  assert.deepEqual([cpu.cat, cpu.start, cpu.end, cpu.feeds, cpu.short], ['fight', 4, 5, 'beta1', 'CPU levels']);
  assert.equal(plan.tasks.find(t => t.name.startsWith('Steam capsules')).feeds, 'steam');
  assert.equal(plan.tasks.find(t => t.name === 'Rollback loop').feeds, 'online');
});

test('rejects a page with no tracker in it', () => {
  const { plan } = fromTrackerHtml('<html><body><h1>Hello</h1></body></html>');
  assert.equal(plan.tasks.length, 0);
});

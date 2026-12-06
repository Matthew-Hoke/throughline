'use strict';
// Plans counted in named steps (stages L0..L6) instead of numbered days.
const test = require('node:test');
const assert = require('node:assert/strict');
const P = require('../core/plan');
const { planText } = require('../mcp/server.js');

test('named steps set the length and the labels', () => {
  const plan = P.normalize({
    unit: 'Stage', today: 9, days: 40,
    steps: [{ short: 'L0', name: 'Clean the desk' }, { short: 'L1', name: 'Proof' }, { short: 'L2A', name: 'Exact colors' }, { short: '', name: 'dropped' }],
    tasks: [{ id: 'RT-1', name: 'Paper', start: 2, end: 3, status: 'done' }, { id: 'RT-2', name: 'Gate', start: 3 }],
  });
  assert.equal(plan.days, 3, 'length comes from the steps');
  assert.equal(plan.today, 3, 'today is kept inside the plan');
  assert.equal(P.where(plan), 'Stage L2A (Exact colors), 3 of 3');
  assert.equal(P.span(plan, plan.tasks[0]), 'L1–L2A');
  assert.equal(P.span(plan, plan.tasks[1]), 'L2A');
  const text = planText(plan);
  assert.match(text, /Stage L2A \(Exact colors\), 3 of 3/);
  assert.match(text, /Stages \(number = position\): 1 L0 Clean the desk · 2 L1 Proof · 3 L2A Exact colors/);
  assert.match(text, /RT-1 \[done\] L1–L2A/);
});

test('plain day plans read as before', () => {
  const plan = P.normalize({ today: 2, tasks: [{ id: 'A-1', name: 'x', start: 4, end: 5 }] });
  assert.equal(plan.unit, 'Day');
  assert.deepEqual(plan.steps, []);
  assert.equal(P.where(plan), 'Day 2 of 14');
  assert.equal(P.span(plan, plan.tasks[0]), 'D4–5');
});

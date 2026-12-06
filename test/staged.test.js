'use strict';
// 0.14: steps whose content depends on an earlier result are held back and
// written when the result is in; every prompt carries the same standing
// lines; steps write a result back; marking a step out of order warns; the
// task's finish line has its own met / not met.
const test = require('node:test');
const assert = require('node:assert/strict');
const P = require('../core/plan');
const C = require('../core/claude');
const SUB = require('../core/subtasks');
const { createService } = require('../core/service');
const { freshDir, cleanup } = require('./helpers');

function standIn(t, over) {
  const keep = { status: C.status, breakdownTask: C.breakdownTask, refineStep: C.refineStep };
  t.after(() => Object.assign(C, keep));
  Object.assign(C, { status: () => ({ available: true, mode: 'cli', cli: 'stand-in' }) }, over);
}

const PLANNED = [
  { name: 'Measure it', prompt: 'Measure the thing.', checks: ['A number is reported'], waitsOn: [] },
  { name: 'Fix what the measurement shows', prompt: 'Fix whatever step 1 finds.', checks: [], waitsOn: [1] },
  { name: 'Close the task', prompt: 'Check the finish line.', checks: ['The finish line is checked'], waitsOn: [] },
];

test('a step that depends on a result is held until the result is in', async t => {
  const seen = [];
  standIn(t, {
    breakdownTask: async () => ({ steps: PLANNED, note: 'Measure, then fix.', cost: 1 }),
    refineStep: async ({ step, task }) => {
      seen.push({ held: step.held, results: task.subtasks.filter(s => s.result).map(s => s.result.text) });
      return { prompt: 'Raise the limit the measurement found to be too low.', checks: ['The measured number passes'], note: 'Written from the result.', cost: 0.3 };
    },
  });
  const dir = freshDir('staged');
  t.after(() => cleanup(dir));
  const svc = createService({ root: dir, settings: {} });
  await svc.handle('plan.init', { title: 'Staged', days: 3 });
  const { id } = await svc.handle('task.upsert', { task: { cat: 'build', name: 'Tune it', start: 1, doneWhen: 'The thing is fast enough.' } });
  await svc.handle('claude.breakdown', { taskId: id });

  const steps = () => P.load(dir).tasks.find(x => x.id === id).subtasks;
  assert.deepEqual(steps().map(s => [s.id, !!s.held, s.waitsOn || []]), [['S1', false, []], ['S2', true, ['S1']], ['S3', false, []]]);

  // its prompt says so, and nothing is spent on writing it from a guess
  let text = (await svc.handle('subtask.prompt', { taskId: id, stepId: 'S2' })).text;
  assert.match(text, /NOT WRITTEN YET/);
  assert.match(text, /result of S1/);
  await assert.rejects(svc.handle('claude.refineStep', { taskId: id, stepId: 'S2' }), /waits on the result of S1/);
  assert.equal(seen.length, 0);

  // marking it before S1 warns, but is not refused
  const early = await svc.handle('subtask.status', { taskId: id, stepId: 'S2', status: 'active' });
  assert.match(early.warn, /comes after S1/);
  assert.match(early.warn, /not written yet/);
  await svc.handle('subtask.status', { taskId: id, stepId: 'S2', status: 'todo' });

  // S1 finishes and writes its result back
  const ok = await svc.handle('subtask.status', { taskId: id, stepId: 'S1', status: 'done' });
  assert.equal(ok.warn, undefined);
  await svc.handle('subtask.result', { taskId: id, stepId: 'S1', text: 'The limit is too low, not the loop.', met: true });
  assert.deepEqual(steps()[0].result.met, true);
  assert.equal(steps()[0].doneBy, 'owner');

  // now it is written, from the result
  await svc.handle('claude.refineStep', { taskId: id, stepId: 'S2' });
  assert.deepEqual(seen, [{ held: true, results: ['The limit is too low, not the loop.'] }]);
  const s2 = steps()[1];
  assert.equal(s2.held, undefined);
  assert.match(s2.prompt, /Raise the limit/);
  text = (await svc.handle('subtask.prompt', { taskId: id, stepId: 'S2' })).text;
  assert.doesNotMatch(text, /NOT WRITTEN YET/);
  assert.match(text, /What the steps before this one reported:\n- S1 Measure it: The limit is too low, not the loop\./);

  // writing a held prompt by hand releases it too
  await svc.handle('claude.breakdown', { taskId: id });
  const again = steps().find(s => s.held);
  await svc.handle('subtask.upsert', { taskId: id, step: { id: again.id, name: again.name, prompt: 'Written by hand.' } });
  assert.equal(steps().find(s => s.id === again.id).held, undefined);
});

test('every prompt carries the standing lines, and the last one closes the task', () => {
  const plan = { title: 'B' };
  const task = { id: 'T-1', name: 'Tune it', doneWhen: 'The thing is fast enough.', subtasks: SUB.normalize([
    { id: 'S1', name: 'Measure it', prompt: 'Measure.', checks: ['A number is reported'], status: 'done', result: { text: 'It took 40.', met: false } },
    { id: 'S2', name: 'Close the task', prompt: 'Check it.' },
  ]) };
  const first = SUB.promptFor(plan, task, task.subtasks[0]);
  const last = SUB.promptFor(plan, task, task.subtasks[1]);
  for (const text of [first, last]) {
    assert.match(text, /find the cause, make the smallest fix that unblocks it, and report it apart/);
    assert.match(text, /^Before you change anything: open the files this step names/, 'the look-first line opens the prompt');
    assert.match(text, /report in three lines/);
  }
  assert.doesNotMatch(first, /last step of the task/);
  assert.match(last, /last step of the task\. The task's finish line is: The thing is fast enough\./);
  assert.match(last, /It took 40\. \(its "done when" was NOT met\)/);
  assert.match(SUB.promptForAll(plan, task), /smallest fix that unblocks it/);
});

test('the finish line is met or not on its own, apart from the steps', async t => {
  const dir = freshDir('goal');
  t.after(() => cleanup(dir));
  const svc = createService({ root: dir, settings: { mode: 'off' } });
  await svc.handle('plan.init', { title: 'G', days: 3 });
  const { id } = await svc.handle('task.upsert', { task: { cat: 'build', name: 'Tune it', start: 1, doneWhen: 'Fast enough.' } });
  const goal = () => P.load(dir).tasks.find(x => x.id === id).goalMet;
  assert.equal(goal(), undefined);
  await svc.handle('task.goal', { id, met: false });
  assert.equal(goal(), false);
  await svc.handle('task.goal', { id, met: true });
  assert.equal(goal(), true);
  await svc.handle('task.goal', { id, met: null });
  assert.equal(goal(), undefined);
});

test('the new rules are general too', () => {
  for (const text of [C.PROMPT_RULES, C.HOLD_RULE, SUB.STANDING, SUB.LOOK_FIRST]) assert.doesNotMatch(text, /packet|netcode|Unity|C#|npm|fighter/i);
  assert.match(C.PROMPT_RULES, /Facts by their source/);
  assert.match(C.PROMPT_RULES, /when the answer is no/);
  assert.match(C.PROMPT_RULES, /known to be good/);
  assert.match(C.PROMPT_RULES, /tries them first/);
  assert.match(C.HOLD_RULE, /Do not guess that result/);
});

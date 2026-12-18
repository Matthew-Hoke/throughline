'use strict';
// 0.13: the chat stays for the session, finished work costs no Claude usage
// unless the owner asks, and tasks record when they were last touched.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const P = require('../core/plan');
const C = require('../core/claude');
const { createService } = require('../core/service');
const { freshDir, cleanup } = require('./helpers');

function standIn(t, over) {
  const keep = { status: C.status, ask: C.ask, breakdownTask: C.breakdownTask, refineStep: C.refineStep, estimateTasks: C.estimateTasks };
  t.after(() => Object.assign(C, keep));
  Object.assign(C, { status: () => ({ available: true, mode: 'cli', cli: 'stand-in' }) }, over);
}

test('questions and answers stay until the session ends', async t => {
  const seen = [];
  standIn(t, {
    ask: async ({ question, history }) => {
      seen.push(history.map(h => h.q));
      if (question === 'boom') throw new Error('Claude stumbled');
      return { answer: `re: ${question}`, cost: 0.04 };
    },
  });
  const dir = freshDir('chat');
  t.after(() => cleanup(dir));
  const svc = createService({ root: dir, settings: {} });
  await svc.handle('plan.init', { title: 'C', days: 3 });
  const { id } = await svc.handle('task.upsert', { task: { cat: 'build', name: 'Menu', start: 1 } });

  await svc.handle('claude.ask', { question: 'what is left?' });
  await svc.handle('claude.ask', { question: 'where is the menu?', taskId: id });
  await svc.handle('claude.ask', { question: 'and its tests?', taskId: id });
  await assert.rejects(svc.handle('claude.ask', { question: 'boom' }), /stumbled/);

  const { items } = await svc.handle('chat.list');
  assert.deepEqual(items.map(c => [c.kind, c.ref, c.q, c.a, c.err, c.pending]), [
    ['plan', '', 'what is left?', 're: what is left?', false, false],
    ['task', id, 'where is the menu?', 're: where is the menu?', false, false],
    ['task', id, 'and its tests?', 're: and its tests?', false, false],
    ['plan', '', 'boom', 'Claude stumbled', true, false],
  ]);
  assert.deepEqual(seen, [[], [], ['where is the menu?'], ['what is left?']], 'a follow-up carries the earlier questions about the same thing only');

  // a second board panel (same session) sees the same thread; a new session starts empty
  assert.equal((await svc.handle('chat.list')).items.length, 4);
  assert.equal((await createService({ root: dir, settings: {} }).handle('chat.list')).items.length, 0);
  assert.equal((await svc.handle('chat.clear')).items.length, 0);
});

test('finished work costs nothing unless the owner asks for an improvement', async t => {
  const calls = [];
  standIn(t, {
    breakdownTask: async ({ task, improve, goal }) => {
      calls.push(['breakdown', task.id, improve, goal]);
      return { steps: [{ name: 'Tighten it', prompt: 'Tighten it.' }], note: 'One step.', cost: 0.5 };
    },
    refineStep: async ({ step }) => { calls.push(['refine', step.id]); return { prompt: 'Sharper.', note: 'Sharper.', cost: 0.2 }; },
    estimateTasks: async ({ tasks }) => { calls.push(['estimate', ...tasks.map(x => x.id)]); return { estimates: [], cost: 0 }; },
  });
  const dir = freshDir('finished');
  t.after(() => cleanup(dir));
  const svc = createService({ root: dir, settings: {} });
  await svc.handle('plan.init', { title: 'F', days: 3 });
  await svc.handle('tasks.addMany', { tasks: [{ cat: 'build', name: 'Done one', start: 1 }, { cat: 'build', name: 'Open one', start: 2 }] });
  await svc.handle('subtask.upsert', { taskId: 'BUILD-1', step: { name: 'Made it', prompt: 'Make it.' } });
  await svc.handle('subtask.status', { taskId: 'BUILD-1', stepId: 'S1', status: 'done' });
  await svc.handle('subtask.upsert', { taskId: 'BUILD-1', step: { name: 'Never ticked', prompt: 'Tidy.' } });
  await svc.handle('task.status', { id: 'BUILD-1', status: 'done' });
  await assert.rejects(svc.handle('claude.refineStep', { taskId: 'BUILD-1', stepId: 'S2' }), /is finished/, 'a step left open inside a finished task counts as finished');

  await assert.rejects(svc.handle('claude.breakdown', { taskId: 'BUILD-1' }), /is finished/);
  await assert.rejects(svc.handle('claude.refineStep', { taskId: 'BUILD-1', stepId: 'S1' }), /is finished/);
  await svc.handle('claude.estimate', {});
  assert.deepEqual(calls, [['estimate', 'BUILD-2']], 'nothing was sent to Claude for the finished task');
  assert.deepEqual((await svc.handle('auto.status')).left, ['BUILD-2']);

  // asked for: only the improvement is planned, what was done stays, the task opens again
  const r = await svc.handle('claude.breakdown', { taskId: 'BUILD-1', goal: 'faster', improve: true });
  assert.equal(r.reopened, true);
  const task = P.load(dir).tasks.find(x => x.id === 'BUILD-1');
  assert.deepEqual(task.subtasks.map(s => [s.id, s.status, s.name]), [['S1', 'done', 'Made it'], ['S2', 'done', 'Never ticked'], ['S3', 'todo', 'Tighten it']]);
  assert.equal(task.status, 'paused');
  assert.equal(task.doneAt, undefined);
  await svc.handle('claude.refineStep', { taskId: 'BUILD-1', stepId: 'S1', improve: true });
  assert.deepEqual(calls.slice(1), [['breakdown', 'BUILD-1', true, 'faster'], ['refine', 'S1']]);
});

test('a task records when it was last touched', async t => {
  const dir = freshDir('touch');
  t.after(() => cleanup(dir));
  const svc = createService({ root: dir, settings: { mode: 'off' } });
  await svc.handle('plan.init', { title: 'T', days: 3 });
  await svc.handle('tasks.addMany', { tasks: [{ cat: 'build', name: 'One', start: 1 }, { cat: 'build', name: 'Two', start: 1 }] });
  const stamp = id => P.load(dir).tasks.find(x => x.id === id).touchedAt;
  assert.ok(stamp('BUILD-1') && stamp('BUILD-2'), 'new tasks are stamped');
  // an old stamp on both, written straight to the file, so the test needs no wait and no clock tick
  const OLD = '2000-01-01T00:00:00.000Z', file = P.planPath(dir), raw = JSON.parse(fs.readFileSync(file, 'utf8'));
  for (const x of raw.tasks) x.touchedAt = OLD;
  fs.writeFileSync(file, JSON.stringify(raw));
  await svc.handle('task.status', { id: 'BUILD-1', status: 'active' });
  assert.ok(stamp('BUILD-1') > OLD, 'the task that changed moves forward');
  assert.equal(stamp('BUILD-2'), OLD, 'the other one does not');
  await svc.handle('status.update', { latest: 'headline only' });
  assert.equal(stamp('BUILD-2'), OLD, 'an edit elsewhere on the board touches no task');
});

test('step prompts follow general rules, not one project', () => {
  assert.match(C.PROMPT_RULES, /proves the result/);
  assert.match(C.PROMPT_RULES, /repeated word for word/);
  assert.match(C.PROMPT_RULES, /What could go wrong/);
  assert.doesNotMatch(C.PROMPT_RULES, /packet|netcode|Unity|C#|npm/i);
});

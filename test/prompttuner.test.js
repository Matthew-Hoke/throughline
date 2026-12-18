'use strict';
// The prompt tuner runs only when the owner changes a prompt: "Changes you want" (Claude folds it in, or
// it is added word for word) and typing over a prompt. Requests that come back on different steps become
// standing preferences that go into the next prompts; the change rate says whether it is getting better.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { EventEmitter } = require('events');

// A stand-in for `claude -p`: records each prompt and answers like Claude would.
const cp = require('child_process');
const sent = [];
cp.spawn = () => {
  const child = new EventEmitter();
  child.stdout = new EventEmitter(); child.stderr = new EventEmitter(); child.kill = () => {};
  child.stdin = { end: (prompt) => {
    sent.push(String(prompt));
    const isRewrite = /STEP TO REWRITE/.test(prompt);
    const body = isRewrite
      ? { name: 'Add the check', files: ['a.js'], prompt: `Goal: rewritten ${sent.length}. Check: run it and see the result.`, checks: ['run it'], anchors: [], note: 'done' }
      : { steps: [{ name: 'One', after: [], files: ['a.js'], prompt: 'Goal: one', checks: ['run'], anchors: [], waitsOn: [] }, { name: 'Two', after: [1], files: ['b.js'], prompt: 'Goal: two', checks: ['run'], anchors: [], waitsOn: [] }], note: 'n' };
    setImmediate(() => { child.stdout.emit('data', JSON.stringify({ result: JSON.stringify(body), total_cost_usd: 0 })); child.emit('close', 0); });
  } };
  return child;
};
const P = require('../core/plan');
const PE = require('../core/promptedits');
const { createService } = require('../core/service');

const { cleanup } = require('./helpers');

const TMP = path.join(__dirname, '.tmp');
// every scratch folder this file makes is removed when its tests end
const made = [];
test.after(() => { for (const d of made) cleanup(d); });
function board() {
  fs.mkdirSync(TMP, { recursive: true });
  const root = fs.mkdtempSync(path.join(TMP, 'tuner-'));
  made.push(root);
  const plan = P.normalize({ title: 'Demo', tasks: [
    { id: 'A-1', name: 'Login', subtasks: [{ id: 'S1', name: 'First', prompt: 'Goal: first.' }, { id: 'S2', name: 'Second', prompt: 'Goal: second.' }, { id: 'S3', name: 'Third', prompt: 'Goal: third.' }] },
    { id: 'A-2', name: 'Signup', doneWhen: 'it works' },
  ] });
  for (const s of plan.tasks[0].subtasks) s.promptBy = 'claude';
  fs.mkdirSync(path.join(root, '.throughline'), { recursive: true });
  fs.writeFileSync(path.join(root, '.throughline', 'plan.json'), JSON.stringify(plan));
  return { root, svc: createService({ root, settings: { cliPath: process.execPath } }) };
}

test('saving a request changes no prompt, so nothing is recorded', async () => {
  const { root, svc } = board();
  await svc.handle('subtask.request', { taskId: 'A-1', stepId: 'S1', text: 'Make it shorter' });
  assert.equal(PE.read(root).length, 0);
});

test('"Changes you want" folded in by Claude is recorded with the owner\'s words', async () => {
  const { root, svc } = board();
  await svc.handle('claude.refineStep', { taskId: 'A-1', stepId: 'S1', request: 'Add a check I can run myself' });
  const [e] = PE.read(root);
  assert.equal(e.via, 'request');
  assert.deepEqual(e.requests, ['Add a check I can run myself']);
  assert.equal(e.fromGenerated, true);
  assert.equal(e.before, 'Goal: first.');
  assert.match(e.after, /^Goal: rewritten/);
});

test('a rewrite with no request (just sharper) is not a change by the owner', async () => {
  const { root, svc } = board();
  await svc.handle('claude.refineStep', { taskId: 'A-1', stepId: 'S2' });
  assert.equal(PE.read(root).length, 0);
});

test('a request added word for word is recorded too', async () => {
  const { root, svc } = board();
  await svc.handle('subtask.request', { taskId: 'A-1', stepId: 'S3', text: 'Do not touch the config folder', mode: 'append' });
  const [e] = PE.read(root);
  assert.equal(e.via, 'append');
  assert.deepEqual(e.requests, ['Do not touch the config folder']);
  assert.match(e.after, /Owner's changes:\n- Do not touch the config folder/);
});

test('a request asked on two different steps becomes a standing preference and reaches the next prompt', async () => {
  const { root, svc } = board();
  await svc.handle('claude.refineStep', { taskId: 'A-1', stepId: 'S1', request: 'Too long, make it shorter' });
  assert.deepEqual(PE.preferenceLines(root), [], 'one step is not a habit');
  await svc.handle('claude.refineStep', { taskId: 'A-1', stepId: 'S1', request: 'still too long' });
  assert.deepEqual(PE.preferenceLines(root), [], 'the same step twice is still one step');
  await svc.handle('claude.refineStep', { taskId: 'A-1', stepId: 'S2', request: 'Shorter please, cut it down' });
  const prefs = PE.preferences(root);
  assert.equal(prefs[0].kind, 'shorter');
  assert.equal(prefs[0].steps, 2);
  assert.deepEqual(PE.preferenceLines(root), ['Shorter please, cut it down'], 'the latest wording, in the owner\'s words');
  sent.length = 0;
  await svc.handle('claude.breakdown', { taskId: 'A-2' });
  assert.match(sent[0], /THE OWNER'S STANDING PREFERENCES FOR THIS PROJECT[^\n]*\n- Shorter please, cut it down/);
  const logged = fs.readFileSync(path.join(root, '.throughline', 'results.jsonl'), 'utf8').split('\n').filter(Boolean).map(JSON.parse).filter(e => e.kind === 'prompt' && e.task === 'A-2');
  assert.ok(logged.length && logged.every(e => e.prefs === 1), 'each new prompt notes how many preferences were in force');
  PE.setPreference(root, prefs[0].key, false);
  assert.deepEqual(PE.preferenceLines(root), [], 'switched off: not sent');
  sent.length = 0;
  await svc.handle('claude.breakdown', { taskId: 'A-2', goal: 'again' });
  assert.doesNotMatch(sent[0], /STANDING PREFERENCES/);
});

test('requests of no known kind are grouped by the words they share', () => {
  const edits = [
    { task: 'T', step: 'S1', requests: ['Use the PowerShell scripts in tools for builds'] },
    { task: 'T', step: 'S2', requests: ['use the powershell build scripts in tools'] },
    { task: 'T', step: 'S3', requests: ['Say which browser to test in'] },
  ];
  const p = PE.preferences('/nonexistent', { edits });
  assert.equal(p[0].steps, 2);
  assert.equal(p[0].standing, true);
  assert.equal(p.length, 2);
});

test('the change rate: prompts the owner changed, older against newer, with and without preferences', () => {
  const results = [
    { kind: 'prompt', by: 'claude', task: 'T', step: 'S1', at: '2026-12-01', prefs: 0, skill: 'step-prompter', skillVersion: '2.2' },
    { kind: 'prompt', by: 'claude', task: 'T', step: 'S2', at: '2026-12-02', prefs: 0, skill: 'step-prompter', skillVersion: '2.2' },
    { kind: 'prompt', by: 'claude', task: 'T', step: 'S3', at: '2026-12-03', prefs: 1, skill: 'step-prompter', skillVersion: '2.2' },
    { kind: 'prompt', by: 'claude', task: 'T', step: 'S4', at: '2026-12-04', prefs: 1, skill: 'step-prompter', skillVersion: '2.2' },
    { kind: 'prompt', by: 'agent', task: 'T', step: 'S5', at: '2026-12-04' },
  ];
  const edits = [{ task: 'T', step: 'S1', fromGenerated: true }, { task: 'T', step: 'S2', fromGenerated: true }, { task: 'T', step: 'S3', fromGenerated: true }];
  const c = PE.changeRate('/nonexistent', { results, edits });
  assert.equal(c.prompts, 4, 'only prompts the board wrote');
  assert.equal(c.changed, 3);
  assert.equal(c.older, 1); assert.equal(c.newer, 0.5);
  assert.equal(c.withoutPrefs, 1); assert.equal(c.withPrefs, 0.5);
});

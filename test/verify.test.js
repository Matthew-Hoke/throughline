'use strict';
// The board runs a step's check command itself and records met from the exit code, by "check": a result
// nobody wrote. A check that says the opposite of what the agent reported is counted as overruled.
const test = require('node:test');
const assert = require('node:assert/strict');
const { repo, cleanup } = require('./helpers');
const { createService } = require('../core/service');
const P = require('../core/plan');
const R = require('../core/results');

const ok = 'node -e "process.exit(0)"';
const fail = 'node -e "console.log(\'nope\'); process.exit(3)"';

function board(d) {
  P.save(d, P.normalize({ title: 't', tasks: [{ id: 'T-1', title: 'one', subtasks: [
    { id: 'S1', name: 'passes', prompt: 'Goal: x', verify: ok, status: 'active' },
    { id: 'S2', name: 'fails', prompt: 'Goal: y', verify: fail, status: 'active' },
    { id: 'S3', name: 'no command', prompt: 'Goal: z', status: 'active' },
  ] }] }));
  return createService({ root: d, settings: { mode: 'off' } });
}

test('a passing check records met by check', async () => {
  const d = repo('verify'); try {
    const svc = board(d);
    const r = await svc.handle('subtask.verify', { taskId: 'T-1', stepId: 'S1' });
    assert.equal(r.met, true); assert.equal(r.code, 0);
    const s = P.load(d).tasks[0].subtasks[0];
    assert.equal(s.result.met, true); assert.equal(s.result.by, 'check'); assert.equal(s.result.check.code, 0);
    const log = R.read(d).filter(e => e.kind === 'result');
    assert.equal(log.length, 1); assert.equal(log[0].by, 'check'); assert.equal(log[0].met, true);
  } finally { cleanup(d); }
});

test('a failing check records not met, keeps the output tail, and overrules what claude said', async () => {
  const d = repo('verify'); try {
    const svc = board(d);
    await svc.handle('subtask.result', { taskId: 'T-1', stepId: 'S2', text: 'all good', met: true, by: 'claude' });
    const r = await svc.handle('subtask.verify', { taskId: 'T-1', stepId: 'S2' });
    assert.equal(r.met, false); assert.equal(r.code, 3); assert.match(r.tail, /nope/); assert.equal(r.disagrees, 'claude');
    const s = P.load(d).tasks[0].subtasks[1];
    assert.equal(s.result.met, false); assert.equal(s.result.text, 'all good', 'the agent\'s words stay; only met changes');
    const last = R.read(d).filter(e => e.kind === 'result').pop();
    assert.equal(last.overruled, true);
    const sum = R.summary(d).find(x => x.skill.startsWith('?')) || R.summary(d)[0];
    if (sum) { assert.equal(sum.overruled, 1); }
  } finally { cleanup(d); }
});

test('a step with no check command is refused with a plain message', async () => {
  const d = repo('verify'); try {
    const svc = board(d);
    await assert.rejects(() => svc.handle('subtask.verify', { taskId: 'T-1', stepId: 'S3' }), /no check command/);
  } finally { cleanup(d); }
});

test('the check command is kept on the step and shown in its prompt text', () => {
  const SUB = require('../core/subtasks');
  const t = { id: 'T-1', name: 'one', subtasks: [] };
  const id = SUB.upsert(t, { name: 'a', prompt: 'Goal: x', verify: ' npm test ' });
  const s = t.subtasks.find(x => x.id === id);
  assert.equal(s.verify, 'npm test');
  assert.match(SUB.promptFor({ tasks: [t] }, t, s), /Check command[\s\S]*npm test/);
});

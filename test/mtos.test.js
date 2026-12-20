'use strict';
// Throughline <-> mtos: steps become sub-agent drafts, decisions wait for the owner,
// results come back onto the step by "mtos".
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { freshDir, cleanup } = require('./helpers');
const P = require('../core/plan');
const M = require('../core/mtos');

function plan() {
  return P.normalize({ title: 'Thrash Fighters', goal: 'A platform fighter on Steam', tasks: [{
    id: 'SIM-24', name: 'Ledge grab bug', doneWhen: 'the ledge fixture trace matches',
    subtasks: [
      { id: 'S1', name: 'Reproduce it in the trace', prompt: 'Run tools/Run-Trace.ps1 -Fixture ledge', files: ['tools/Run-Trace.ps1'], status: 'done' },
      { id: 'S2', name: 'Swap the check order', prompt: 'In LedgeGrab.cs apply velocity before the grab box check.', files: ['src/ThrashFighters.Sim/LedgeGrab.cs'], verify: 'dotnet test tests --filter Ledge' },
      { id: 'S3', name: 'Review the hit data', prompt: 'Read game/Data/Fighters and list every move with a ledge flag.' },
      { id: 'S4', name: 'Decide the new ledge contract', prompt: 'Choose whether grab happens before or after velocity for all fighters; this changes the public API of the sim.', files: ['src/ThrashFighters.Sim/LedgeGrab.cs'] },
      { id: 'S5', name: 'Apply it everywhere', prompt: 'Apply the chosen order to all fighters.', files: ['src/ThrashFighters.Sim/'], after: ['S4'] },
    ],
  }] });
}

test('a decision is a flagged step or one that changes a contract, moves or deletes', () => {
  assert.equal(M.isDecision({ name: 'Decide the new ledge contract', prompt: '' }), true);
  assert.equal(M.isDecision({ name: 'Fix a typo', prompt: 'the word schema appears far down\n\n\n\n\nschema' }), false);
  assert.equal(M.isDecision({ name: 'Fix a typo', prompt: '', decide: true }), true);
  assert.equal(M.isDecision({ name: 'Rename the modules folder', prompt: '', decide: false }), false);
  assert.equal(M.isDecision({ name: 'Delete the old loader', prompt: '' }), true);
});

test('drafts fit mtos: safe name, task under 2000, owns from files, check from verify, read-only for reading', () => {
  const p = plan(); const t = p.tasks[0];
  const d = M.draftFor(p, t, t.subtasks[1], { model: 'sonnet' });
  assert.match(d.name, /^[a-z0-9._-]{1,40}$/);
  assert.ok(d.task.length <= M.MAX_TASK);
  assert.deepEqual(d.owns, ['src/ThrashFighters.Sim/LedgeGrab.cs']);
  assert.equal(d.readOnly, false);
  assert.equal(d.check, 'dotnet test tests --filter Ledge');
  assert.equal(d.model, 'sonnet');
  assert.match(d.task, /You may edit only: src\/ThrashFighters.Sim\/LedgeGrab.cs/);
  assert.match(d.task, /\[mtos: done\]/);
  const r = M.draftFor(p, t, t.subtasks[2]);
  assert.equal(r.readOnly, true);
  assert.deepEqual(r.owns, []);
  assert.equal(r.check, undefined);
  // a long prompt is cut, never over the limit
  const long = { ...t.subtasks[1], prompt: 'x'.repeat(5000) };
  assert.ok(M.draftFor(p, t, long).task.length <= M.MAX_TASK);
  // no key field, ever
  assert.equal('key' in d, false);
});

test('a run stops at the first decision; blocked steps wait on theirs; done steps are skipped', () => {
  const t = plan().tasks[0];
  const run = M.planRun(t);
  assert.deepEqual(run.auto.map(s => s.id), ['S2', 'S3']);
  assert.equal(run.decide.id, 'S4');
  assert.deepEqual(run.later.map(s => s.id), ['S5']);
  assert.deepEqual(run.blocked, []);
});

test('writeRun writes drafts, a brief and the decision file, and nothing for later steps', () => {
  const d = freshDir('mtos'); try {
    const p = plan();
    const w = M.writeRun(d, p, 'SIM-24', { model: 'sonnet', rules: '- Ask before installing any package.' });
    assert.deepEqual(w.drafts.map(x => x.step), ['S2', 'S3']);
    assert.equal(w.decision.step, 'S4');
    assert.deepEqual(w.later, ['S5']);
    const drafts = fs.readdirSync(path.join(d, M.DRAFTS)).sort();
    assert.deepEqual(drafts, ['sim-24-s2.json', 'sim-24-s3.json']);
    const brief = fs.readFileSync(path.join(d, w.brief), 'utf8');
    assert.match(brief, /owner decides/);
    assert.match(brief, /Rules that never change/);
    assert.match(brief, /S4 Decide the new ledge contract/);
    const dec = JSON.parse(fs.readFileSync(path.join(d, w.decision.file), 'utf8'));
    assert.equal(dec.answer, null);
    assert.equal(M.decisions(d).length, 1);
    // a second run does not overwrite a draft the Proctor may have already sent
    const w2 = M.writeRun(d, p, 'SIM-24');
    assert.equal(w2.drafts[0].skipped, 'draft exists');
  } finally { cleanup(d); }
});

test('answering a decision records the answer on the step and frees the run', () => {
  const d = freshDir('mtos-ans'); try {
    const p = plan();
    M.writeRun(d, p, 'SIM-24');
    const dec = M.answerDecision(d, p, 'SIM-24', 'S4', 'Velocity first, for all fighters.');
    assert.equal(dec.answer.text, 'Velocity first, for all fighters.');
    const step = p.tasks[0].subtasks[3];
    assert.equal(step.decide, false);
    assert.match(step.requests[0].text, /Owner decided: Velocity first/);
    const run = M.planRun(p.tasks[0]);
    assert.equal(run.decide, null);
    assert.deepEqual(run.auto.map(s => s.id), ['S2', 'S3', 'S4']);
    assert.deepEqual(run.blocked.map(b => b.step.id), ['S5']);
  } finally { cleanup(d); }
});

test('results come back by mtos: passed marks the step done, failed does not, each imported once', () => {
  const d = freshDir('mtos-res'); try {
    const p = plan();
    M.writeRun(d, p, 'SIM-24');
    const res = path.join(d, M.RESULTS); fs.mkdirSync(res, { recursive: true });
    fs.writeFileSync(path.join(res, 'sim-24-s2.json'), JSON.stringify({ status: 'passed', said: 'Swapped the order; tests green.', exitCode: 0, check: { command: 'dotnet test', exitCode: 0, output: 'Passed! 3' } }));
    fs.writeFileSync(path.join(res, 'sim-24-s3.json'), JSON.stringify({ status: 'failed', why: 'its check failed', exitCode: 1 }));
    fs.writeFileSync(path.join(res, 'someone-elses.json'), JSON.stringify({ status: 'passed' }));
    const recorded = [];
    const out = M.importResults(d, p, { record: (root, e) => recorded.push(e) });
    assert.deepEqual(out.map(o => [o.step, o.status, o.met]), [['S2', 'passed', true], ['S3', 'failed', false]]);
    const [s2, s3] = [p.tasks[0].subtasks[1], p.tasks[0].subtasks[2]];
    assert.equal(s2.status, 'done'); assert.equal(s2.doneBy, 'mtos'); assert.equal(s2.result.by, 'mtos'); assert.equal(s2.result.met, true);
    assert.equal(s3.status, 'todo'); assert.equal(s3.result.met, false);
    assert.equal(recorded.length, 2); assert.equal(recorded[0].by, 'mtos');
    // the same files again: nothing new
    assert.deepEqual(M.importResults(d, p, {}), []);
    // the plan still normalizes with these fields on it
    const n = P.normalize(p);
    assert.equal(n.tasks[0].subtasks[1].result.by, 'mtos');
  } finally { cleanup(d); }
});

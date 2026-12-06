'use strict';
// Issue 6 of the self-updating loop: the rules were tested on one model and the board may now write with
// another. The real model is read from what claude -p reports; drift is a line wherever prompts are written;
// a passing re-test stamps the notes; "default" never counts as tested.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const D = require('../core/drift');
const R = require('../core/results');
const L = require('../core/skilllab');
const { freshDir, cleanup } = require('./helpers');

function skill(root, notes) {
  const d = path.join(root, 'skills', 'sp'); fs.mkdirSync(path.join(d, 'knowledge'), { recursive: true });
  fs.writeFileSync(path.join(d, 'SKILL.md'), '---\nname: sp\n---\n# sp\n\n## Goal\n' + 'Good. '.repeat(60));
  fs.writeFileSync(path.join(d, 'skill.json'), JSON.stringify({ name: 'sp', version: '1.0' }));
  for (const [f, body] of Object.entries(notes)) fs.writeFileSync(path.join(d, 'knowledge', f), body);
  return d;
}
const note = (status, tested) => `---\ntitle: t\nstatus: ${status}\ntested_on_model: Claude Code, current models${tested ? `\ntested_models: ${tested}` : ''}\n---\nClaim: c\n\nRule: r\n`;

test('drift: a model that no adopted note was tested on is named; the human line counts for nothing', () => {
  const root = freshDir('drift');
  try {
    const d = skill(root, { 'a.md': note('adopted', 'model-a'), 'b.md': note('adopted'), 'c.md': note('experimenting') });
    R.recordPrompt(root, { task: 'T', step: 'S1', prompt: 'p', model: 'model-a' });
    let r = D.drift(root, d);
    assert.equal(r.current, 'model-a'); assert.deepEqual(r.untested, ['b.md'], 'b has only the human line');
    assert.equal(r.notes, 2, 'experimenting notes are not sent, so not counted');
    R.recordPrompt(root, { task: 'T', step: 'S2', prompt: 'p', model: 'model-b' });
    r = D.drift(root, d);
    assert.equal(r.current, 'model-b'); assert.deepEqual(r.untested.sort(), ['a.md', 'b.md']); assert.equal(r.changed, true);
    assert.match(r.message, /model-b has written prompts here \(before it: model-a/); assert.match(r.message, /retest --model model-b/);
  } finally { cleanup(root); }
});

test('"default" is never tested: the board cannot know what the CLI chose', () => {
  const root = freshDir('drift');
  try {
    const d = skill(root, { 'a.md': note('adopted', 'model-a') });
    R.recordPrompt(root, { task: 'T', step: 'S1', prompt: 'p' }); // model: default
    const r = D.drift(root, d);
    assert.equal(r.ok, false); assert.match(r.message, /does not know which model/);
    assert.throws(() => D.stamp(d, 'default'), /Cannot stamp/);
  } finally { cleanup(root); }
});

test('stamp marks every adopted note and skill.json; a second stamp adds, never repeats; drift then clears', () => {
  const root = freshDir('drift');
  try {
    const d = skill(root, { 'a.md': note('adopted', 'model-a'), 'b.md': note('adopted'), 'c.md': note('experimenting') });
    R.recordPrompt(root, { task: 'T', step: 'S1', prompt: 'p', model: 'Model-B' });
    const s = D.stamp(d, 'Model-B');
    assert.deepEqual(s.notes.sort(), ['a.md', 'b.md']);
    assert.match(fs.readFileSync(path.join(d, 'knowledge', 'a.md'), 'utf8'), /tested_models: model-a, model-b/);
    assert.match(fs.readFileSync(path.join(d, 'knowledge', 'b.md'), 'utf8'), /tested_on_model: Claude Code, current models\ntested_models: model-b/);
    assert.doesNotMatch(fs.readFileSync(path.join(d, 'knowledge', 'c.md'), 'utf8'), /tested_models/, 'experimenting left alone');
    assert.deepEqual(D.stamp(d, 'model-b').notes, []);
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(d, 'skill.json'), 'utf8')).tested_models, ['model-b']);
    assert.equal(D.drift(root, d).ok, true);
  } finally { cleanup(root); }
});

test('the real model is read from what claude -p reports, not from settings', async () => {
  const cp = require('child_process');
  const { EventEmitter } = require('events');
  const orig = cp.spawn;
  cp.spawn = () => {
    const ch = new EventEmitter(); ch.stdout = new EventEmitter(); ch.stderr = new EventEmitter(); ch.kill = () => {};
    ch.stdin = { end: () => setImmediate(() => { ch.stdout.emit('data', JSON.stringify({ result: 'hi', total_cost_usd: 0, modelUsage: { 'claude-real-9': { inputTokens: 1 } } })); ch.emit('close', 0); }) };
    return ch;
  };
  try {
    const C = require('../core/claude');
    const r = await C.run({ cwd: __dirname, prompt: 'x', settings: { cliPath: process.execPath, model: 'what-settings-said' } });
    assert.equal(r.model, 'claude-real-9');
  } finally { cp.spawn = orig; }
});

test('regress says when one skill version was written by two models, or by "default"', () => {
  const root = freshDir('drift');
  try {
    const put = (i, model) => { R.recordPrompt(root, { task: 'T', step: `S${i}`, prompt: 'p', model, skill: { skill: 'sp', skillVersion: '1.0' } }); R.recordResult(root, { task: 'T', step: `S${i}`, met: true, by: 'check' }); };
    for (let i = 0; i < 3; i++) put(i, 'model-a');
    for (let i = 3; i < 6; i++) put(i, 'model-b');
    put(6, undefined);
    const w = L.regress(root, 'sp').warnings.join('\n');
    assert.match(w, /written by 3 models/); assert.match(w, /no model recorded/);
  } finally { cleanup(root); }
});

test('ablateAll switches every adopted note off in a candidate and leaves the live skill alone', () => {
  const root = freshDir('drift');
  try {
    skill(root, { 'a.md': note('adopted', 'model-a'), 'b.md': note('adopted'), 'c.md': note('experimenting') });
    fs.mkdirSync(path.join(root, 'skills', '_lab'), { recursive: true });
    const id = L.ablateAll(root, 'sp');
    const kd = path.join(root, 'skills', '_lab', 'candidates', id, 'knowledge');
    assert.match(fs.readFileSync(path.join(kd, 'a.md'), 'utf8'), /status: retired/);
    assert.match(fs.readFileSync(path.join(kd, 'c.md'), 'utf8'), /status: experimenting/);
    assert.match(fs.readFileSync(path.join(root, 'skills', 'sp', 'knowledge', 'a.md'), 'utf8'), /status: adopted/);
    assert.equal(JSON.parse(fs.readFileSync(path.join(root, 'skills', '_lab', 'candidates', id, 'skill.json'), 'utf8')).ablation, 'all 2 adopted notes');
  } finally { cleanup(root); }
});

// Issue 7: the loop reports its own health on every board load, with no model call, and says what paid run is
// due and why. Nothing promotes, stamps or rolls back by itself.
test('health: free checks name what is wrong and what is due; a healthy, calibrated, recent skill owes nothing', () => {
  const root = freshDir('health');
  try {
    const d = skill(root, { 'a.md': note('adopted', 'model-a') });
    fs.writeFileSync(path.join(d, 'skill.json'), JSON.stringify({ name: 'sp', version: '1.0', tested_models: ['model-a'] })); // the skill itself was stamped too
    fs.mkdirSync(path.join(root, 'skills', '_lab', 'runs'), { recursive: true });
    R.recordPrompt(root, { task: 'T', step: 'S1', prompt: 'p', model: 'model-a', skill: { skill: 'sp', skillVersion: '1.0' } });
    let h = L.health(root, 'sp');
    assert.equal(h.ok, false);
    assert.ok(h.lines.some(l => /never been calibrated/.test(l)));
    assert.deepEqual(h.due.map(x => x.what), ['calibrate', 'run']);
    assert.ok(h.dueCost > 0);
    // calibrated today on this model, lab run today: nothing due
    const today = new Date().toISOString().slice(0, 10);
    fs.writeFileSync(path.join(root, 'skills', '_lab', 'runs', `calibration-${today}.json`), JSON.stringify({ date: today, uplift: 0, spread: 0.2, writerModel: 'model-a', rows: [] }));
    fs.writeFileSync(path.join(root, 'skills', '_lab', 'runs', `${today}-x.json`), JSON.stringify({ date: today, candidate: 'x', rows: [] }));
    h = L.health(root, 'sp');
    assert.equal(h.ok, true); assert.deepEqual(h.due, []);
    // the model changes under it: drift line, retest due, calibrate due on the new model
    R.recordPrompt(root, { task: 'T', step: 'S2', prompt: 'p', model: 'model-b', skill: { skill: 'sp', skillVersion: '1.0' } });
    h = L.health(root, 'sp');
    assert.equal(h.ok, false);
    assert.ok(h.due.some(x => x.what === 'retest' && /model-b/.test(x.cmd)));
    assert.ok(h.due.some(x => x.what === 'calibrate' && /model-b/.test(x.cmd)));
    // over budget
    fs.writeFileSync(path.join(d, 'knowledge', 'big.md'), note('adopted', 'model-b').replace('Rule: r', `Rule: ${'x'.repeat(7000)}`));
    h = L.health(root, 'sp');
    assert.ok(h.lines.some(l => /over the 7000 budget/.test(l)));
  } finally { cleanup(root); }
});

test('the board state carries the health check and never fails on it', async () => {
  const { repo } = require('./helpers');
  const { createService } = require('../core/service');
  const P = require('../core/plan');
  const dd = repo('health-state');
  try {
    P.save(dd, P.normalize({ title: 't', tasks: [{ id: 'T-1', title: 'one' }] }));
    const svc = createService({ root: dd, settings: { mode: 'off' } });
    const st = await svc.handle('state');
    assert.ok(st.skillsHealth && Array.isArray(st.skillsHealth.lines) && Array.isArray(st.skillsHealth.due));
  } finally { cleanup(dd); }
});

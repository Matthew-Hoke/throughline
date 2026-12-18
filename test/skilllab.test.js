'use strict';
// The skill lab: research goes into a copy, tests compare blind, promotion is gated and never deletes.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const L = require('../core/skilllab');
const { extractJson } = require('../core/claude');

const { cleanup } = require('./helpers');

const TMP = path.join(__dirname, '.tmp');
// every scratch folder this file makes is removed when its tests end
const made = [];
test.after(() => { for (const d of made) cleanup(d); });
function setup() {
  fs.mkdirSync(TMP, { recursive: true });
  const root = fs.mkdtempSync(path.join(TMP, 'lab-'));
  made.push(root);
  const src = path.join(__dirname, '..', 'skills');
  const cp = (a, b) => { fs.mkdirSync(b, { recursive: true }); for (const e of fs.readdirSync(a, { withFileTypes: true })) e.isDirectory() ? cp(path.join(a, e.name), path.join(b, e.name)) : fs.copyFileSync(path.join(a, e.name), path.join(b, e.name)); };
  cp(path.join(src, 'step-prompter'), path.join(root, 'skills', 'step-prompter'));
  fs.mkdirSync(path.join(root, 'skills', '_lab'), { recursive: true });
  fs.copyFileSync(path.join(src, '_lab', 'project-types.json'), path.join(root, 'skills', '_lab', 'project-types.json'));
  return root;
}

// Fake model: a skill containing "CHECKLIST" writes a better prompt; the judge scores by prompt length marker.
function fakeLlm(candidateWins) {
  return async ({ prompt, system, tools }) => {
    if (tools) return { text: JSON.stringify({ findings: [{ title: 'Run the tests first', claim: 'c', evidence: 'measured', source_url: 'https://example.invalid', applies_to: ['all'], rule: 'Tell the agent to run the tests before editing.' }] }), cost: 0.01 };
    if (system) return { text: /Run the tests first/.test(system) ? 'GOOD prompt' : 'PLAIN prompt', cost: 0.01 };
    const good = s => (s.match(/GOOD/g) || []).length;
    const a = /PROMPT A:\nGOOD/.test(prompt), b = /PROMPT B:\nGOOD/.test(prompt);
    const sc = g => ({ scores: { specific: g ? 8 : 5, scoped: g ? 8 : 5, lean: 6, checkable: g ? 8 : 5, current: 6, safe: 6 }, note: '' });
    return { text: JSON.stringify({ A: sc(candidateWins ? a : false), B: sc(candidateWins ? b : false) }), cost: 0.01 };
  };
}

test('research lands in the candidate copy and never touches the live skill', async () => {
  const root = setup();
  const before = fs.readdirSync(path.join(root, 'skills', 'step-prompter', 'knowledge'));
  const id = L.clone(root, 'step-prompter', 'tests first');
  const r = await L.research({ root, skill: 'step-prompter', id, topics: ['x'], llm: fakeLlm(true), extractJson });
  assert.equal(r.added.length, 1);
  assert.deepEqual(fs.readdirSync(path.join(root, 'skills', 'step-prompter', 'knowledge')), before, 'live skill unchanged');
  const note = fs.readFileSync(path.join(root, 'skills', '_lab', 'candidates', id, 'knowledge', r.added[0]), 'utf8');
  assert.match(note, /status: experimenting/);
});

test('a candidate that wins on every type is promoted; the old version is kept', async () => {
  const root = setup();
  const id = L.clone(root, 'step-prompter', 'win');
  await L.research({ root, skill: 'step-prompter', id, topics: ['x'], llm: fakeLlm(true), extractJson });
  const res = await L.test({ root, skill: 'step-prompter', id, llm: fakeLlm(true), extractJson });
  assert.ok(res.rows.length >= 16, 'every enabled type is tested, 2 tasks each');
  assert.ok(res.types.every(t => t.uplift > 0));
  assert.ok(L.gate(res).ok);
  assert.equal(L.promote({ root, skill: 'step-prompter', id }).promoted, false, 'unreviewed notes block promotion');
  assert.equal(L.approve({ root, skill: 'step-prompter', id }).length, 1);
  const p = L.promote({ root, skill: 'step-prompter', id });
  assert.equal(p.promoted, true);
  assert.equal(p.version, 3, 'live is v2, promoted copy is v3');
  assert.ok(fs.existsSync(p.retiredTo), 'old version kept');
  const live = L.skillText(path.join(root, 'skills', 'step-prompter'));
  assert.match(live, /Run the tests first/);
  assert.match(live, /status: adopted/);
});

test('a candidate that does not win is refused', async () => {
  const root = setup();
  const id = L.clone(root, 'step-prompter', 'lose');
  await L.research({ root, skill: 'step-prompter', id, topics: ['x'], llm: fakeLlm(false), extractJson });
  const res = await L.test({ root, skill: 'step-prompter', id, llm: fakeLlm(false), extractJson });
  const p = L.promote({ root, skill: 'step-prompter', id });
  assert.equal(p.promoted, false);
  assert.ok(p.reasons.length);
  assert.match(L.report(res), /not promoted/);
});

test('one type getting worse blocks promotion even if the average is good', () => {
  const rows = [];
  for (let i = 0; i < 4; i++) rows.push({ type: 'a', task: 'a' + i, delta: 2 });
  for (let i = 0; i < 2; i++) rows.push({ type: 'b', task: 'b' + i, delta: -1 });
  const g = L.gate({ ...L.summarize(rows) });
  assert.equal(g.ok, false);
  assert.ok(g.reasons.some(r => r.startsWith('b got worse')));
});

test('retired notes are left out of the skill text', () => {
  const root = setup();
  const kd = path.join(root, 'skills', 'step-prompter', 'knowledge');
  fs.writeFileSync(path.join(kd, 'old.md'), '---\nstatus: retired\n---\nOLD TRICK');
  assert.doesNotMatch(L.skillText(path.join(root, 'skills', 'step-prompter')), /OLD TRICK/);
});

test('a new skill is made from the template and never overwrites', () => {
  const root = setup();
  fs.mkdirSync(path.join(root, 'skills', '_template'), { recursive: true });
  fs.copyFileSync(path.join(__dirname, '..', 'skills', '_template', 'SKILL.md'), path.join(root, 'skills', '_template', 'SKILL.md'));
  const d = L.newSkill(root, 'Life Coach');
  assert.match(fs.readFileSync(path.join(d, 'SKILL.md'), 'utf8'), /name: life-coach/);
  assert.throws(() => L.newSkill(root, 'Life Coach'), /already exists/);
});

test('calibration measures noise and a gain inside the noise is refused', async () => {
  const root = setup();
  const cal = await L.test({ root, skill: 'step-prompter', id: null, llm: fakeLlm(false), extractJson, self: true });
  assert.equal(cal.self, true);
  assert.ok(fs.readdirSync(path.join(root, 'skills', '_lab', 'runs')).some(f => f.startsWith('calibration-')));
  assert.match(L.report(cal), /Calibration/);
  const fake = { ...L.summarize([{ type: 'a', task: '1', delta: 0.6 }, { type: 'a', task: '2', delta: 0.6 }]) };
  assert.equal(L.gate(fake).ok, true);
  assert.equal(L.gate(fake, L.GATE, { uplift: 0.2, spread: 0.5 }).ok, false);
});

test('research refuses a finding with no source link', async () => {
  const root = setup();
  const id = L.clone(root, 'step-prompter', 'nolink');
  const llm = async () => ({ text: JSON.stringify({ findings: [{ title: 'Unsourced', rule: 'do x', source_url: '' }, { title: 'Sourced', rule: 'do y', source_url: 'https://example.invalid/a' }] }), cost: 0 });
  const r = await L.research({ root, skill: 'step-prompter', id, topics: ['x'], llm, extractJson });
  assert.equal(r.added.length, 1);
  assert.deepEqual(r.skipped, ['Unsourced']);
});

test('the result log records prompts and results and feeds the lab as a project type', async () => {
  const R = require('../core/results');
  const root = setup();
  const proj = path.join(root, 'proj'); fs.mkdirSync(path.join(proj, '.throughline'), { recursive: true });
  fs.writeFileSync(path.join(proj, '.throughline', 'plan.json'), JSON.stringify(require('../core/plan').normalize({ title: 'Demo', tasks: [{ id: 'A-1', name: 'Login', detail: 'Token refresh', doneWhen: 'Tests pass', subtasks: [{ id: 'S1', name: 'Write failing test' }] }] })));
  R.recordPrompt(proj, { task: 'A-1', step: 'S1', prompt: 'Do the thing', by: 'claude', skill: { skill: 'step-prompter', skillVersion: 2 } });
  R.recordResult(proj, { task: 'A-1', step: 'S1', text: 'done', met: true, by: 'claude' });
  R.recordResult(proj, { task: 'A-1', step: 'S1', text: 'not really', met: false, by: 'owner', previous: { text: 'done', met: true, by: 'claude' } });
  const rows = R.steps(proj);
  assert.equal(rows.length, 1); assert.equal(rows[0].met, false); assert.equal(rows[0].redo, 1);
  assert.equal(R.summary(proj)[0].redone, 1);
  const t = L.typeFromLog(proj);
  assert.equal(t.tasks.length, 1); assert.match(t.tasks[0].facts, /Token refresh/); assert.equal(t.tasks[0].step, 'Write failing test');
  const res = await L.test({ root, skill: 'step-prompter', id: null, llm: fakeLlm(false), extractJson, self: true, fromLog: proj });
  assert.equal(res.rows[0].type, 'own-log');
});

test('the service writes the log when a result is set', async () => {
  const { createService } = require('../core/service');
  const R = require('../core/results');
  const proj = path.join(setup(), 'svc'); fs.mkdirSync(path.join(proj, '.throughline'), { recursive: true });
  fs.writeFileSync(path.join(proj, '.throughline', 'plan.json'), JSON.stringify(require('../core/plan').normalize({ title: 'Demo', tasks: [{ id: 'A-1', name: 'Login', subtasks: [{ id: 'S1', name: 'Step', prompt: 'p' }] }] })));
  const svc = createService({ root: proj, settings: { mode: 'off' } });
  await svc.handle('subtask.result', { taskId: 'A-1', stepId: 'S1', text: 'ok', met: true, by: 'claude' });
  assert.equal(R.read(proj).length, 1);
  const sum = await svc.handle('results.summary', {});
  assert.equal(sum.steps, 1);
});

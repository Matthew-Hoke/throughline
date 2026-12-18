'use strict';
// Issue 2 of the self-updating loop: rules must be able to leave. A size budget stops the skill growing,
// an ablation test retires a note that is not earning its place, and a regression on real steps can be
// rolled back in one command. Nothing is deleted on the way.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const L = require('../core/skilllab');
const R = require('../core/results');
const { extractJson } = require('../core/claude');

const { cleanup } = require('./helpers');

const TMP = path.join(__dirname, '.tmp');
// every scratch folder this file makes is removed when its tests end
const made = [];
test.after(() => { for (const d of made) cleanup(d); });
function setup() {
  fs.mkdirSync(TMP, { recursive: true });
  const root = fs.mkdtempSync(path.join(TMP, 'retire-'));
  made.push(root);
  const src = path.join(__dirname, '..', 'skills');
  const cp = (a, b) => { fs.mkdirSync(b, { recursive: true }); for (const e of fs.readdirSync(a, { withFileTypes: true })) e.isDirectory() ? cp(path.join(a, e.name), path.join(b, e.name)) : fs.copyFileSync(path.join(a, e.name), path.join(b, e.name)); };
  cp(path.join(src, 'step-prompter'), path.join(root, 'skills', 'step-prompter'));
  fs.mkdirSync(path.join(root, 'skills', '_lab'), { recursive: true });
  fs.copyFileSync(path.join(src, '_lab', 'project-types.json'), path.join(root, 'skills', '_lab', 'project-types.json'));
  // one adopted note, so there is something to ablate
  fs.writeFileSync(path.join(root, 'skills', 'step-prompter', 'knowledge', '2026-01-01-padding.md'), '---\ntitle: Padding\nstatus: adopted\nreviewed: yes\n---\nClaim: x\n\nRule: Always add the word PADDING to the prompt.\n');
  return root;
}

// A judge that scores both prompts the same: the skill is no worse without the note.
const flatLlm = async ({ system, prompt }) => {
  if (system) return { text: /PADDING/.test(system) ? 'prompt with PADDING' : 'prompt', cost: 0 };
  const sc = { scores: { specific: 6, scoped: 6, lean: 6, checkable: 6, safe: 6, fresh: 6 }, note: '' };
  return { text: JSON.stringify({ A: sc, B: sc }), cost: 0 };
};
// A judge that marks the prompt without the note down: the note helps.
const helpsLlm = async ({ system, prompt }) => {
  if (system) return { text: /PADDING/.test(system) ? 'GOOD prompt' : 'prompt', cost: 0 };
  const sc = g => ({ scores: { specific: g ? 8 : 5, scoped: g ? 8 : 5, lean: 6, checkable: g ? 8 : 5, safe: 6, fresh: 6 }, note: '' });
  return { text: JSON.stringify({ A: sc(/PROMPT A:\nGOOD/.test(prompt)), B: sc(/PROMPT B:\nGOOD/.test(prompt)) }), cost: 0 };
};

test('ablation: a note the skill does not need can be retired through promote; one it needs is kept', async () => {
  const root = setup();
  assert.ok(L.adoptedNotes(root, 'step-prompter').includes('2026-01-01-padding.md'));
  const id = L.ablate(root, 'step-prompter', 'padding');
  const cand = path.join(root, 'skills', '_lab', 'candidates', id, 'knowledge', '2026-01-01-padding.md');
  assert.match(fs.readFileSync(cand, 'utf8'), /status: retired/);
  assert.match(fs.readFileSync(path.join(root, 'skills', 'step-prompter', 'knowledge', '2026-01-01-padding.md'), 'utf8'), /status: adopted/, 'live note untouched');
  const flat = await L.test({ root, skill: 'step-prompter', id, llm: flatLlm, extractJson });
  assert.equal(flat.ablation, '2026-01-01-padding.md');
  assert.ok(L.gate(flat).ok, 'not worse without it: retirable');
  const helps = await L.test({ root, skill: 'step-prompter', id, llm: helpsLlm, extractJson });
  assert.equal(L.gate(helps).ok, false, 'worse without it: kept');
  assert.match(L.gate(helps).reasons[0], /keep it/);
  // promote the flat run: the live skill now has the note retired, the old version is kept
  fs.writeFileSync(path.join(root, 'skills', '_lab', 'runs', `${id}.json`), JSON.stringify(flat));
  const p = L.promote({ root, skill: 'step-prompter', id });
  assert.equal(p.promoted, true);
  assert.ok(!L.adoptedNotes(root, 'step-prompter').includes('2026-01-01-padding.md'));
  assert.doesNotMatch(L.skillText(path.join(root, 'skills', 'step-prompter')), /PADDING/);
});

test('ablation refuses a note that is not adopted', () => {
  const root = setup();
  fs.writeFileSync(path.join(root, 'skills', 'step-prompter', 'knowledge', '2026-01-02-try.md'), '---\nstatus: experimenting\n---\nRule: y\n');
  assert.throws(() => L.ablate(root, 'step-prompter', '2026-01-02-try'), /not adopted/);
});

test('a candidate over the size budget is refused unless it is shorter than live', () => {
  const base = { uplift: 1, winRate: 1, spread: 0, lengthRatio: 1, types: [{ type: 'a', tasks: 2, uplift: 1 }] };
  assert.equal(L.gate({ ...base, boardChars: { live: 6000, cand: 7500 } }).ok, false);
  assert.match(L.gate({ ...base, boardChars: { live: 6000, cand: 7500 } }).reasons[0], /budget/);
  assert.equal(L.gate({ ...base, boardChars: { live: 8000, cand: 7500 } }).ok, true, 'over budget but shrinking: allowed');
  assert.equal(L.gate({ ...base, boardChars: { live: 6000, cand: 6500 } }).ok, true);
});

test('regress: a drop on independent results is called out; claude-said results decide nothing', () => {
  const root = setup();
  const d = path.join(root, 'proj'); fs.mkdirSync(d);
  const put = (v, i, by, met) => {
    R.recordPrompt(d, { task: 'T', step: `${v}-${i}`, prompt: 'p', skill: { skill: 'step-prompter', skillVersion: v } });
    R.recordResult(d, { task: 'T', step: `${v}-${i}`, text: 't', met, by });
  };
  for (let i = 0; i < 8; i++) put('2.1', i, 'check', true);
  for (let i = 0; i < 8; i++) put('2.2', i, 'check', i < 4); // half fail now
  for (let i = 8; i < 20; i++) put('2.2', i, 'claude', true); // claude says all is well
  const r = L.regress(d, 'step-prompter');
  assert.equal(r.regressed, true);
  assert.match(r.verdict, /REGRESSION/);
  assert.equal(r.current.claude, 12);
  const few = path.join(root, 'few'); fs.mkdirSync(few);
  for (let i = 0; i < 3; i++) { R.recordPrompt(few, { task: 'T', step: `s${i}`, prompt: 'p', skill: { skill: 'step-prompter', skillVersion: '2.2' } }); R.recordResult(few, { task: 'T', step: `s${i}`, met: false, by: 'owner' }); }
  assert.equal(L.regress(few, 'step-prompter').regressed, false);
  assert.match(L.regress(few, 'step-prompter').verdict, /too few/);
});

test('rollback restores the newest retired version and keeps the replaced one', async () => {
  const root = setup();
  const id = L.clone(root, 'step-prompter', 'v3');
  fs.writeFileSync(path.join(root, 'skills', '_lab', 'candidates', id, 'knowledge', '2026-02-02-new.md'), '---\nstatus: experimenting\nreviewed: yes\n---\nRule: NEWRULE\n');
  const res = { uplift: 2, winRate: 1, spread: 0, lengthRatio: 1, types: [{ type: 'a', tasks: 2, uplift: 2 }], rows: [] };
  fs.mkdirSync(path.join(root, 'skills', '_lab', 'runs'), { recursive: true });
  fs.writeFileSync(path.join(root, 'skills', '_lab', 'runs', `${id}.json`), JSON.stringify(res));
  const p = L.promote({ root, skill: 'step-prompter', id });
  assert.equal(p.promoted, true);
  assert.match(L.skillText(path.join(root, 'skills', 'step-prompter')), /NEWRULE/);
  // Windows refuses the first two renames, as it can while a virus scan reads files just copied: the rollback still works
  const real = fs.renameSync;
  let busy = 2;
  fs.renameSync = (a, b) => { if (busy-- > 0) throw Object.assign(new Error('busy'), { code: 'EPERM' }); return real(a, b); };
  let rb;
  try { rb = L.rollback(root, 'step-prompter'); } finally { fs.renameSync = real; }
  assert.equal(busy, -2, 'two refusals, then both renames');
  assert.doesNotMatch(L.skillText(path.join(root, 'skills', 'step-prompter')), /NEWRULE/);
  assert.ok(fs.existsSync(rb.retiredTo), 'the rolled-back version is kept');
  assert.match(fs.readFileSync(path.join(rb.retiredTo, 'knowledge', '2026-02-02-new.md'), 'utf8'), /NEWRULE/);
  assert.throws(() => L.rollback(path.join(root, 'none'), 'step-prompter'), /Nothing to roll back/);
});

// The holes left after fixes 1 and 2.
test('split: every SKILL.md rule becomes its own adopted note; the board sends the same rules; the old folder is kept', () => {
  const root = setup();
  const SK = require('../core/skills');
  const skillsDir = path.join(root, 'skills');
  // a skill with its rules still in SKILL.md (the live one was split on 2026-12-04)
  fs.writeFileSync(path.join(skillsDir, 'step-prompter', 'SKILL.md'), ['---', 'name: step-prompter', 'description: d', '---', '# step-prompter', '', '## Goal', 'Good prompts. '.repeat(20), '',
    '## Rules that keep prompts right', '- **One step, one session.** Two outcomes means two steps.', '- **Facts by their source.** Give where to read a value, not the value.',
    '- **Read what you reuse.** Open the function before you tell the agent to call it.', '- **A range has two ends.** Give both bounds.', '- **Plain words.** No pep talk.', '', '## Output', 'The prompt only.', ''].join('\n'));
  const before = SK.load('step-prompter', skillsDir).text;
  const rulesBefore = (fs.readFileSync(path.join(skillsDir, 'step-prompter', 'SKILL.md'), 'utf8').match(/^- \*\*/gm) || []).length;
  assert.ok(rulesBefore >= 5, 'the live skill has bullet rules to split');
  const r = L.split(root, 'step-prompter');
  assert.equal(r.notes.length, rulesBefore);
  assert.ok(fs.existsSync(path.join(r.backup, 'SKILL.md')));
  const after = SK.load('step-prompter', skillsDir).text;
  assert.doesNotMatch(fs.readFileSync(path.join(skillsDir, 'step-prompter', 'SKILL.md'), 'utf8'), /^- \*\*/m, 'no bullet rules left in SKILL.md');
  // every rule sentence the board sent before, it still sends
  const sentences = before.split('\n').filter(l => /^- \*\*/.test(l)).map(l => l.replace(/^- /, '').trim());
  for (const s of sentences) assert.ok(after.includes(s), `still sends: ${s.slice(0, 50)}`);
  assert.ok(L.adoptedNotes(root, 'step-prompter').length >= rulesBefore, 'each rule can now be ablated');
  assert.notEqual(L.ablate(root, 'step-prompter', r.notes[0]), null);
});

test('regress pools several project logs, takes --min, and warns on overruled or never-overruled checks', () => {
  const root = setup();
  const mk = (d, v, i, by, met, overruledPrev) => {
    R.recordPrompt(d, { task: 'T', step: `${v}-${i}`, prompt: 'p', skill: { skill: 'step-prompter', skillVersion: v } });
    if (overruledPrev) R.recordResult(d, { task: 'T', step: `${v}-${i}`, met: !met, by: 'claude' });
    R.recordResult(d, { task: 'T', step: `${v}-${i}`, met, by, previous: overruledPrev ? { by: 'claude', met: !met } : undefined });
  };
  const a = path.join(root, 'a'), b = path.join(root, 'b'); fs.mkdirSync(a); fs.mkdirSync(b);
  for (let i = 0; i < 4; i++) { mk(a, '2.1', i, 'check', true); mk(b, '2.1', i, 'check', true); }
  for (let i = 0; i < 4; i++) { mk(a, '2.2', i, 'check', false, true); mk(b, '2.2', i, 'check', i < 2); }
  assert.equal(L.regress(a, 'step-prompter').regressed, false, 'one project alone: too few');
  const pooled = L.regress([a, b], 'step-prompter');
  assert.equal(pooled.regressed, true, 'pooled: 8 each side, a 75-point drop');
  assert.ok(pooled.warnings.some(w => /overruled claude 4 times/.test(w)));
  assert.equal(L.regress(a, 'step-prompter', { min: 4 }).regressed, true, '--min 4 lets one project speak');
  const c = path.join(root, 'c'); fs.mkdirSync(c);
  for (let i = 0; i < 20; i++) mk(c, '2.2', i, 'check', true);
  assert.ok(L.regress(c, 'step-prompter').warnings.some(w => /never overruled/.test(w)));
});

test('weak check commands are flagged for free: none, always-pass, or one command shared by the task', () => {
  const SUB = require('../core/subtasks');
  const t = { id: 'T-1', name: 'one', subtasks: SUB.normalize([
    { id: 'S1', name: 'a', prompt: 'p', verify: 'npm test' }, { id: 'S2', name: 'b', prompt: 'p', verify: 'npm test' },
    { id: 'S3', name: 'c', prompt: 'p', verify: 'npm test' }, { id: 'S4', name: 'd', prompt: 'p', verify: 'true' }, { id: 'S5', name: 'e', prompt: 'p' },
  ]) };
  const w = SUB.weakChecks(t);
  assert.deepEqual(w.none, ['T-1.S5']); assert.deepEqual(w.always, ['T-1.S4']);
  assert.equal(w.same.length, 1); assert.equal(w.same[0].cmd, 'npm test'); assert.equal(w.same[0].ids.length, 3);
  const lines = SUB.flagLines(t).join('\n');
  assert.match(lines, /No check command: T-1.S5/); assert.match(lines, /always passes: T-1.S4/); assert.match(lines, /proves the task, not each step/);
});

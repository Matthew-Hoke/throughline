'use strict';
// Fault cases (skills/_lab/cases): checking a case, scoring a saved breakdown against it, and which cases
// belong to a run. No model and no network: everything here reads files.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const K = require('../core/cases');
const { freshDir, cleanup } = require('./helpers');

const good = () => ({
  id: 'demo-a-1-s2-second-file', project: '../Demo', task: 'A-1', step: 'S2', fault: 'missed',
  about: 'The prompt missed that limits.js checks the same setting.',
  must: [{ in: 'any', pattern: 'limits\\.js' }],
  mustNot: [{ in: 'prompt', pattern: '\\blines?\\s+\\d+', flags: 'i' }],
});
const run = steps => ({ task: 'A-1', plan: 'Demo plan', project: '../Demo', skill: 'step-prompter', skillVersion: '9', steps });

test('a case is checked before it is used', () => {
  assert.deepEqual(K.validate(good()), []);
  const bad = (change, re) => {
    const c = { ...good(), ...change };
    for (const k of Object.keys(change)) if (change[k] === undefined) delete c[k];
    const errs = K.validate(c);
    assert.ok(errs.some(e => re.test(e)), `${JSON.stringify(change)} gave ${JSON.stringify(errs)}`);
  };
  bad({ id: 'Has Spaces' }, /^id must/);
  bad({ project: undefined }, /^project must/);
  bad({ project: 'C:/elsewhere' }, /relative/);
  bad({ step: '2' }, /^step must/);
  bad({ fault: 'none' }, /^fault must be one of stale, missed, wrong/);
  bad({ about: ' ' }, /^about must/);
  bad({ must: [], mustNot: [] }, /at least one rule/);
  bad({ must: [{ in: 'title', pattern: 'x' }] }, /must\[0\]\.in must be one of prompt, files, anchors, any/);
  bad({ must: [{ in: 'prompt', pattern: '(' }] }, /must\[0\]\.pattern does not compile/);
  bad({ mustNot: [{ in: 'prompt', pattern: 'x', flags: 'g' }] }, /mustNot\[0\]\.flags may only hold/);
  bad({ must: 'link.js' }, /^must must be a list/);
  bad({ mustnot: [] }, /unknown key "mustnot"/);
  assert.deepEqual(K.validate(null), ['a case must be a JSON object']);
});

test('load keeps the good cases and reports the bad ones', t => {
  const dir = freshDir('cases-load');
  t.after(() => cleanup(dir));
  const write = (name, v) => fs.writeFileSync(path.join(dir, name), typeof v === 'string' ? v : JSON.stringify(v));
  write('a.json', good());
  write('b.json', { ...good(), fault: 'nope' });
  write('c.json', '{ not json');
  write('d.json', good()); // same id as a.json
  write('notes.md', 'ignored');
  const { cases, problems } = K.load(dir);
  assert.deepEqual(cases.map(c => c.id), ['demo-a-1-s2-second-file']);
  assert.deepEqual(problems.map(p => p.file), ['b.json', 'c.json', 'd.json']);
  assert.match(problems[2].errors[0], /also used by a\.json/);
  assert.deepEqual(K.load(path.join(dir, 'missing')).cases, [], 'no folder, no cases');
});

test('scoring: a pass, a failure with its reason, and held steps left out', () => {
  const c = good();
  // passes: the second file is in a step's file list, no line numbers in the prompt text
  let s = K.scoreCase(c, run([
    { name: 'Allow walk', prompt: 'Add walk to the stop modes.', files: ['app.js', 'limits.js'], checks: ['walk saves'] },
    { name: 'Later', prompt: 'Fix line 12 of whatever S1 finds.', waitsOn: [1] }, // held: not read
  ]));
  assert.equal(s.pass, true, s.reasons.join('; '));
  assert.deepEqual(s.reasons, []);
  assert.equal(s.fault, 'missed');

  // fails both ways: the file is never named, and a line number is quoted
  s = K.scoreCase(c, run([{ name: 'Allow walk', prompt: 'Add walk to the stop modes in app.js line 40.', files: ['app.js'], anchors: [{ file: 'app.js', line: 40 }] }]));
  assert.equal(s.pass, false);
  assert.equal(s.reasons.length, 2);
  assert.match(s.reasons[0], /^must: nothing matches \/limits\\\.js\/ in any$/);
  assert.match(s.reasons[1], /^mustNot: \/\\blines\?\\s\+\\d\+\/i in prompt matched ".*app\.js line 40\./);

  // where each kind of text comes from
  const t = K.texts(run([{ name: 'N', prompt: 'P', checks: ['C'], files: ['f.js'], anchors: [{ file: 'g.js', line: 3 }] }, { name: 'H', prompt: 'held', held: true }]));
  assert.equal(t.prompt, 'N\nP\nC');
  assert.equal(t.files, 'f.js');
  assert.equal(t.anchors, 'g.js');
  assert.match(t.any, /P[\s\S]*f\.js[\s\S]*g\.js/);
  assert.doesNotMatch(t.any, /held/);
  assert.equal(K.scoreCase({ ...c, must: [{ in: 'anchors', pattern: 'limits' }], mustNot: [] }, run([{ name: 'x', prompt: 'limits.js', files: ['limits.js'] }])).pass, false, 'anchors are only the code places');
});

test('only the cases for the run\'s project and task are scored, and an empty match says why', () => {
  const cases = [good(), { ...good(), id: 'demo-a-2-s1-other', task: 'A-2' }, { ...good(), id: 'else-a-1-s1', project: '../Else' }];
  const steps = [{ name: 'x', prompt: 'limits.js too', files: [] }];

  let r = K.scoreAll(cases, run(steps));
  assert.equal(r.project, '../Demo');
  assert.equal(r.matched, 1);
  assert.deepEqual(r.passed.map(x => x.id), ['demo-a-1-s2-second-file']);
  assert.deepEqual(r.failed, []);
  assert.equal(r.note, '');

  // the project from the plan title when the run does not carry it (ab-breakdown.js saves only the title)
  const titleOf = p => ({ '../Demo': 'Demo plan', '../Else': 'Else plan' })[p] || null;
  r = K.scoreAll(cases, { ...run(steps), project: undefined }, { titleOf });
  assert.equal(r.project, '../Demo');
  assert.equal(r.matched, 1);
  r = K.scoreAll(cases, { ...run(steps), project: undefined }, { project: '..\\Else\\', titleOf });
  assert.deepEqual([r.project, r.matched], ['../Else', 1], 'a given project wins; slashes do not matter');

  // no case for this task
  r = K.scoreAll(cases, { ...run(steps), task: 'A-9' });
  assert.equal(r.matched, 0);
  assert.match(r.note, /^No case for task A-9 in \.\.\/Demo\. Cases cover: \.\.\/Demo A-1, \.\.\/Demo A-2, \.\.\/Else A-1\.$/);
  // no project to be found
  r = K.scoreAll(cases, { ...run(steps), project: undefined, plan: 'Unknown plan' }, { titleOf });
  assert.equal(r.project, null);
  assert.match(r.note, /does not say its project and no case project has a plan titled "Unknown plan"\. Give --project\./);
  assert.equal(K.sameProject('../alarmme/', '..\\AlarmMe'), true);
});

test('the command line scores a saved breakdown and says when no case matches', t => {
  const dir = freshDir('cases-cli');
  t.after(() => cleanup(dir));
  const cdir = path.join(dir, 'cases');
  fs.mkdirSync(cdir);
  fs.writeFileSync(path.join(cdir, 'a.json'), JSON.stringify(good()));
  const file = (name, v) => { const f = path.join(dir, name); fs.writeFileSync(f, JSON.stringify(v)); return f; };
  const ok = file('ok.json', run([{ name: 'x', prompt: 'Read limits.js first.' }]));
  const miss = file('miss.json', run([{ name: 'x', prompt: 'Change line 4.' }]));
  const other = file('other.json', { ...run([]), task: 'B-7' });
  const tool = path.join(__dirname, '..', 'tools', 'case-score.js');
  const out = execFileSync(process.execPath, [tool, '--cases', cdir, ok, miss, other], { encoding: 'utf8' });
  assert.match(out, /^file\s+skill\s+project\s+task\s+cases\s+passed\s+failed/);
  assert.match(out, /\nok\s+step-prompter 9\s+\.\.\/Demo\s+A-1\s+1\s+1\s+0/);
  assert.match(out, /\nmiss\s+step-prompter 9\s+\.\.\/Demo\s+A-1\s+1\s+0\s+1/);
  assert.match(out, /PASS demo-a-1-s2-second-file \(A-1\.S2, missed\)/);
  assert.match(out, /FAIL demo-a-1-s2-second-file[\s\S]*must: nothing matches/);
  assert.match(out, /other:\n {2}No case for task B-7 in \.\.\/Demo/);
});

// the seeded cases come from private projects' result logs and stay local: a fresh copy has none
const seeded = fs.existsSync(K.DIR) && fs.readdirSync(K.DIR).some(n => n.endsWith('.json'));
test('the seeded cases are all valid, one file per id', { skip: !seeded && 'no seeded cases in this copy' }, () => {
  const { cases, problems } = K.load();
  assert.deepEqual(problems, [], 'every case file in skills/_lab/cases loads');
  assert.ok(cases.length >= 15, `${cases.length} cases`);
  for (const c of cases) assert.ok(fs.existsSync(path.join(K.DIR, `${c.id}.json`)), `${c.id} is saved as ${c.id}.json`);
  // cases are test data for one project each; the skills themselves must not carry them
  for (const name of ['step-prompter', 'step-prompter-experimental']) {
    const f = path.join(K.ROOT, 'skills', name, 'SKILL.md');
    if (!fs.existsSync(f)) continue;
    const text = fs.readFileSync(f, 'utf8');
    for (const c of cases) assert.ok(!text.includes(c.id), `${name} names case ${c.id}`);
  }
});

'use strict';
// The brain: rules that never change go first in every prompt and the lab cannot reach them; references and
// research are readable; the log renders without a model.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const SK = require('../core/skills');
const L = require('../core/skilllab');
const C = require('../core/claude');

const APP = path.join(__dirname, '..');

test('brain/rules go first in what the board sends, for the live skill and any copy of it', () => {
  const fixed = SK.fixedRules('step-prompter');
  assert.ok(fixed.length >= 5, 'matt.md and step-prompter.md hold rules');
  assert.deepEqual(SK.fixedRules('step-prompter-experimental'), fixed, 'a copy gets the same fixed rules');
  const s = SK.load(SK.active('step-prompter'));
  assert.ok(s.text.startsWith('## Rules that never change\n'));
  for (const r of fixed) assert.ok(s.text.includes(r), r.slice(0, 40));
  assert.match(C.promptRules(), /Rules that never change[\s\S]*Ask the owner before installing any package/);
  assert.match(L.skillText(path.join(APP, 'skills', 'step-prompter')), /^## Rules that never change/, 'the lab tests the same text the board sends');
});

test('the lab cannot ablate, split or retire a fixed rule: they live outside skills/', () => {
  assert.ok(!SK.BRAIN.startsWith(SK.ROOT), 'brain/rules is not under skills/');
  assert.ok(!L.adoptedNotes(APP, 'step-prompter').some(f => /matt|never change/i.test(f)));
  assert.throws(() => L.ablate(APP, 'step-prompter', 'matt.md'), /No note/);
  // a fixed rule removed from the file would be caught here, not silently dropped
  const matt = fs.readFileSync(path.join(SK.BRAIN, 'matt.md'), 'utf8');
  for (const must of [/installing any package/, /raw data, secrets/, /stay general/]) assert.match(matt, must);
  const sp = fs.readFileSync(path.join(SK.BRAIN, 'step-prompter.md'), 'utf8');
  for (const must of [/proves the result/, /must not be touched/, /held, never written from a guess/]) assert.match(sp, must);
});

test('every reference note names a project type the lab knows and a licence', () => {
  const types = new Set(JSON.parse(fs.readFileSync(path.join(APP, 'skills', '_lab', 'project-types.json'), 'utf8')).types.map(t => t.id));
  const dir = path.join(APP, 'brain', 'references');
  const files = fs.readdirSync(dir).filter(f => f.endsWith('.md'));
  assert.ok(files.length >= 15);
  for (const f of files) {
    const t = fs.readFileSync(path.join(dir, f), 'utf8');
    const m = /^project_types:\s*\[(.*)\]/m.exec(t);
    assert.ok(m, `${f} has project_types`);
    for (const ty of m[1].split(',').map(x => x.trim())) assert.ok(types.has(ty), `${f}: unknown type ${ty}`);
    assert.match(t, /^licence:\s*\S/m, `${f} has a licence line`);
    assert.match(t, /^url:\s*https:\/\//m, `${f} has a link`);
  }
  // every enabled code type has at least one reference
  const covered = new Set(files.flatMap(f => (/^project_types:\s*\[(.*)\]/m.exec(fs.readFileSync(path.join(dir, f), 'utf8')) || [null, ''])[1].split(',').map(x => x.trim())));
  for (const ty of ['web-frontend', 'backend-api', 'game-dev', 'mobile', 'data-ml', 'devops-infra', 'cli-scripts', 'legacy-refactor', 'traps']) assert.ok(covered.has(ty), `a reference for ${ty}`);
});

test('the brain log renders from an empty project without a model, and search finds a rule', () => {
  const { execFileSync } = require('child_process');
  const { freshDir, cleanup } = require('./helpers');
  const d = freshDir('brain');
  try {
    const out = execFileSync(process.execPath, [path.join(APP, 'tools', 'brain.js'), 'log', d], { encoding: 'utf8' });
    const f = path.join(APP, /wrote (.+)/.exec(out)[1].trim());
    assert.ok(fs.existsSync(f));
    const t = fs.readFileSync(f, 'utf8');
    assert.match(t, /^## Health/m); assert.match(t, /## Prompt edits/); assert.match(t, /## Model/);
    fs.mkdirSync(path.join(APP, '_to_delete', 'brain-logs-test'), { recursive: true });
    fs.renameSync(f, path.join(APP, '_to_delete', 'brain-logs-test', path.basename(f))); // a test log is not history
    const s = execFileSync(process.execPath, [path.join(APP, 'tools', 'brain.js'), 'search', 'installing', 'package'], { encoding: 'utf8' });
    assert.match(s, /brain[\\/]rules[\\/]matt\.md/);
  } finally { cleanup(d); }
});

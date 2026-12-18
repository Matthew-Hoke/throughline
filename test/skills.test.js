'use strict';
// The board writes step prompts with the step-prompter skill (skills/step-prompter), not a hard-coded
// list; every rule the old list carried is still in it; and a missing skill falls back safely.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { EventEmitter } = require('events');
const { cleanup } = require('./helpers');

// A stand-in for `claude -p`: records the prompt it is given and answers with two steps.
const cp = require('child_process');
const sent = [];
cp.spawn = () => {
  const child = new EventEmitter();
  child.stdout = new EventEmitter(); child.stderr = new EventEmitter();
  child.kill = () => {};
  child.stdin = { end: (prompt) => {
    sent.push(String(prompt));
    const steps = [{ name: 'Add the check', after: [], files: ['a.js'], lang: 'JavaScript', prompt: 'Goal: x', checks: ['run it'], anchors: [], waitsOn: [] },
      { name: 'Wire it in', after: [1], files: ['b.js'], lang: 'JavaScript', prompt: 'Goal: y', checks: ['open it'], anchors: [], waitsOn: [] }];
    setImmediate(() => { child.stdout.emit('data', JSON.stringify({ result: JSON.stringify({ steps, note: 'n' }), total_cost_usd: 0 })); child.emit('close', 0); });
  } };
  return child;
};
const SK = require('../core/skills');
const C = require('../core/claude');
const P = require('../core/plan');
const R = require('../core/results');

const RULES = [/proves the result/, /repeated word for word/, /What could go wrong/, /Facts by their source/, /when the answer is no/, /known to be good/, /tries them first/];

test('the step-prompter skill loads without its lab-only parts', () => {
  const s = SK.load('step-prompter');
  assert.ok(s, 'skills/step-prompter is there');
  assert.match(String(s.version), /^\d/);
  assert.doesNotMatch(s.text, /^---|How this skill is updated|name: step-prompter/m);
  for (const r of RULES) assert.match(s.text, r, `the skill keeps the rule ${r}`);
  assert.doesNotMatch(s.text, /packet|netcode|Unity|C#|npm|fighter/i, 'general rules, not one project');
});

test('the board sends the skill, names its version, and leaves the report to the board', () => {
  const rules = C.promptRules(), src = C.promptSource();
  assert.equal(src.wired, true);
  assert.equal(src.skill, SK.active('step-prompter')); // skills/active.json may point at the experimental copy
  assert.match(rules, new RegExp(`skill ${src.skill} v${String(src.skillVersion).replace('.', '\\.')}`));
  assert.match(rules, /The board adds to every prompt/);
  assert.deepEqual(R.skillInfo(), { skill: src.skill, skillVersion: src.skillVersion, wired: true });
});

test('a task breakdown really goes out with the skill in it', async () => {
  const plan = P.normalize({ title: 'Demo', tasks: [{ id: 'A-1', name: 'Login', doneWhen: 'tests pass' }] });
  const r = await C.breakdownTask({ cwd: __dirname, plan, task: plan.tasks[0], settings: { cliPath: process.execPath } });
  assert.equal(r.steps.length, 2);
  assert.equal(sent.length, 1);
  assert.match(sent[0], /HOW TO WRITE EACH STEP'S PROMPT \(Throughline skill step-prompter(-experimental)? v/);
  for (const re of RULES) assert.match(sent[0], re);
});

test('only adopted notes reach the prompt; a missing skill falls back to the built-in rules', t => {
  const tmp = path.join(__dirname, '.tmp', `skills-${process.pid}-${Date.now()}`);
  t.after(() => cleanup(tmp));
  const dir = path.join(tmp, 'demo', 'knowledge');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(tmp, 'demo', 'SKILL.md'), `---\nname: demo\n---\n# Demo\n${'A rule that is long enough to count. '.repeat(8)}\n\n## How this skill is updated\nLAB ONLY\n`);
  fs.writeFileSync(path.join(dir, 'a.md'), '---\nstatus: adopted\n---\nRule: ADOPTED RULE\n');
  fs.writeFileSync(path.join(dir, 'b.md'), '---\nstatus: experimenting\n---\nRule: TRIAL RULE\n');
  const s = SK.load('demo', tmp);
  assert.match(s.text, /ADOPTED RULE/);
  assert.doesNotMatch(s.text, /TRIAL RULE|LAB ONLY/);
  assert.equal(SK.load('missing', tmp), null);
});

'use strict';
// A result can say what was wrong with the prompt (none, stale, missed, wrong); the log counts it per
// skill version. An experimental copy of a skill labels its untested notes as untested.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const SUB = require('../core/subtasks');
const R = require('../core/results');
const SK = require('../core/skills');

test('a step result keeps the prompt fault and drops an unknown one', () => {
  const step = {};
  SUB.setResult(step, { text: 'Done.', met: true, fault: 'stale' }, 'claude');
  assert.equal(step.result.fault, 'stale');
  SUB.setResult(step, { text: 'Done again.' }, 'owner');
  assert.equal(step.result.fault, 'stale', 'a later edit without a fault keeps it');
  const other = {};
  SUB.setResult(other, { text: 'Done.', met: true, fault: 'bogus' }, 'claude');
  assert.equal(other.result.fault, undefined);
});

test('the log counts prompt faults by skill version', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'tl-fault-'));
  const skill = { skill: 'step-prompter', skillVersion: '9', wired: true };
  for (const [step, fault] of [['S1', 'none'], ['S2', 'missed'], ['S3', 'stale'], ['S4', undefined]]) {
    R.recordPrompt(root, { task: 'A-1', step, prompt: 'Goal: x', skill });
    R.recordResult(root, { task: 'A-1', step, text: 'ok', met: true, fault, by: 'claude' });
  }
  const s = R.summary(root).find(x => x.skill === 'step-prompter@9');
  assert.deepEqual([s.prompted, s.faultSaid, s.faulted, s.stale, s.missed, s.wrong], [4, 3, 2, 1, 1, 0]);
});

test('the experimental copy says its notes are untested', () => {
  const s = SK.load('step-prompter-experimental');
  if (!s) return; // the copy is optional
  if (s.adopted) assert.match(s.text, /## Being tried, not yet tested/);
  assert.doesNotMatch(s.text, /## Adopted from tested notes/);
});

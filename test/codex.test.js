'use strict';
// The Codex engine (settings.engine 'codex'): the board's calls go through `codex exec` instead of
// `claude -p`. No real Codex runs here: child_process.spawn is replaced before core/claude loads.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const cp = require('child_process');
const { EventEmitter } = require('events');

const calls = [];
let reply = { answer: 'hello from codex', events: [], code: 0, stderr: '' };
const realSpawn = cp.spawn;
cp.spawn = (cmd, args) => {
  const ch = new EventEmitter(); ch.stdout = new EventEmitter(); ch.stderr = new EventEmitter(); ch.kill = () => {};
  const call = { cmd, args, stdin: '' };
  calls.push(call);
  ch.stdin = {
    on: () => {},
    end: text => {
      call.stdin = String(text);
      setImmediate(() => {
        const o = args.indexOf('-o');
        if (reply.answer !== null && o >= 0) fs.writeFileSync(args[o + 1], reply.answer);
        if (reply.events.length) ch.stdout.emit('data', reply.events.map(e => JSON.stringify(e)).join('\n') + '\n');
        if (reply.stderr) ch.stderr.emit('data', reply.stderr);
        ch.emit('close', reply.code);
      });
    },
  };
  return ch;
};
const C = require('../core/claude');
test.after(() => { cp.spawn = realSpawn; });

const codex = { engine: 'codex', codexPath: process.execPath };

test('the engine is Claude unless settings say codex', () => {
  assert.equal(C.engineOf({}), 'claude');
  assert.equal(C.engineOf({ engine: 'something-else' }), 'claude');
  assert.equal(C.engineOf(codex), 'codex');
  assert.equal(C.status(codex).engine, 'codex');
  assert.equal(C.status(codex).available, true);
  assert.equal(C.status({ cliPath: process.execPath }).engine, 'claude');
  assert.deepEqual(C.status({ ...codex, mode: 'off' }), { available: false, mode: 'off', reason: 'Turned off in settings.' });
});

test('a Codex call is read-only, saves no session, and sends the request on stdin', async () => {
  calls.length = 0;
  reply = { answer: 'hello from codex', code: 0, stderr: '', events: [{ type: 'item.completed', item: { type: 'agent_message', text: 'from the events' } }, { type: 'turn.completed', usage: { input_tokens: 12, output_tokens: 3 } }] };
  const r = await C.run({ cwd: __dirname, prompt: 'What is on the board?', settings: { ...codex, codexModel: 'some-model' } });
  assert.equal(r.text, 'hello from codex', 'the answer file wins over the events');
  assert.equal(r.cost, undefined, 'Codex reports no dollar cost');
  assert.deepEqual(r.usage, { input_tokens: 12, output_tokens: 3 });
  assert.equal(r.model, 'some-model');
  const { cmd, args, stdin } = calls[0];
  assert.equal(cmd, process.execPath);
  assert.equal(args[0], 'exec');
  assert.equal(args[args.indexOf('--sandbox') + 1], 'read-only');
  for (const f of ['--ephemeral', '--skip-git-repo-check', '--json']) assert.ok(args.includes(f), f);
  assert.equal(args[args.indexOf('-C') + 1], __dirname);
  assert.equal(args[args.indexOf('-m') + 1], 'some-model');
  assert.ok(!args.some(a => /danger|workspace-write|--full-auto|bypass/.test(a)), 'nothing that lets Codex write');
  assert.match(stdin, /^You help keep a project tracker board accurate\./);
  assert.match(stdin, /What is on the board\?$/);
  assert.doesNotMatch(stdin, /Read, Grep and Glob/, 'Claude tool names are left out');
  assert.equal(fs.existsSync(args[args.indexOf('-o') + 1]), false, 'the temp answer file is removed');
});

test('with no answer file the last agent message in the events is the answer', async () => {
  reply = { answer: null, code: 0, stderr: '', events: [{ type: 'item.completed', item: { type: 'agent_message', text: 'first' } }, { type: 'item.completed', item: { type: 'agent_message', text: 'last' } }] };
  assert.equal((await C.run({ cwd: __dirname, prompt: 'x', settings: codex })).text, 'last');
  // the older event shape
  reply = { answer: null, code: 0, stderr: '', events: [{ id: '0', msg: { type: 'agent_message', message: 'older shape' } }] };
  assert.equal((await C.run({ cwd: __dirname, prompt: 'x', settings: codex })).text, 'older shape');
});

test('a failed Codex call says why', async () => {
  reply = { answer: null, code: 1, stderr: '', events: [{ type: 'turn.failed', error: { message: 'not logged in' } }] };
  await assert.rejects(C.run({ cwd: __dirname, prompt: 'x', settings: codex }), /not logged in/);
  reply = { answer: null, code: 1, stderr: 'boom on stderr', events: [] };
  await assert.rejects(C.run({ cwd: __dirname, prompt: 'x', settings: codex }), /boom on stderr/);
  reply = { answer: '', code: 0, stderr: '', events: [] };
  await assert.rejects(C.run({ cwd: __dirname, prompt: 'x', settings: codex }), /codex exited with 0/);
});

test('a replay with tools off tells Codex the files are quoted', async () => {
  calls.length = 0;
  reply = { answer: 'ok', code: 0, stderr: '', events: [] };
  await C.run({ cwd: __dirname, prompt: 'x', settings: codex, tools: '' });
  assert.match(calls[0].stdin, /You cannot open or change files/);
});

test('a board request (ask) works end to end on Codex, and JSON replies still parse', async () => {
  const plan = { title: 'T', categories: [{ id: 'a', name: 'A' }], tasks: [], changes: [], steps: [], milestones: [], unit: 'Day', days: 3, today: 1, dayState: 'active', latest: 'x' };
  reply = { answer: 'The plan has no tasks yet.', code: 0, stderr: '', events: [] };
  const a = await C.ask({ cwd: __dirname, plan, question: 'What is left?', settings: codex });
  assert.equal(a.answer, 'The plan has no tasks yet.');
  assert.equal(a.cost, undefined);
  reply = { answer: '```json\n{"title":"Fix it","summary":"s","what":"w","why":"y","tasks":[]}\n```', code: 0, stderr: '', events: [] };
  const d = await C.draftChange({ cwd: __dirname, plan, patch: 'diff', settings: codex });
  assert.equal(d.title, 'Fix it');
});

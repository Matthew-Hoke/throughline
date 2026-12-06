#!/usr/bin/env node
'use strict';
// A session's own line to the board, for windows that are not connected
// through the MCP server. Run it from any folder:
//
//   node "<Throughline>/tools/board.js" join ENGINE-6 --id window-3 --name "Sound window"
//   node "<Throughline>/tools/board.js" touch --id window-3
//   node "<Throughline>/tools/board.js" step ENGINE-6.S11 active --id window-3
//   node "<Throughline>/tools/board.js" step ENGINE-6.S11 done --result "What came of it" --met yes
//   node "<Throughline>/tools/board.js" leave --id window-3
//   node "<Throughline>/tools/board.js" who
//
// --root <folder> picks another board; the default is the Throughline folder
// itself (the Thrash Fighters beta board). --id is this window's fixed name:
// use the same one every time, so the board shows one figure for the window.

const path = require('path');
const { createService } = require('../core/service');
const SUB = require('../core/subtasks');

const argv = process.argv.slice(2);
const opt = name => { const i = argv.indexOf(`--${name}`); return i >= 0 ? argv[i + 1] : undefined; };
const flags = new Set(['--root', '--id', '--name', '--result', '--met']);
const words = argv.filter((a, i) => !a.startsWith('--') && !flags.has(argv[i - 1]));
const root = path.resolve(opt('root') || path.join(__dirname, '..'));
const svc = createService({ root, settings: { mode: 'off' } });
const id = opt('id');

(async () => {
  const [cmd, a, b] = words;
  if (cmd === 'join') {
    if (!a) throw new Error('Give the task: join TASK-ID --id <this window>');
    const w = await svc.handle('worker.join', { id, name: opt('name'), taskId: a });
    console.log(`${w.name} (worker ${w.n}, id ${w.id}) is on ${a}.`);
  } else if (cmd === 'touch') {
    if (!id) throw new Error('Give --id.');
    const r = await svc.handle('worker.touch', { id });
    console.log(r.ok ? 'Seen.' : `No worker ${id} on the board; join a task first.`);
  } else if (cmd === 'leave') {
    if (!id) throw new Error('Give --id.');
    await svc.handle('worker.leave', { id });
    console.log(`${id} is off the board.`);
  } else if (cmd === 'who') {
    const { workers } = await svc.handle('worker.list');
    console.log(workers.length ? workers.map(w => `${w.n}. ${w.name} · ${w.task} · seen ${w.at} · id ${w.id}`).join('\n') : 'Nobody has joined a task.');
  } else if (cmd === 'step') {
    const r = SUB.parseRef(a || '');
    if (!r || !SUB.STATUSES.includes(b)) throw new Error('Use: step TASK-ID.S<n> todo|active|done [--result "…" --met yes|no]');
    const out = await svc.handle('subtask.status', { taskId: r.taskId, stepId: r.stepId, status: b, by: 'claude' });
    const met = opt('met');
    if (opt('result') !== undefined || met !== undefined) await svc.handle('subtask.result', { taskId: r.taskId, stepId: r.stepId, text: opt('result'), met: met === 'yes' ? true : met === 'no' ? false : undefined, by: 'claude' });
    if (id) { try { await svc.handle('worker.join', { id, name: opt('name'), taskId: r.taskId }); } catch { /* a finished task: nothing to show */ } }
    console.log(`${a} is ${b}.${out.warn ? ` Warning: ${out.warn}` : ''}${b === 'done' && opt('result') === undefined ? ' No result given: add --result "…" --met yes|no so later steps can be written from it.' : ''}`);
  } else if (cmd === 'verify') {
    const r = SUB.parseRef(a || '');
    if (!r) throw new Error('Use: verify TASK-ID.S<n>');
    const out = await svc.handle('subtask.verify', { taskId: r.taskId, stepId: r.stepId });
    console.log(`${a}: ${out.timedOut ? 'the check did not finish in 2 minutes, so not met' : `${out.met ? 'met' : 'not met'} (exit ${out.code})`}${out.disagrees ? `. This overrules what ${out.disagrees} said.` : ''}`);
    if (out.tail) console.log(out.tail.trim().split('\n').slice(-12).join('\n'));
  } else {
    console.log('Commands: join TASK --id X [--name N] | touch --id X | leave --id X | who | step TASK.Sn todo|active|done [--result "…" --met yes|no] [--id X] | verify TASK.Sn');
    process.exitCode = cmd ? 1 : 0;
  }
})().catch(e => { console.error(`Error: ${e.message}`); process.exitCode = 1; });

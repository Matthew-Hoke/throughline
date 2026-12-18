'use strict';
// Steps inside a task: order, numbers, prompts, the owner's requested
// changes, and the MCP tools that write and hand out step prompts.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const SUB = require('../core/subtasks');
const P = require('../core/plan');
const { createService } = require('../core/service');
const { mergeKept } = require('../core/importer');
const { repo, freshDir, cleanup, mcpClient } = require('./helpers');

const steps = () => [
  { name: 'Read the menu code', after: [], files: ['ui/menu.js'], added: 0, removed: 0, prompt: 'Find where the menu starts.', checks: ['Notes list the entry point'] },
  { name: 'Draw the logo', after: [1], files: ['ui/logo.js', 'ui/logo.css'], added: 120, removed: 4, agent: 'general-purpose', prompt: 'Draw the logo in code.' },
  { name: 'Write the names', after: [1], files: ['data/names.json'], added: 40, removed: 30, lang: 'JSON', prompt: 'Rename the arenas.' },
  { name: 'Put it together', after: [2, 3], files: ['ui/title.js'], added: 60, removed: 10, skill: 'run', prompt: 'Show the title screen.' },
];

test('steps: shape, order and the next one to do', () => {
  const t = { id: 'ART-6', name: 'Title screen' };
  const ids = SUB.replacePlanned(t, steps(), 'claude');
  assert.deepEqual(ids, ['S1', 'S2', 'S3', 'S4']);
  const [s1, s2, s3, s4] = t.subtasks;
  assert.deepEqual(s1.after, []);
  assert.deepEqual(s2.after, ['S1']);
  assert.deepEqual(s4.after, ['S2', 'S3']);
  assert.equal(s2.lang, 'JavaScript', 'language comes from the files when not given');
  assert.equal(s3.lang, 'JSON');
  assert.deepEqual(s2.est, { added: 120, removed: 4 });
  assert.equal(s2.promptBy, 'claude');
  assert.deepEqual(SUB.levels(t.subtasks), { S1: 0, S2: 1, S3: 1, S4: 2 });
  assert.deepEqual(SUB.successors(t.subtasks, 'S1'), ['S2', 'S3']);
  assert.equal(SUB.ready(t.subtasks).id, 'S1');
  SUB.setStatus(s1, 'done');
  assert.ok(s1.doneAt);
  assert.equal(SUB.ready(t.subtasks).id, 'S2');

  // a re-plan keeps finished steps and replaces the rest
  const again = SUB.replacePlanned(t, [{ name: 'Only step left', prompt: 'x' }], 'claude');
  assert.deepEqual(again, ['S2']);
  assert.deepEqual(t.subtasks.map(s => s.name), ['Read the menu code', 'Only step left']);
  assert.deepEqual(t.subtasks[1].after, ['S1'], 'the first new step follows the last finished one');

  // loops and unknown links are cut; plain lists follow the step before
  const n = SUB.normalize([{ id: 'S1', name: 'a', after: ['S2'] }, { id: 'S2', name: 'b', after: ['S1', 'S9'] }, { name: 'c' }]);
  assert.deepEqual(n[1].after, ['S1']);
  assert.equal(n[2].id, 'S3');
  const lv = SUB.levels(n);
  assert.ok(Number.isFinite(lv.S1) && Number.isFinite(lv.S2));
  assert.equal(SUB.preds(n, 2)[0], 'S2');
  assert.equal(SUB.normalize([]), undefined);
});

test('steps: requests fold into the prompt, rewrites can be undone', () => {
  const t = { id: 'ART-6', name: 'Title screen', subtasks: undefined };
  SUB.replacePlanned(t, steps(), 'claude');
  const s = t.subtasks[1];
  SUB.addRequest(s, 'Use the font the menus load');
  assert.throws(() => SUB.addRequest(s, '  '), /Write the change/);
  const plan = { title: 'Beta' };
  let text = SUB.promptFor(plan, t, s);
  assert.match(text, /^Before you change anything: [^\n]+\n\nDraw the logo in code\./);
  assert.match(text, /Also do what the owner asked for this step:\n- Use the font the menus load/);
  assert.match(text, /Reference ART-6\.S2/);
  assert.match(text, /throughline_set_step/);

  assert.equal(SUB.appendRequests(s), true);
  assert.match(s.prompt, /Owner's changes:\n- Use the font the menus load$/);
  assert.equal(s.requests[0].applied, true);
  assert.equal(s.history.length, 1);
  assert.doesNotMatch(SUB.promptFor(plan, t, s), /Also do what the owner asked/);
  assert.equal(SUB.appendRequests(s), false, 'nothing left to add');

  // Claude's rewrite marks only the requests it was shown
  SUB.addRequest(s, 'Keep it under 100 lines');
  const shown = s.requests.filter(q => !q.applied);
  SUB.addRequest(s, 'Asked while Claude was busy');
  SUB.applyRewrite(s, { prompt: 'New prompt.', added: 90, removed: 2, agent: 'Explore', checks: ['Logo shows'], note: 'Shorter' }, shown);
  assert.equal(s.prompt, 'New prompt.');
  assert.deepEqual(s.est, { added: 90, removed: 2 });
  assert.equal(s.agent, 'Explore');
  assert.deepEqual(s.requests.map(q => q.applied), [true, true, false]);
  assert.equal(s.history.length, 2);
  SUB.undo(s);
  assert.match(s.prompt, /Owner's changes/);
  SUB.undo(s);
  assert.equal(s.prompt, 'Draw the logo in code.');
  assert.throws(() => SUB.undo(s), /no earlier prompt/);

  // an edit by hand keeps requests and history it was not given
  SUB.upsert(t, { id: 'S2', name: 'Draw the logo', prompt: 'By hand.', requests: [], history: [] }, 'owner');
  const s2 = t.subtasks[1];
  assert.equal(s2.prompt, 'By hand.');
  assert.equal(s2.promptBy, 'owner');
  assert.equal(s2.requests.length, 3);
  assert.equal(s2.history.length, 1);

  const all = SUB.promptForAll(plan, t);
  assert.match(all, /## Step 1: Read the menu code/);
  assert.match(all, /## Step 4: Put it together/);
  SUB.remove(t, 'S2');
  assert.deepEqual(t.subtasks.find(x => x.id === 'S4').after, ['S3', 'S1'], 'a removed step hands on what it waited for');
});

test('steps: lines come from change notes, then actual numbers, then estimates', () => {
  const plan = P.normalize({
    tasks: [{ id: 'ART-6', name: 'Title', cat: 'build', start: 1, subtasks: steps().map((s, i) => ({ ...s, id: `S${i + 1}`, after: undefined, est: { added: s.added, removed: s.removed } })) }],
    changes: [
      { id: 'CH-1', title: 'logo', tasks: ['ART-6'], steps: ['ART-6.S2', 'bad ref', 'ART-6.S3'], files: [{ path: 'ui/logo.js', added: 100, removed: 20 }] },
    ],
  });
  assert.deepEqual(plan.changes[0].steps, ['ART-6.S2', 'ART-6.S3'], 'bad step references are dropped');
  plan.tasks[0].subtasks[3].actual = { added: 7, removed: 1 };
  const n = SUB.numbers(plan.tasks[0], plan.changes);
  assert.deepEqual(n.byStep.S2, { added: 50, removed: 10, from: 'actual' });
  assert.deepEqual(n.byStep.S4, { added: 7, removed: 1, from: 'actual' });
  assert.deepEqual(n.byStep.S1, { added: 0, removed: 0, from: 'estimate' });
  assert.equal(n.total, 4);
  assert.equal(n.estLines, 0 + 124 + 70 + 70);
  // with no task estimate, the steps' estimates size the task
  const M = P.metrics(plan);
  assert.equal(M.byTask['ART-6'].sizeFrom, 'estimate');
  assert.equal(M.byTask['ART-6'].size, 264);
  assert.equal(M.byTask['ART-6'].steps.total, 4);
  // saved and loaded, steps survive; a re-import keeps them
  const fresh = P.normalize({ tasks: [{ id: 'ART-6', name: 'Title', cat: 'build', start: 1 }] });
  const merged = mergeKept(plan, fresh);
  assert.equal(merged.tasks[0].subtasks.length, 4);
});

test('steps: agents and skills are found nearby, never in the home folder', () => {
  const base = freshDir('helpers');
  const proj = path.join(base, 'work', 'game');
  fs.mkdirSync(path.join(proj, '.claude', 'agents'), { recursive: true });
  fs.mkdirSync(path.join(base, '.claude', 'skills', 'polish'), { recursive: true });
  fs.mkdirSync(path.join(base, 'work', '.claude', 'agents'), { recursive: true });
  fs.writeFileSync(path.join(proj, '.claude', 'agents', 'tester.md'), '---\nname: tester\ndescription: Runs the game and checks it\n---\nbody');
  fs.writeFileSync(path.join(base, 'work', '.claude', 'agents', 'artist.md'), '---\nname: "artist"\ndescription: Draws things\n---\n');
  fs.writeFileSync(path.join(base, '.claude', 'skills', 'polish', 'SKILL.md'), '---\nname: polish\ndescription: Polish the UI\n---\n');
  try {
    // a home folder elsewhere: all three folders are read
    let h = SUB.findHelpers([proj], { home: path.join(path.dirname(base), `elsewhere-${process.pid}`) });
    assert.deepEqual(h.agents.slice(0, 2).map(a => a.name), ['tester', 'artist']);
    assert.equal(h.agents[0].about, 'Runs the game and checks it');
    assert.ok(h.skills.some(s => s.name === 'polish'), 'two folders up is still read');
    assert.ok(h.agents.some(a => a.name === 'general-purpose' && a.where === 'built in'));
    // the home folder (and anything above it) is never read
    h = SUB.findHelpers([proj], { home: base });
    assert.ok(!h.skills.some(s => s.name === 'polish'));
    assert.ok(h.agents.some(a => a.name === 'artist'));
  } finally { cleanup(base); }
});

test('steps: service requests from the board', async t => {
  const dir = freshDir('substeps');
  t.after(() => cleanup(dir));
  const svc = createService({ root: dir, settings: { mode: 'off' } });
  await svc.handle('plan.init', { title: 'Demo', days: 5 });
  const { id } = await svc.handle('task.upsert', { task: { cat: 'build', name: 'Title screen', start: 1 } });
  const a = await svc.handle('subtask.upsert', { taskId: id, step: { name: 'Draw the logo', files: 'ui/logo.js\n\nui/logo.css', checks: 'Logo shows\n', est: { added: 30, removed: 2 }, prompt: 'Draw it.' } });
  const b = await svc.handle('subtask.upsert', { taskId: id, step: { name: 'Hook it up', after: [a.id] } });
  assert.deepEqual([a.id, b.id], ['S1', 'S2']);
  await assert.rejects(svc.handle('subtask.upsert', { taskId: id, step: { name: 'x', files: ['../outside.js'] } }), /Not a project file path/);
  await assert.rejects(svc.handle('subtask.upsert', { taskId: 'NOPE', step: { name: 'x' } }), /No task NOPE/);
  let task = P.load(dir).tasks[0];
  assert.deepEqual(task.subtasks[0].files, ['ui/logo.js', 'ui/logo.css']);
  assert.deepEqual(task.subtasks[0].checks, ['Logo shows']);
  assert.equal(task.subtasks[0].lang, 'JavaScript');

  await svc.handle('subtask.request', { taskId: id, stepId: 'S1', text: 'Use the brand blue' });
  await assert.rejects(svc.handle('subtask.request', { taskId: id, stepId: 'S1', text: ' ' }), /Write the change/);
  let r = await svc.handle('subtask.prompt', { taskId: id, stepId: 'S1' });
  assert.match(r.text, /- Use the brand blue/);
  await svc.handle('subtask.request', { taskId: id, stepId: 'S1', mode: 'append' });
  task = P.load(dir).tasks[0];
  assert.match(task.subtasks[0].prompt, /Owner's changes:\n- Use the brand blue/);
  await svc.handle('subtask.undo', { taskId: id, stepId: 'S1' });
  assert.equal(P.load(dir).tasks[0].subtasks[0].prompt, 'Draw it.');
  await assert.rejects(svc.handle('subtask.undo', { taskId: id, stepId: 'S1' }), /no earlier prompt/);
  await svc.handle('subtask.request', { taskId: id, stepId: 'S2', text: 'drop me' });
  const at = P.load(dir).tasks[0].subtasks[1].requests[0].at;
  await svc.handle('subtask.dropRequest', { taskId: id, stepId: 'S2', at });
  assert.deepEqual(P.load(dir).tasks[0].subtasks[1].requests, []);

  await svc.handle('subtask.status', { taskId: id, stepId: 'S1', status: 'done' });
  await assert.rejects(svc.handle('subtask.status', { taskId: id, stepId: 'S1', status: 'paused' }), /Unknown step status/);
  r = await svc.handle('subtask.prompt', { taskId: id });
  assert.match(r.text, /## Step 1: Draw the logo \(already done, skip\)/);
  const st = await svc.handle('state');
  assert.equal(st.metrics.byTask[id].steps.done, 1);
  const h = await svc.handle('helpers.list');
  assert.ok(h.agents.length >= 3 && h.skills.length >= 4);
  await assert.rejects(svc.handle('claude.breakdown', { taskId: id }), /Turned off/);
  await svc.handle('subtask.remove', { taskId: id, stepId: 'S1' });
  assert.deepEqual(P.load(dir).tasks[0].subtasks.map(s => s.id), ['S2']);
});

test('steps: MCP tools write steps, hand out the next prompt, and tick them off', async t => {
  const dir = repo('mcpsteps');
  const c = mcpClient(dir);
  t.after(() => { c.close(); cleanup(dir); });
  await c.rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '0' } });
  P.init(dir, { title: 'Game', days: 4 });
  await c.tool('throughline_add_task', { cat: 'build', name: 'Wall jump', start: 1 });

  let r = await c.tool('throughline_next_step', { task: 'BUILD-1' });
  assert.match(r.text, /no steps yet/);
  r = await c.tool('throughline_plan_steps', { task: 'BUILD-1', steps: [
    { name: 'Read jump code', prompt: 'Read game.js jump().', files: ['game.js'], added: 0, removed: 0 },
    { name: 'Add wall jump', prompt: 'Add wallJump() after jump().', files: ['game.js', 'C:/evil.js'], added: 5, removed: 0, after: [1], agent: 'general-purpose' },
  ], note: 'Read first, then write.' });
  assert.equal(r.isError, false, r.text);
  assert.match(r.text, /Wrote 2 steps for BUILD-1: S1, S2/);
  assert.deepEqual(P.load(dir).tasks[0].subtasks[1].files, ['game.js'], 'absolute paths are dropped');

  r = await c.tool('throughline_read_task', { task: 'BUILD-1' });
  assert.match(r.text, /BUILD-1\.S2 \[todo\] step 2 of 2: Add wall jump/);
  assert.match(r.text, /## Agents a step may name/);

  r = await c.tool('throughline_next_step', { start: true });
  assert.match(r.text, /^BUILD-1\.S1 \[active\] step 1 of 2: Read jump code/, 'with no task named, the next step of a planned task');
  r = await c.tool('throughline_next_step', { task: 'BUILD-1' });
  assert.match(r.text, /^BUILD-1\.S1 \[active\]/);
  assert.match(r.text, /Read game\.js jump\(\)\./);
  assert.equal(P.load(dir).tasks[0].status, 'active', 'starting a step starts its task');

  r = await c.tool('throughline_set_step', { step: 'BUILD-1.S1', status: 'done', added: 0, removed: 0 });
  assert.match(r.text, /1 step of BUILD-1 left/);
  fs.writeFileSync(path.join(dir, 'game.js'), 'function jump() {\n  return 1;\n}\nfunction wallJump() {\n  return 5;\n}\n');
  r = await c.tool('throughline_log_change', { title: 'Wall jump', what: 'Added wallJump().', why: 'Step 2.', tasks: ['BUILD-1'], steps: ['BUILD-1.S2'] });
  assert.equal(r.isError, false, r.text);
  r = await c.tool('throughline_log_change', { title: 'x', what: 'y', why: 'z', steps: ['S2'] });
  assert.equal(r.isError, true);
  assert.match(r.text, /Not a step reference/);
  r = await c.tool('throughline_next_step', {});
  assert.match(r.text, /^BUILD-1\.S2 \[todo\]/);
  assert.match(r.text, /\+\d+ -\d+ lines \(actual\)/, 'the logged note gives the real lines');
  r = await c.tool('throughline_set_step', { step: 'BUILD-1.S2', status: 'done', prompt: 'Final prompt.' });
  assert.match(r.text, /Every step of BUILD-1 is done/);
  const s2 = P.load(dir).tasks[0].subtasks[1];
  assert.equal(s2.prompt, 'Final prompt.');
  assert.equal(s2.promptBy, 'claude');
  r = await c.tool('throughline_read', {});
  assert.match(r.text, /steps 2\/2/);
});

test('steps: code anchors from the prompt, read from the working tree', async t => {
  const prompt = [
    'Goal: rename the arenas.',
    '- ThrashGame.Records.cs line 18: RecordLoadout uses the name. Lines 33 and 45 use the arena name.',
    '- ThrashGame.Mecha.cs lines 73-90: picks are keyed by name (ThrashGame.Profile.cs lines 29-33, read back at lines 63-66).',
    'Also see game.js:5 and MenuV3Pages.cs:317 and 322, Results.cs:142.',
    'No line here for README.md.',
  ].join('\n');
  const step = SUB.normalize([{ name: 'x', files: ['unity/ThrashGame.Records.cs'], prompt }])[0];
  const a = SUB.anchorsOf(step);
  const at = a.map(x => `${x.file}:${x.line}${x.end > x.line ? `-${x.end}` : ''}`);
  assert.deepEqual(at.slice(0, 6), [
    'unity/ThrashGame.Records.cs:18', 'unity/ThrashGame.Records.cs:33', 'unity/ThrashGame.Records.cs:45',
    'ThrashGame.Mecha.cs:73-90', 'ThrashGame.Profile.cs:29-33', 'ThrashGame.Profile.cs:63-66',
  ]);
  assert.equal(a[0].why, 'RecordLoadout uses the name');
  assert.equal(a.length, 8, 'at most eight places');
  assert.ok(a.every(x => x.guessed));
  // anchors given by Claude win over the prompt, and are cleaned
  const given = SUB.normalize([{ name: 'y', prompt, anchors: [{ file: 'src/a.cs', line: 4, end: 2, why: 'here' }, { file: '../x.cs', line: 1 }, { file: 'C:/x.cs', line: 1 }, { file: 'b.cs' }] }])[0];
  assert.deepEqual(SUB.anchorsOf(given), [{ file: 'src/a.cs', line: 4, end: 4, why: 'here' }]);

  const dir = repo('anchors');
  t.after(() => cleanup(dir));
  const svc = createService({ root: dir, settings: { mode: 'off' } });
  await svc.handle('plan.init', { title: 'Demo', days: 3 });
  const { id } = await svc.handle('task.upsert', { task: { cat: 'build', name: 'Land better', start: 1 } });
  await svc.handle('subtask.upsert', { taskId: id, step: { name: 'Change land()', files: ['game.js', 'new/thing.js'], prompt: 'In game.js line 5, land() returns 2. Also missing.cs line 3.' } });
  const r = await svc.handle('code.forStep', { taskId: id, stepId: 'S1' });
  assert.equal(r.anchors[0].path, 'game.js');
  assert.deepEqual(r.anchors[0].lines.map(l => l.n), [2, 3, 4, 5, 6, 7, 8]);
  assert.equal(r.anchors[0].lines[3].s, 'function land() {');
  assert.equal(r.anchors[1].missing, true);
  assert.deepEqual(r.files, [{ path: 'game.js', exists: true }, { path: 'new/thing.js', exists: false }]);
  // a file named only by its name is found in the repo
  await svc.handle('subtask.upsert', { taskId: id, step: { id: 'S1', name: 'Change land()', anchors: [{ file: 'README.md', line: 1, why: 'title' }] } });
  const r2 = await svc.handle('code.forStep', { taskId: id, stepId: 'S1' });
  assert.equal(r2.anchors[0].path, 'README.md');
  assert.equal(r2.anchors[0].lines[0].s, '# demo');
  await assert.rejects(svc.handle('subtask.upsert', { taskId: id, step: { id: 'S1', name: 'x', anchors: [{ file: '../../etc/passwd', line: 1 }] } }), /Not a project file path/);
});

test('make a plan: Claude\'s answer becomes a plan the board can trust', async t => {
  const C = require('../core/claude');
  const j = {
    title: 'HopUp to 2.0', tag: 'alarm', lede: 'Ship 2.0.',
    categories: [{ id: 'Build UI', name: 'Build the UI' }, { id: 'tests', name: 'Tests' }, { id: 'tests', name: 'dupe' }],
    milestones: [{ id: 'beta', name: 'Beta', day: 99, gate: true }, { id: '2.0', name: '2.0', day: 3 }],
    tasks: [
      { cat: 'build-ui', name: 'Make the alarm screen', start: 1, end: 2, feeds: 'beta', estimate: { lines: 120, hours: 2 }, after: [] },
      { cat: 'tests', name: 'Test the hops', start: 0, end: -5, feeds: 'nope', after: [1, 7, 2] },
      { cat: 'other', name: 'Core alarm works', status: 'done', start: 1 },
      { cat: 'tests', name: '' },
    ],
    waiting: ['Which sound?'], decisions: [{ label: 'Phone', value: 'iPhone only' }],
    analysis: [{ part: 'Alarm', where: 'index.html', state: 'works', note: '' }],
  };
  const p = P.normalize(C.shapePlan(j, { goal: 'Ship HopUp 2.0', days: 3, unit: 'Week', today: '2026-11-30' }));
  assert.deepEqual(p.categories.map(c => c.id), ['build-ui', 'tests']);
  assert.ok(p.categories.every(c => /^#[0-9A-F]{6}$/i.test(c.color)), 'colours are the board\'s own');
  assert.deepEqual(p.milestones.map(m => [m.id, m.day]), [['beta', 3], ['2-0', 3]]);
  assert.deepEqual(p.tasks.map(x => x.id), ['BUILDU-1', 'TESTS-1', 'BUILDU-2']);
  assert.equal(p.tasks[1].start, 1);
  assert.equal(p.tasks[1].end, 1);
  assert.equal(p.tasks[1].feeds, '2-0', 'an unknown release becomes the last one');
  assert.deepEqual(p.tasks[1].after, ['BUILDU-1']);
  assert.equal(p.tasks[2].status, 'done');
  assert.deepEqual(p.tasks[0].estimate, { lines: 120, hours: 2, by: 'claude', note: undefined });
  assert.equal(p.unit, 'Week');
  assert.deepEqual(p.steps.map(s => s.short), ['W1', 'W2', 'W3']);
  assert.equal(p.decisions[0].label, 'End goal');
  assert.equal(p.notes[0].table.rows[0][0], 'Alarm');
  assert.equal(p.goal, 'Ship HopUp 2.0');

  const dir = freshDir('makeplan');
  t.after(() => cleanup(dir));
  const svc = createService({ root: dir, settings: { mode: 'off' } });
  await assert.rejects(svc.handle('claude.makePlan', { goal: ' ', amount: 14 }), /end goal/);
  await assert.rejects(svc.handle('claude.makePlan', { goal: 'Ship', amount: 0 }), /1 to 365 days/);
  await assert.rejects(svc.handle('claude.makePlan', { goal: 'Ship', amount: 200, unit: 'Week' }), /1 to 104 weeks/);
  await assert.rejects(svc.handle('claude.makePlan', { goal: 'Ship', amount: 14 }), /Turned off/);
  await svc.handle('plan.init', { title: 'x' });
  await assert.rejects(svc.handle('claude.makePlan', { goal: 'Ship', amount: 14 }), /already has a plan/);
});

// a new board for the queue tests, with a stand-in for Claude that writes two steps a task (BUILD-2 fails). With
// hold, each task waits until the test calls go(), so a Stop lands while a task is in hand, however slow the machine.
async function queueBoard(t, name, { hold = false } = {}) {
  const C = require('../core/claude');
  const keep = { status: C.status, breakdownTask: C.breakdownTask }, calls = [], dir = freshDir(name);
  let go = () => {};
  const held = hold ? new Promise(r => { go = r; }) : null;
  t.after(() => { go(); Object.assign(C, keep); cleanup(dir); });
  C.status = () => ({ available: true, mode: 'cli', cli: 'stand-in' });
  C.breakdownTask = async ({ task }) => {
    calls.push(task.id);
    if (held) await held;
    if (task.id === 'BUILD-2') throw new Error('Claude stumbled');
    return { steps: [{ name: 'Do it', prompt: 'Do it.' }, { name: 'Check it', prompt: 'Check it.' }], note: 'Two steps.', cost: 0.5 };
  };
  const svc = createService({ root: dir, settings: { mode: 'off' } }); // the real Claude Code never starts
  await svc.handle('plan.init', { title: name, days: 5 });
  return { calls, dir, svc, go };
}
// waits for the queue to end, however slow the machine; a queue that never ends fails here, not in a later check
const idle = async svc => { for (let i = 0; (await svc.handle('auto.status')).running; i++) { assert.ok(i < 2000, 'the queue never ended'); await new Promise(r => setTimeout(r, 10)); } };

test('prompts are written only for the tasks chosen, in one background queue per board', async t => {
  const { calls, dir, svc } = await queueBoard(t, 'auto');
  await svc.handle('tasks.addMany', { tasks: [{ cat: 'build', name: 'One', start: 1 }, { cat: 'build', name: 'Two', start: 1 }, { cat: 'build', name: 'Three', start: 2 }, { cat: 'build', name: 'Later', start: 4 }, { cat: 'ship', name: 'Shipped', start: 1 }] });
  await svc.handle('task.status', { id: 'SHIP-1', status: 'done' });
  let st = await svc.handle('auto.status');
  assert.deepEqual(st.left, ['BUILD-1', 'BUILD-2', 'BUILD-3', 'BUILD-4'], 'the picker lists open tasks with no steps');
  assert.deepEqual(st.due, ['BUILD-1', 'BUILD-2', 'BUILD-3'], 'due now: they start by tomorrow');
  assert.equal(st.running, false);

  // no choice, no prompts
  await assert.rejects(svc.handle('auto.start'), /Choose the tasks/);
  await assert.rejects(svc.handle('auto.start', { ids: [] }), /Choose the tasks/);
  await assert.rejects(svc.handle('auto.start', { ids: ['SHIP-1', 'NOPE'] }), /nothing to write/, 'finished and unknown tasks are left out');
  assert.equal((await svc.handle('auto.status')).running, false);

  // another window (a live process) already runs the queue: this one joins it
  const lock = path.join(dir, '.throughline', 'autoplan.json');
  fs.writeFileSync(lock, JSON.stringify({ running: true, pid: process.ppid, startedAt: new Date().toISOString(), updatedAt: new Date().toISOString(), total: 3, queue: ['BUILD-2', 'BUILD-3'], current: ['BUILD-1'], done: [], failed: [], cost: 0 }));
  st = await svc.handle('auto.start', { ids: ['BUILD-1'] });
  assert.equal(st.running, true);
  assert.equal(st.joined, true, 'the picker says the ticked tasks were not added');
  assert.deepEqual(st.current, ['BUILD-1']);
  assert.deepEqual(calls, [], 'no second queue');
  fs.unlinkSync(lock);

  st = await svc.handle('auto.start', { ids: ['BUILD-4', 'BUILD-2', 'SHIP-1'] });
  assert.equal(st.running, true);
  assert.equal(st.total, 2);
  await idle(svc);
  st = await svc.handle('auto.status');
  assert.deepEqual(calls, ['BUILD-2', 'BUILD-4'], 'exactly the chosen open tasks, in plan order');
  assert.deepEqual(st.done.map(d => d.id), ['BUILD-4']);
  assert.deepEqual(st.failed.map(d => d.id), ['BUILD-2'], 'one failure does not stop the rest');
  assert.equal(st.cost, 0.5);
  assert.deepEqual(st.left, ['BUILD-1', 'BUILD-2', 'BUILD-3'], 'tasks not chosen get no steps');
  const plan = P.load(dir);
  assert.equal(plan.tasks.find(x => x.id === 'BUILD-4').subtasks.length, 2);
  assert.equal(plan.tasks.find(x => x.id === 'BUILD-1').subtasks, undefined);
  assert.equal(plan.autoSteps, undefined, 'the plan holds no switch that writes prompts later');
});

test('nothing restarts on load: an old plan with autoSteps on writes no prompts', async t => {
  const { calls, dir, svc } = await queueBoard(t, 'auto-old');
  const raw = JSON.parse(fs.readFileSync(P.planPath(dir), 'utf8'));
  raw.autoSteps = true;
  raw.tasks = [{ id: 'BUILD-1', cat: 'build', name: 'Due', start: 1 }];
  fs.writeFileSync(P.planPath(dir), JSON.stringify(raw));
  assert.equal((await svc.handle('state')).plan.autoSteps, undefined, 'the old flag is dropped when the plan is read');
  const a = await svc.handle('auto.status');
  assert.equal(a.running, false);
  assert.equal(a.on, undefined);
  await new Promise(r => setTimeout(r, 40));
  assert.deepEqual(calls, []);
  await svc.handle('status.update', { latest: 'saved' });
  assert.equal(JSON.parse(fs.readFileSync(P.planPath(dir), 'utf8')).autoSteps, undefined, 'and gone from the file at the next save');
});

test('a Stop from another window ends the queue after the task in hand', async t => {
  const { calls, dir, svc, go } = await queueBoard(t, 'auto-stop', { hold: true });
  await svc.handle('tasks.addMany', { tasks: ['One', 'Two', 'Three', 'Four'].map(name => ({ cat: 'build', name, start: 1 })) });
  await svc.handle('auto.start', { ids: ['BUILD-1', 'BUILD-3', 'BUILD-4'] });
  const lock = path.join(dir, '.throughline', 'autoplan.json'), read = () => JSON.parse(fs.readFileSync(lock, 'utf8'));
  await createService({ root: dir, settings: { mode: 'off' } }).handle('auto.stop'); // the other window
  assert.deepEqual([read().running, read().stopAsked], [true, true], 'still running while it finishes its task, so a Start elsewhere joins it');
  fs.writeFileSync(lock, JSON.stringify({ ...read(), stopAsked: undefined })); // a save of the queue landed just after the Stop
  go();
  await idle(svc);
  const st = await svc.handle('auto.status');
  assert.deepEqual(calls, ['BUILD-1']);
  assert.equal(st.stopped, true);
  assert.deepEqual(st.queue, ['BUILD-3', 'BUILD-4'], 'the rest stays unwritten');
  assert.equal(fs.existsSync(path.join(dir, '.throughline', 'autoplan.stop')), false, 'the Stop is used up');
});

test('drafted steps can be kept as the task\'s own', async t => {
  const dir = freshDir('keep');
  t.after(() => cleanup(dir));
  const svc = createService({ root: dir, settings: { mode: 'off' } });
  await svc.handle('plan.init', { title: 'K', days: 3 });
  const { id } = await svc.handle('task.upsert', { task: { cat: 'build', name: 'Title screen', start: 1 } });
  await svc.handle('subtask.keepDrafts', { taskId: id, steps: [
    { id: 'D1', name: 'Logged change one', status: 'done', files: ['ui/title.js'], lang: 'JavaScript', prompt: 'What changed: a title.', actual: { added: 40, removed: 2 } },
    { id: 'D2', name: 'Finish it', status: 'active', est: { added: 20, removed: 0 }, checks: ['It shows'] },
  ] });
  const s = P.load(dir).tasks[0].subtasks;
  assert.deepEqual(s.map(x => [x.id, x.status, x.promptBy]), [['S1', 'done', 'board'], ['S2', 'active', 'board']]);
  assert.deepEqual(s[0].actual, { added: 40, removed: 2 });
  assert.deepEqual(s[1].est, { added: 20, removed: 0 });
  assert.equal(SUB.ready(s).id, 'S2');
  await assert.rejects(svc.handle('subtask.keepDrafts', { taskId: id, steps: [{ name: 'x' }] }), /already has steps/);
  await assert.rejects(svc.handle('subtask.keepDrafts', { taskId: id, steps: [] }), /No steps/);
  const st = await svc.handle('auto.status');
  assert.deepEqual(st.left, [], 'a task with kept steps is not queued for Claude');
});

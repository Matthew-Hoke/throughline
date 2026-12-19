'use strict';
// The board's own scripts (ui/*.js) drawn in a small fake DOM against the real service: the project map panel
// and the prompt picker, and that no prompt is written until tasks are ticked.
const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('vm');
const fs = require('fs');
const path = require('path');
const C = require('../core/claude');
const P = require('../core/plan');
const { createService } = require('../core/service');
const { freshDir, cleanup } = require('./helpers');

// an element that keeps its HTML and listeners; a query gives one stand-in element per selector
class El {
  constructor() { Object.assign(this, { innerHTML: '', textContent: '', children: [], dataset: {}, listeners: {}, sub: new Map(), style: { setProperty() {} }, classList: { toggle() {}, add() {}, remove() {}, contains: () => false } }); }
  querySelector(s) { if (!this.sub.has(s)) this.sub.set(s, new El()); return this.sub.get(s); }
  querySelectorAll() { return []; }
  addEventListener(type, f) { (this.listeners[type] = this.listeners[type] || []).push(f); }
  close() { (this.listeners.close || []).forEach(f => f()); }
  appendChild(c) { return c; } closest() { return null; } matches() { return false; }
  showModal() {} remove() {} focus() {} scrollIntoView() {} setAttribute() {} removeAttribute() {} insertAdjacentHTML() {}
}
// the board in a vm, as the desktop app runs it; every request is kept in calls
function board(svc) {
  const ids = { app: new El(), bar: new El(), toast: new El(), dialogs: new El(), 'flow-view': new El() }, made = [], calls = [];
  const doc = Object.assign(new El(), { body: new El(), documentElement: new El(), getElementById: id => ids[id] || null, createElement: () => { made.push(new El()); return made.at(-1); } });
  doc.querySelector = s => ids[s.slice(1)] || El.prototype.querySelector.call(doc, s);
  const later = f => (fn, ms) => { const h = f(fn, ms); h.unref(); return h; };
  const win = vm.createContext({
    document: doc, console, setTimeout: later(setTimeout), clearTimeout, setInterval: later(setInterval), clearInterval, performance,
    localStorage: { getItem: () => null, setItem() {} }, matchMedia: () => ({ matches: true }), requestAnimationFrame() {}, addEventListener() {}, CSS: { escape: s => s },
    throughlineHost: { onEvent() {}, request: (m, p) => { calls.push([m, p]); return svc.handle(m, p).then(result => ({ result }), e => ({ error: { message: e.message } })); } },
  });
  win.window = win;
  for (const f of ['icons.js', 'pets.js', 'steps.js', 'flow.js', 'app.js']) vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'ui', f), 'utf8'), win, { filename: f });
  const fire = (type, e) => Promise.all((doc.listeners[type] || []).map(f => f({ preventDefault() {}, ...e })));
  return {
    calls, dialog: () => made.at(-1), chip: () => ids['flow-view'].querySelector('.fl-auto').innerHTML,
    panel: () => (ids.app.innerHTML.match(/<section id="project-map"[\s\S]*?<\/section>/) || [''])[0],
    click: (act, id) => { const el = Object.assign(new El(), { dataset: { act, id } }); el.closest = s => (s === '[data-act]' ? el : null); return fire('click', { target: el }); },
  };
}
const until = async (ok, what) => { for (let i = 0; !(await ok()); i++) { assert.ok(i < 2000, `timed out waiting for ${what}`); await new Promise(r => setTimeout(r, 10)); } };

test('the board draws the project map and the prompt picker, and writes prompts only for ticked tasks', async t => {
  const keep = { status: C.status, breakdownTask: C.breakdownTask, checkFit: C.checkFit }, written = [], dir = freshDir('board-ui');
  // mode off: if a stand-in were ever missed, the real Claude Code still refuses to start
  const svc = createService({ root: dir, settings: { mode: 'off' } }), idle = () => until(async () => !(await svc.handle('auto.status')).running, 'the queue to end');
  // the stand-in holds each task until go(), so the Stop below lands while BUILD-1 is in hand, however slow the machine
  let go;
  const held = new Promise(r => { go = r; });
  t.after(async () => { go(); await idle(); Object.assign(C, keep); cleanup(dir); });
  C.status = () => ({ available: true, mode: 'cli', cli: 'stand-in' });
  C.breakdownTask = async ({ task }) => { written.push(task.id); await held; return { steps: [{ name: 'Do it', prompt: 'Do it.' }], note: '', cost: 1 }; };
  for (const [f, text] of Object.entries({ 'apps/web/package.json': '{"dependencies":{"react":"^19"}}', 'apps/web/src/App.tsx': '', 'apps/game/project.godot': '', 'apps/game/player.gd': '', 'apps/game/scenes/main.tscn': '' })) {
    fs.mkdirSync(path.join(dir, path.dirname(f)), { recursive: true }); fs.writeFileSync(path.join(dir, f), text);
  }
  await svc.handle('plan.init', { title: 'Notes on a game and its backend' });
  await svc.handle('tasks.addMany', { tasks: [{ cat: 'build', name: 'Now', start: 1 }, { cat: 'build', name: 'Later', start: 5 }] });
  const b = board(svc);
  await until(() => /data-act="auto-pick"/.test(b.chip()), 'the Flow view\'s prompt button');
  let html = b.panel();
  assert.match(html, /<h2>Game \+ Web front end<\/h2>/);
  assert.doesNotMatch(html, /How this kind differs/, 'a monorepo has no one kind to describe');
  assert.match(html, /data-act="map-scan"[\s\S]*data-act="map-type"[\s\S]*data-act="map-fit"/);
  assert.doesNotMatch(html, /Advice|The goal reads as/, 'facts only: no verdict from word lists');
  assert.match(html, /data-act="map-tasks" title="Adds: Move shared code into packages\/"/, 'one task for the one missing part');
  assert.deepEqual(b.calls.filter(([m]) => m === 'auto.start'), [], 'loading the board writes no prompts');
  // Check fit with Claude: its note shows in the panel; with no tasks proposed nothing else changes
  // a plan with no goal in the owner's words asks for one first (a dialog); with one, the check runs
  C.checkFit = async () => ({ tasks: [], note: 'The structure fits a game <with> a web part.', cost: 0.3 });
  await svc.handle('status.update', { goal: 'A game with a small web backend for scores' });
  await b.click('map-scan'); // redraws the panel
  assert.match(b.panel(), /End goal<\/span> A game with a small web backend for scores/, 'the goal judged is shown on the map');
  await b.click('map-fit');
  assert.match(b.panel(), /Claude's fit check · [^<]+<\/span><p>The structure fits a game &lt;with&gt; a web part\./);
  assert.equal(P.load(dir).tasks.length, 2, 'nothing added by the check itself');

  // the picker lists open tasks with no steps, marks the one due now, and starts with its button off
  await b.click('auto-pick');
  const d = b.dialog();
  assert.match(d.innerHTML, /Due now \(1\)[\s\S]*value="BUILD-1" data-due="1"[\s\S]*value="BUILD-2">/);
  assert.deepEqual([d.querySelector('[data-go]').disabled, d.querySelector('[data-count]').textContent], [true, 'None ticked']);
  const form = d.querySelector('form');
  form.querySelectorAll = s => (s === 'input[name="pick"]:checked' ? [{ value: 'BUILD-1' }, { value: 'BUILD-2' }] : []);
  await Promise.all(form.listeners.submit.map(f => f({ preventDefault() {}, submitter: { value: 'go' } })));
  assert.deepEqual(b.calls.filter(([m]) => m === 'auto.start').map(([, p]) => [...p.ids]), [['BUILD-1', 'BUILD-2']], 'exactly the ticked ids');
  // Stop while the first task is written: the chip says so, and the second task is never written
  await b.click('auto-stop');
  assert.match(b.chip(), /Stopping after this task 0\/2<\/b> · now BUILD-1<\/span>$/, 'and no Stop button');
  go();
  await idle();
  assert.deepEqual(written, ['BUILD-1']);
  assert.equal(P.load(dir).tasks.find(x => x.id === 'BUILD-2').subtasks, undefined);
});

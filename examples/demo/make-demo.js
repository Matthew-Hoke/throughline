#!/usr/bin/env node
'use strict';
// Builds a made-up demo project with a Throughline board, to try the board
// (and to take the README's screenshots) without a project of your own.
//
//   node examples/demo/make-demo.js [folder]        (default: test/.tmp/demo-project)
//   npm run app -- --project test/.tmp/demo-project
//
// "Pocket Pantry" is a tiny web app for tracking what is in the kitchen. The
// script writes its files in five git commits, links each commit to the board
// as a change note, and leaves one task half done with its steps, so every
// view has something in it. Re-running it deletes the folder and starts over.

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const P = require('../../core/plan');
const { createService } = require('../../core/service');

const ROOT = path.resolve(process.argv[2] || path.join(__dirname, '..', '..', 'test', '.tmp', 'demo-project'));
const DAY = 24 * 3600 * 1000;
const TODAY = 6; // the board's "today": day 6 of 10
const dayDate = d => new Date(Date.now() - (TODAY - d) * DAY);
const ymd = d => dayDate(d).toISOString().slice(0, 10);

if (fs.existsSync(ROOT)) {
  if (!fs.existsSync(path.join(ROOT, '.throughline', 'plan.json')) && fs.readdirSync(ROOT).length) {
    console.error(`${ROOT} is not empty and is not a demo project. Pick another folder.`);
    process.exit(1);
  }
  fs.rmSync(ROOT, { recursive: true, force: true });
}
fs.mkdirSync(ROOT, { recursive: true });

const write = (file, text) => {
  const full = path.join(ROOT, file);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, text.replace(/^\n/, ''), 'utf8');
};
// a fixed, made-up author, so the demo repo carries nobody's name
const git = (args, day) => execFileSync('git', ['-c', 'core.autocrlf=false', ...args], {
  cwd: ROOT, encoding: 'utf8',
  env: {
    ...process.env, GIT_AUTHOR_NAME: 'Demo', GIT_AUTHOR_EMAIL: 'demo@example.com', GIT_COMMITTER_NAME: 'Demo',
    GIT_COMMITTER_EMAIL: 'demo@example.com', ...(day ? { GIT_AUTHOR_DATE: dayDate(day).toISOString(), GIT_COMMITTER_DATE: dayDate(day).toISOString() } : {}),
  },
}).trim();
const commit = (msg, day) => { git(['add', '-A']); git(['commit', '-q', '-m', msg], day); return git(['rev-parse', '--short', 'HEAD']); };
const lineOf = (file, text) => fs.readFileSync(path.join(ROOT, file), 'utf8').split('\n').findIndex(l => l.includes(text)) + 1;

// ------------------------------------------------------------------ the code, commit by commit
git(['init', '-q', '-b', 'main']);
write('.gitignore', '.throughline/autoplan.json\n.throughline/results.jsonl\n');

write('README.md', `
# Pocket Pantry

What is in the kitchen, and what runs out or goes off soon. Open index.html in a browser; everything stays in the browser's storage.
`);
write('index.html', `
<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Pocket Pantry</title>
  <link rel="stylesheet" href="style.css">
</head>
<body>
  <header><h1>Pocket Pantry</h1></header>
  <form id="add">
    <input name="name" placeholder="Item" required>
    <input name="qty" type="number" min="0" value="1">
    <button>Add</button>
  </form>
  <ul id="items"></ul>
  <script type="module" src="app.js"></script>
</body>
</html>
`);
write('style.css', `
body { font: 16px/1.4 system-ui, sans-serif; margin: 0 auto; max-width: 560px; padding: 16px; color: #1d2433; }
header h1 { font-size: 22px; margin: 0 0 12px; }
form { display: flex; gap: 8px; margin-bottom: 16px; }
input { padding: 8px; border: 1px solid #c9d1de; border-radius: 6px; }
button { padding: 8px 14px; border: 0; border-radius: 6px; background: #2f6fed; color: #fff; }
li { display: flex; justify-content: space-between; padding: 8px 0; border-bottom: 1px solid #e6eaf0; }
`);
write('store.js', `
// The pantry lives in localStorage under one key.
const KEY = 'pocket-pantry';

export function load() {
  try { return JSON.parse(localStorage.getItem(KEY)) || []; } catch { return []; }
}

export function save(items) {
  localStorage.setItem(KEY, JSON.stringify(items));
}

export function add(items, name, qty) {
  return [...items, { id: Date.now(), name: name.trim(), qty: Number(qty) || 1 }];
}

export function remove(items, id) {
  return items.filter(i => i.id !== id);
}
`);
write('app.js', `
import { load, save, add, remove } from './store.js';

let items = load();
const list = document.querySelector('#items');

function render() {
  list.innerHTML = '';
  for (const item of items) {
    const li = document.createElement('li');
    li.textContent = \`\${item.name} × \${item.qty}\`;
    const del = document.createElement('button');
    del.textContent = 'Remove';
    del.onclick = () => { items = remove(items, item.id); save(items); render(); };
    li.append(del);
    list.append(li);
  }
}

document.querySelector('#add').onsubmit = e => {
  e.preventDefault();
  const f = new FormData(e.target);
  items = add(items, f.get('name'), f.get('qty'));
  save(items);
  e.target.reset();
  render();
};

render();
`);
const c1 = commit('Pantry list that keeps its items', 1);

// expiry dates
write('store.js', fs.readFileSync(path.join(ROOT, 'store.js'), 'utf8')
  .replace("export function add(items, name, qty) {\n  return [...items, { id: Date.now(), name: name.trim(), qty: Number(qty) || 1 }];",
    "export function add(items, name, qty, expires = '') {\n  return [...items, { id: Date.now(), name: name.trim(), qty: Number(qty) || 1, expires }];")
  + `
// Whole days until an item expires (negative once it has), or null without a date.
export function daysLeft(item, now = new Date()) {
  if (!item.expires) return null;
  const end = new Date(item.expires + 'T00:00:00');
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  return Math.round((end - start) / 86400000);
}
`);
write('index.html', fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8')
  .replace('    <input name="qty" type="number" min="0" value="1">\n', '    <input name="qty" type="number" min="0" value="1">\n    <input name="expires" type="date">\n'));
write('app.js', fs.readFileSync(path.join(ROOT, 'app.js'), 'utf8')
  .replace("import { load, save, add, remove } from './store.js';", "import { load, save, add, remove, daysLeft } from './store.js';")
  .replace("    li.textContent = `${item.name} × ${item.qty}`;\n",
    "    li.textContent = `${item.name} × ${item.qty}`;\n    const left = daysLeft(item);\n    if (left !== null && left <= 3) {\n      const badge = document.createElement('span');\n      badge.className = left < 0 ? 'badge gone' : 'badge soon';\n      badge.textContent = left < 0 ? 'expired' : `${left}d left`;\n      li.append(badge);\n    }\n")
  .replace("items = add(items, f.get('name'), f.get('qty'));", "items = add(items, f.get('name'), f.get('qty'), f.get('expires'));"));
write('style.css', fs.readFileSync(path.join(ROOT, 'style.css'), 'utf8') + `.badge { margin-left: 8px; padding: 2px 8px; border-radius: 10px; font-size: 12px; }
.badge.soon { background: #fff1c2; color: #6b4e00; }
.badge.gone { background: #ffd9de; color: #8a1023; }
`);
const c2 = commit('Expiry dates with a soon-to-expire badge', 2);

// tests for the store
write('package.json', `
{
  "name": "pocket-pantry",
  "private": true,
  "type": "module",
  "scripts": { "test": "node --test" }
}
`);
write('test/store.test.js', `
import test from 'node:test';
import assert from 'node:assert/strict';
import { add, remove, daysLeft } from '../store.js';

test('add trims the name and keeps the quantity', () => {
  const [item] = add([], '  Rice ', '2');
  assert.equal(item.name, 'Rice');
  assert.equal(item.qty, 2);
});

test('remove drops only that item', () => {
  const items = [{ id: 1, name: 'A' }, { id: 2, name: 'B' }];
  assert.deepEqual(remove(items, 1).map(i => i.name), ['B']);
});

test('daysLeft counts whole days and is null without a date', () => {
  const now = new Date(2026, 0, 10, 15, 0);
  assert.equal(daysLeft({ expires: '2026-01-12' }, now), 2);
  assert.equal(daysLeft({ expires: '2026-01-09' }, now), -1);
  assert.equal(daysLeft({}, now), null);
});
`);
const c3 = commit('Tests for the store', 3);

// search and shelves
write('index.html', fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8')
  .replace('  <ul id="items"></ul>\n', '  <input id="search" type="search" placeholder="Search the pantry">\n  <ul id="items"></ul>\n'));
write('app.js', fs.readFileSync(path.join(ROOT, 'app.js'), 'utf8')
  .replace("const list = document.querySelector('#items');\n", "const list = document.querySelector('#items');\nconst search = document.querySelector('#search');\n")
  .replace("  for (const item of items) {\n", "  const q = search.value.trim().toLowerCase();\n  for (const item of items.filter(i => !q || i.name.toLowerCase().includes(q))) {\n")
  .replace('\nrender();\n', '\nsearch.oninput = render;\n\nrender();\n'));
write('style.css', fs.readFileSync(path.join(ROOT, 'style.css'), 'utf8') + '#search { width: 100%; box-sizing: border-box; margin-bottom: 8px; }\n');
const c4 = commit('Search the pantry as you type', 4);

// shopping list
write('shopping.js', `
// Items that ran out (quantity 0) or expired make the shopping list.
import { daysLeft } from './store.js';

export function shoppingList(items, now = new Date()) {
  return items
    .filter(i => i.qty === 0 || (daysLeft(i, now) ?? 1) < 0)
    .map(i => i.name)
    .sort((a, b) => a.localeCompare(b));
}
`);
write('index.html', fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8')
  .replace('  <ul id="items"></ul>\n', '  <ul id="items"></ul>\n  <h2>To buy</h2>\n  <ul id="shopping"></ul>\n'));
write('app.js', fs.readFileSync(path.join(ROOT, 'app.js'), 'utf8')
  .replace("import { load, save, add, remove, daysLeft } from './store.js';", "import { load, save, add, remove, daysLeft } from './store.js';\nimport { shoppingList } from './shopping.js';")
  .replace("    list.append(li);\n  }\n}\n", "    list.append(li);\n  }\n  document.querySelector('#shopping').innerHTML = shoppingList(items).map(n => `<li>${n}</li>`).join('');\n}\n"));
const c5 = commit('Shopping list from empty and expired items', 5);

// today's work, not committed yet: undo a delete (steps 1 and 2 of FIX-1)
write('store.js', fs.readFileSync(path.join(ROOT, 'store.js'), 'utf8')
  .replace("export function remove(items, id) {\n  return items.filter(i => i.id !== id);\n}\n",
    "// The last removed item and where it was, so it can be put back.\nexport let lastRemoved = null;\n\nexport function remove(items, id) {\n  const at = items.findIndex(i => i.id === id);\n  if (at >= 0) lastRemoved = { item: items[at], at };\n  return items.filter(i => i.id !== id);\n}\n\nexport function forgetRemoved() {\n  lastRemoved = null;\n}\n"));
write('index.html', fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8')
  .replace('  <script type="module"', '  <div id="undo" hidden>Item removed. <button id="undo-btn">Undo</button></div>\n  <script type="module"'));
write('app.js', fs.readFileSync(path.join(ROOT, 'app.js'), 'utf8')
  .replace("    del.onclick = () => { items = remove(items, item.id); save(items); render(); };\n",
    "    del.onclick = () => { items = remove(items, item.id); save(items); render(); showUndo(); };\n")
  .replace('\nsearch.oninput = render;\n', "\nfunction showUndo() {\n  document.querySelector('#undo').hidden = false;\n}\n\nsearch.oninput = render;\n"));

// ------------------------------------------------------------------ the plan
const categories = [
  { id: 'plan', prefix: 'DES', name: 'Design', color: '#7B61FF', blurb: 'What to build and how it should look' },
  { id: 'build', prefix: 'BUILD', name: 'Build', color: '#2FBF71', blurb: 'The features themselves' },
  { id: 'fix', prefix: 'FIX', name: 'Fix & polish', color: '#FF5C7A', blurb: 'Bugs, feel and finish' },
  { id: 'ship', prefix: 'SHIP', name: 'Test & release', color: '#E6A23C', blurb: 'Checks, packaging and getting it to people' },
];
const milestones = [
  { id: 'beta', name: 'Friends beta', when: 'end of day 6', day: 6, gate: true },
  { id: 'v1', name: 'Version 1.0', when: 'end of day 10', day: 10, gate: false },
];
const T = (id, cat, start, end, name, short, status, detail, doneWhen, lines, hours, extra = {}) => ({
  id, cat, start, end, name, short, status, detail, doneWhen, feeds: end <= 6 ? 'beta' : 'v1',
  estimate: { lines, hours, by: 'owner' }, ...extra,
});
const tasks = [
  T('DES-1', 'plan', 1, 1, 'Screens and the add flow', 'Screens', 'done', 'One list, one add form, nothing hidden behind menus.', 'Sketch agreed'),
  T('BUILD-1', 'build', 1, 1, 'Pantry list that keeps its items', 'List', 'done', 'Add, show and remove items; they survive a reload.', 'Items survive a reload', 90, 2),
  T('BUILD-2', 'build', 2, 2, 'Expiry dates and the soon badge', 'Expiry', 'done', 'A date on each item; a badge three days before it goes off.', 'Badge shows 3 days ahead', 30, 1, { after: ['BUILD-1'] }),
  T('SHIP-1', 'ship', 3, 3, 'Tests for the store', 'Tests', 'done', 'add, remove and daysLeft each have a test.', 'npm test passes', 25, 0.5, { after: ['BUILD-2'] }),
  T('BUILD-3', 'build', 4, 4, 'Search as you type', 'Search', 'done', 'Filter the list by name while typing.', 'Typing filters at once', 10, 0.5),
  T('BUILD-4', 'build', 5, 5, 'Shopping list from empty and expired items', 'Shopping', 'done', 'Anything at zero or past its date goes on the list.', 'List updates on every change', 15, 1, { after: ['BUILD-2'] }),
  T('FIX-1', 'fix', 6, 6, 'Undo a delete', 'Undo', 'active', 'Removing an item by mistake loses it. Show an Undo bar that puts it back where it was.', 'Undo restores the item in its place, and the tests cover it', 45, 1.5),
  T('SHIP-2', 'ship', 6, 6, 'Friends beta build', 'Beta', 'todo', 'A link friends can open on their phones.', 'Three friends have it open', 10, 1, { after: ['FIX-1'] }),
  T('DES-2', 'plan', 7, 7, 'Dark theme', 'Dark', 'todo', 'Follows the phone setting.', 'Readable in both themes', 30, 1),
  T('FIX-2', 'fix', 7, 7, 'Date input on phones', 'Dates', 'todo', 'Some phones show an empty date box.', 'Works on two phones', 20, 1),
  T('BUILD-5', 'build', 8, 9, 'Export and import the pantry', 'Export', 'todo', 'A JSON file to move the pantry to another phone.', 'Round trip keeps every item', 60, 2, { after: ['SHIP-2'] }),
  T('SHIP-3', 'ship', 9, 9, 'Works offline once installed', 'Offline', 'todo', 'A service worker and a manifest.', 'Opens with the network off', 50, 2),
  T('SHIP-4', 'ship', 10, 10, 'Release 1.0', '1.0', 'todo', 'Notes, a tag and the link.', 'Tagged and shared', 15, 0.5, { after: ['BUILD-5', 'SHIP-3'] }),
];
const fix1 = tasks.find(t => t.id === 'FIX-1');
const step = (id, status, name, files, added, removed, prompt, anchors, checks, extra = {}) => ({
  id, status, name, files, est: { added, removed }, prompt, anchors, checks, agent: 'Claude Code', ...extra,
});
fix1.stepsGoal = 'Undo restores the item in its place, and the tests cover it';
fix1.subtasks = [
  step('S1', 'done', 'Keep the last removed item and its place', ['store.js'], 12, 1,
    'Goal: store.js remembers the last removed item and the index it had, so it can be put back in place.\n\nIn remove(), find the index before filtering and keep { item, at } in an exported lastRemoved. Add forgetRemoved() that clears it. Do not change add(), load() or save().\n\nCheck: npm test still passes.',
    [{ file: 'store.js', line: lineOf('store.js', 'export function remove'), end: lineOf('store.js', 'export function remove') + 4, why: 'remove() is where the item and its index are known' }],
    ['lastRemoved holds the item and its index after remove()', 'npm test passes'],
    { actual: { added: 12, removed: 1 }, result: { text: 'lastRemoved and forgetRemoved() are in store.js; the three store tests still pass.', met: true, by: 'claude' }, doneBy: 'claude' }),
  step('S2', 'done', 'Show an Undo bar after a delete', ['index.html', 'app.js'], 6, 1,
    'Goal: after Remove, a bar "Item removed. Undo" appears under the list.\n\nAdd a hidden #undo element with a button #undo-btn to index.html, and showUndo() in app.js, called from the Remove handler after render(). The button does nothing yet; step 3 wires it.\n\nCheck: removing an item shows the bar.',
    [{ file: 'app.js', line: lineOf('app.js', 'del.onclick'), end: lineOf('app.js', 'del.onclick'), why: 'the Remove handler calls showUndo()' }],
    ['The bar appears after Remove'],
    { actual: { added: 6, removed: 1 }, result: { text: 'The bar shows after Remove; the button is not wired yet (step 3).', met: true, by: 'claude' }, doneBy: 'claude' }),
  step('S3', 'active', 'Undo puts the item back where it was', ['app.js', 'store.js'], 12, 0,
    'Goal: the Undo button puts lastRemoved back at its old index, saves, renders and hides the bar.\n\nAdd restore(items) to store.js that inserts lastRemoved.item at lastRemoved.at (or at the end if the list is now shorter) and clears it. Wire #undo-btn in app.js to it. Nothing happens if lastRemoved is null.\n\nCheck: remove the second of three items, press Undo, and it is second again after a reload.',
    [{ file: 'app.js', line: lineOf('app.js', 'function showUndo'), end: lineOf('app.js', 'function showUndo') + 2, why: 'the bar the button sits in' },
      { file: 'store.js', line: lineOf('store.js', 'export function forgetRemoved'), end: lineOf('store.js', 'export function forgetRemoved') + 2, why: 'restore() goes beside forgetRemoved()' }],
    ['The item is back at its old index', 'It is still there after a reload'], { after: ['S1', 'S2'] }),
  step('S4', 'todo', 'Tests for remove and restore', ['test/store.test.js'], 18, 0,
    'Goal: test/store.test.js covers remove() keeping lastRemoved and restore() putting the item back at its index, including when the list got shorter in between.\n\nUse plain items like the existing tests do. Do not touch the app code in this step.\n\nCheck: npm test passes with the new tests.',
    [{ file: 'test/store.test.js', line: lineOf('test/store.test.js', 'remove drops only that item'), end: lineOf('test/store.test.js', 'remove drops only that item') + 3, why: 'the remove() test to extend' }],
    ['Both new tests pass', 'No test of the app code changes'], { after: ['S3'], verify: 'npm test' }),
  step('S5', 'todo', 'The bar hides after 6 seconds or on the next change', ['app.js', 'style.css'], 10, 1,
    'Goal: the Undo bar hides itself after 6 seconds, or as soon as something else is added or removed, and forgetRemoved() is called then.\n\nOne timer at a time: a second Remove restarts it. Style the bar to match the badges in style.css.\n\nCheck: the bar is gone after 6 seconds and after adding an item.',
    [{ file: 'style.css', line: lineOf('style.css', '.badge {'), end: lineOf('style.css', '.badge.gone'), why: 'the badge colours to match' }],
    ['The bar hides after 6 seconds', 'Adding an item hides it'], { after: ['S3'] }),
];

const plan = P.normalize({
  rev: 0,
  title: 'Pocket Pantry: first release',
  tag: 'v0.5',
  lede: 'A small offline web app for what is in the kitchen: quantities, expiry dates and a shopping list. A made-up demo for Throughline.',
  days: 10, today: TODAY, dayState: 'active', updated: ymd(TODAY),
  latest: 'Day 6: the shopping list is in. Undo a delete is half done (two of five steps), then the friends beta goes out.',
  waiting: ['Pick three friends for the beta.', 'Decide whether 1.0 needs barcode scanning.'],
  decisions: [
    { label: 'Storage', value: 'In the browser only', note: 'No account and no server for 1.0' },
    { label: 'Phones first', value: 'Yes', note: 'Every screen is checked on a phone' },
  ],
  categories, milestones, tasks, changes: [],
  notes: [{
    id: 'asks', eyebrow: 'From the first testers', title: 'What people asked for',
    text: 'Collected on day 4, before the shopping list was built.',
    table: { head: ['Ask', 'How often', 'Where it went'], rows: [
      ['Undo after deleting by mistake', '4 of 5', 'FIX-1'], ['A shopping list', '3 of 5', 'BUILD-4 (done)'],
      ['Move the pantry to a new phone', '2 of 5', 'BUILD-5'], ['Dark theme', '2 of 5', 'DES-2'], ['Barcode scanning', '1 of 5', 'Not planned yet'],
    ] },
  }],
});
P.save(ROOT, plan);

(async () => {
  const svc = createService({ root: ROOT, settings: { mode: 'off' } });
  const log = [
    [c1, ['BUILD-1'], 'A list with an add form; items are kept in localStorage and survive a reload.', 'The smallest thing worth opening on a phone.'],
    [c2, ['BUILD-2'], 'Each item can have an expiry date; three days before it a yellow badge shows, red once it has passed.', 'Food going off unseen was the main reason to make the app.'],
    [c3, ['SHIP-1'], 'node --test covers add(), remove() and daysLeft(), including the day an item expires.', 'daysLeft() is easy to get off by one around midnight.'],
    [c4, ['BUILD-3'], 'A search box filters the list by name while typing.', 'Lists past 30 items were hard to scan on a phone.'],
    [c5, ['BUILD-4'], 'shopping.js lists items at zero or past their date, sorted by name, under "To buy".', 'Testers wrote the shopping list by hand from the badges.'],
  ];
  const dated = {}; // change id -> the day its work was done (a note is dated when it is logged)
  for (const [i, [sha, taskIds, what, why]] of log.entries()) dated[(await svc.handle('change.logCommit', { sha, what, why, tasks: taskIds, by: 'owner' })).id] = i + 1;
  dated[(await svc.handle('change.logWorking', {
    title: 'Undo a delete: remember the item, show the bar', tasks: ['FIX-1'], steps: ['FIX-1.S1', 'FIX-1.S2'], by: 'claude',
    paths: ['store.js', 'index.html', 'app.js'],
    what: 'store.js keeps the last removed item and its index; a hidden Undo bar shows after Remove.',
    why: 'Steps 1 and 2 of FIX-1. The button is wired in step 3.',
  })).id] = TODAY;
  // finished tasks and change notes get the day they were done
  P.mutate(ROOT, p => {
    for (const c of p.changes) if (dated[c.id]) c.date = ymd(dated[c.id]);
    for (const t of p.tasks) if (t.status === 'done') { t.startedAt = dayDate(t.start).toISOString(); t.doneAt = dayDate(t.end).toISOString(); }
    p.tasks.find(t => t.id === 'FIX-1').startedAt = dayDate(TODAY).toISOString();
  });
  await svc.handle('worker.join', { id: 'demo-window', name: 'Claude Code', taskId: 'FIX-1' });
  const st = P.stats(P.load(ROOT));
  console.log(`Demo board: ${st.total} tasks (${st.done} done), ${st.changes} change notes -> ${ROOT}`);
  console.log(`Open it: npm run app -- --project "${ROOT}"`);
})().catch(e => { console.error(e); process.exit(1); });

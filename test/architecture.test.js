'use strict';
// The project map (core/architecture.js): the kind of project read from files and manifests, the fit against
// the proven layout for it, and the board requests. Facts only: whether the goal fits is Claude's call.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
// a stand-in for Claude Code that keeps what it was asked; set before the core loads, since core/claude.js keeps
// its own spawn. Anything else (git, the MCP server) runs for real.
const cp = require('child_process'), { EventEmitter } = require('events'), realSpawn = cp.spawn;
const claude = { prompt: '', answer: {} };
cp.spawn = (cmd, args, opts) => {
  if (!(args || []).includes('--output-format')) return realSpawn(cmd, args, opts);
  const ch = new EventEmitter(); ch.stdout = new EventEmitter(); ch.stderr = new EventEmitter(); ch.kill = () => {};
  ch.stdin = { end: p => { claude.prompt = String(p); setImmediate(() => { ch.stdout.emit('data', JSON.stringify({ result: JSON.stringify(claude.answer), total_cost_usd: 0.4 })); ch.emit('close', 0); }); } };
  return ch;
};
const AR = require('../core/architecture');
const P = require('../core/plan');
const { createService } = require('../core/service');
const { freshDir, repo, git, cleanup } = require('./helpers');

// files from { 'path/file': text } in a folder; a folder name ending in / is made empty
function put(dir, files) {
  for (const [f, text] of Object.entries(files)) {
    fs.mkdirSync(path.join(dir, f.endsWith('/') ? f : path.dirname(f)), { recursive: true });
    if (!f.endsWith('/')) fs.writeFileSync(path.join(dir, f), typeof text === 'string' ? text : JSON.stringify(text));
  }
  return dir;
}
function project(t, name, files) {
  const dir = freshDir(name);
  t.after(() => cleanup(dir));
  return put(dir, files);
}
// 40 code files of an app with no layout yet
const MANY = Object.fromEntries(Array.from({ length: 40 }, (_, i) => [`src/f${i}.js`, '']));
const FRONT = {
  'package.json': { dependencies: { react: '^19', 'react-dom': '^19' }, devDependencies: { vite: '^6' } },
  'vite.config.js': 'export default {}', 'src/main.tsx': '', 'src/components/App.tsx': '', 'node_modules/express/package.json': '{}',
};

test('the kind of project is read from its files, for five different kinds', async t => {
  const cases = {
    'web-frontend': FRONT,
    'backend-api': { 'package.json': { dependencies: { express: '^5', pg: '^8' } }, 'src/routes/users.js': '', 'migrations/001.sql': '' },
    'data-ml': { 'requirements.txt': '# pandas is fast\npandas==2.2\nscikit-learn>=1.5\n', 'notebooks/1.0-explore.ipynb': '{}', 'data/raw/sales.csv': 'a,b' },
    'game-dev': { 'project.godot': '[application]', 'scenes/main.tscn': '', 'player.gd': '' },
    desktop: { 'package.json': { engines: { vscode: '^1.90' }, contributes: { commands: [] } }, 'extension.js': '' },
  };
  for (const [want, files] of Object.entries(cases)) {
    const m = AR.map(project(t, want, files));
    assert.equal(m.type, want, `${want}: ${m.evidence.join('; ')}`);
    assert.ok(m.evidence.length && m.category && m.name, want);
  }
  const front = AR.map(project(t, 'front-ev', FRONT));
  assert.deepEqual(front.evidence.slice(0, 3), ['has vite.config.js', 'depends on react', 'depends on react-dom']);
  assert.equal(front.confidence, 'high');
  assert.equal(front.files, 4, 'node_modules is never read');
  assert.ok(!('advice' in front) && !('goal' in front), 'facts only: no verdict on the goal');
  // a word in a manifest comment is not a dependency; a type the owner names must be a real one
  assert.equal(AR.map(project(t, 'none', { 'requirements.txt': '# express yourself\n', 'notes.txt': '' })).type, null);
  for (const bad of ['constructor', '__proto__', 'toString']) assert.equal(AR.map(project(t, 'proto', FRONT), { override: bad }).override, null, bad);
});

test('Terraform and loose scripts are read from their files', async t => {
  const mod = AR.map(project(t, 'tf-module', { 'main.tf': '', 'variables.tf': '', 'outputs.tf': '', 'README.md': '', 'examples/basic/main.tf': '' }));
  const live = AR.map(project(t, 'tf-live', { 'main.tf': '', 'modules/vpc/main.tf': '', 'envs/prod/main.tf': '', '.github/workflows/plan.yml': '' }));
  assert.deepEqual([mod.type, live.type, live.confidence], ['devops-infra', 'devops-infra', 'medium']);
  assert.equal(AR.map(project(t, 'tf-app', { ...FRONT, 'infra/main.tf': '' })).type, 'web-frontend', 'an app with an infra/ folder keeps its kind');
  const sh = AR.map(project(t, 'scripts', { 'backup.sh': '', 'rotate.sh': '', 'sync.ps1': '' }));
  assert.deepEqual([sh.type, sh.confidence, sh.evidence, sh.restructure], ['cli-scripts', 'low', ['2 .sh files', '1 .ps1 file'], []], 'a guess gets no restructure tasks');
  assert.equal(AR.map(project(t, 'one-py', { 'main.py': 'import tkinter\n' })).type, null, 'one Python file could be anything');
});

test('a plain HTML site is a web front end; Electron and an Express app with a public page are not', async t => {
  const site = { 'index.html': '<!doctype html>', 'app.js': '', 'store.js': '', 'shopping.js': '', 'style.css': '', 'README.md': '',
    'package.json': { name: 'pocket-pantry', private: true, type: 'module', scripts: { test: 'node --test' } }, 'test/store.test.js': '' };
  const m = AR.map(project(t, 'site', site)); // the shape of examples/demo/make-demo.js
  assert.deepEqual([m.type, m.evidence], ['web-frontend', ['has index.html', '1 .html file', '1 .css file']]);
  assert.equal(AR.map(project(t, 'electron', { ...site, 'package.json': { devDependencies: { electron: '^33' } } })).type, 'desktop');
  assert.equal(AR.map(project(t, 'express-page', { 'package.json': { dependencies: { express: '^5' } }, 'server.js': '', 'public/index.html': '', 'public/style.css': '' })).type, 'full-stack-web');
  assert.equal(AR.map(project(t, 'docs-page', { 'package.json': { dependencies: { express: '^5' } }, 'docs/index.html': '' })).type, 'backend-api', 'a page deep in docs/ is not a front end');
});

test('parts of different kinds are checked as a monorepo; a layout that fits has nothing to restructure', async t => {
  const mono = AR.map(project(t, 'mono', { 'apps/web/package.json': { dependencies: { react: '^19' } }, 'apps/web/src/App.tsx': '', 'apps/game/project.godot': '', 'apps/game/player.gd': '' }));
  assert.deepEqual([mono.type, mono.name, mono.category, mono.fit.layout, mono.layout.type], ['game-dev', 'Game + Web front end', 'Monorepo', 'Monorepo: apps and packages', 'monorepo']);
  assert.deepEqual(mono.parts.map(p => [p.path, p.type]), [['apps/game', 'game-dev'], ['apps/web', 'web-frontend']]);
  assert.deepEqual(mono.fit.missing, ['packages/<name>/']);
  const fits = { 'package.json': { engines: { vscode: '^1.90' } }, 'extension.js': '', 'ui/board.js': '', 'core/plan.js': '', 'test/plan.test.js': '' };
  assert.deepEqual([AR.map(project(t, 'fits', fits)).fit.missing, AR.map(project(t, 'fits2', fits), { override: 'desktop' }).restructure], [[], []]);
});

test('layout fit lists what is in place and what is missing; git-ignored data still counts; restructure tasks build what is missing', async t => {
  const dir = project(t, 'fit', { 'requirements.txt': 'pandas\nscikit-learn\n', 'notebooks/a.ipynb': '{}', 'data/raw/x.csv': '', '.gitignore': 'data/\n', 'src/clean.py': '' });
  git(dir, 'init', '-q', '-b', 'main');
  const files = git(dir, 'ls-files', '--others', '--exclude-standard').split(/\r?\n/).filter(Boolean);
  assert.ok(!files.some(f => f.startsWith('data/')), 'git does not list the raw data');
  const m = AR.map(dir, { files });
  assert.equal(m.type, 'data-ml');
  assert.deepEqual(m.fit.items.map(i => [i.need, i.found]), [['data/raw/', 'data/raw/'], ['notebooks/', 'notebooks/'], ['src/', 'src/'], ['pipelines/', null], ['tests/', null]]);
  assert.deepEqual(m.fit.missing, ['pipelines/', 'tests/']);
  assert.deepEqual(m.restructure, ['Add tests before moving anything', 'Make the run repeatable'], 'tests are missing, so the tests task comes first');
  assert.match(AR.tasksFor(m)[1].detail, /builds pipelines\/, a part of "Cookiecutter Data Science, with a pipeline"[\s\S]*After "Add tests before moving anything"/);
  // the owner's type changes the layout, and the facts for Claude name it as theirs
  const s = AR.map(dir, { files, override: 'cli-scripts' });
  assert.deepEqual([s.type, s.detected, s.fit.layout], ['cli-scripts', 'data-ml', 'Thin CLI over a core, one file per command']);
  assert.match(AR.facts(s), /Command-line tool or scripts \(Tools and libraries\), set by the owner[\s\S]*Missing: bin\/, src\/commands\/, tests\/, README\.md/);
});

test('the board maps a project when a plan is made, keeps it, and adds restructure tasks once', async t => {
  const dir = repo('pmap');
  t.after(() => cleanup(dir));
  put(dir, { 'package.json': { dependencies: { express: '^5', pg: '^8' } }, ...MANY });
  git(dir, 'add', '-A');
  const svc = createService({ root: dir, settings: { mode: 'off' } });
  const before = await svc.handle('state');
  assert.equal(before.map.type, 'backend-api', 'a folder with no plan is mapped on load');
  assert.equal(before.projectTypes.length, 10);
  await svc.handle('plan.init', { title: 'Orders API' });
  let plan = P.load(dir);
  assert.equal(plan.architecture.type, 'backend-api', 'the map is kept on the new plan');
  assert.equal(plan.rev, 0);
  fs.writeFileSync(path.join(dir, 'openapi.yaml'), 'openapi: 3.1.0');
  assert.ok((await svc.handle('project.map')).evidence.includes('has openapi.yaml'), 'Check again reads git\'s list as it is now');

  const m = await svc.handle('project.map', { type: 'cli-scripts' });
  assert.equal(m.type, 'cli-scripts');
  assert.equal(P.load(dir).architecture.override, 'cli-scripts');
  assert.equal((await svc.handle('project.map')).override, 'cli-scripts', 'Check again keeps the owner\'s choice');
  assert.equal((await svc.handle('project.map', { type: '' })).type, 'backend-api');
  for (const bad of ['spaceship', 'constructor']) await assert.rejects(svc.handle('project.map', { type: bad }), /Unknown project type/);

  P.mutate(dir, p => { p.categories.unshift({ id: 'research', name: 'Research', blurb: 'r' }, { id: 'clean', name: 'Data cleaning', blurb: 'c' }); });
  const first = await svc.handle('project.addRestructure');
  plan = P.load(dir);
  const added = plan.tasks.filter(x => first.ids.includes(x.id));
  assert.deepEqual(added.map(x => x.name), ['Add tests before moving anything', 'Split code into domain modules', 'Build and run from a Dockerfile'], 'openapi.yaml is in place, so no contract task; tests first');
  assert.ok(added.every(x => x.doneWhen && x.detail && x.status === 'todo' && x.cat === 'build'), 'not in Research or Data cleaning');
  assert.deepEqual(added.map(x => x.start), [1, 2, 3], 'one a day from today');
  assert.deepEqual(await svc.handle('project.addRestructure'), { ids: [], skipped: 3 }, 'pressed twice: no duplicates');
  assert.equal(P.load(dir).tasks.length, 3);
});

test('a board in a subfolder of a bigger repo maps its own folder', async t => {
  const dir = repo('pmap-sub');
  t.after(() => cleanup(dir));
  put(dir, { 'package.json': { devDependencies: { electron: '^33' } }, 'main.js': '', 'game/project.godot': '', 'game/scenes/main.tscn': '', 'game/player.gd': '' });
  git(dir, 'add', '-A');
  const sub = path.join(dir, 'game');
  P.init(sub, { title: 'The game' });
  const m = (await createService({ root: sub, settings: { mode: 'off' } }).handle('state')).map;
  assert.deepEqual([m.type, m.files], ['game-dev', 3], 'not the Electron app at the top of the repo');
  assert.ok(m.evidence.includes('has project.godot'));
});

test('a plan with no map gets one read on load, unsaved; an import maps afresh and keeps the owner\'s type', async t => {
  const dir = project(t, 'pmap-old', { 'package.json': { dependencies: { express: '^5', pg: '^8' } }, ...MANY });
  P.init(dir, { title: 'Old plan' });
  const svc = createService({ root: dir, settings: { mode: 'off' } });
  const file = () => fs.readFileSync(P.planPath(dir), 'utf8'), before = file();
  assert.equal((await svc.handle('state')).map.type, 'backend-api');
  assert.equal(file(), before, 'opening the board writes nothing');
  assert.equal((await svc.handle('project.addRestructure')).ids.length, 4, 'the button works from the map read now (tests task included)');
  await svc.handle('project.map', { type: 'cli-scripts' });
  // a map saved with older rules (it had goal advice) is read again on load, unsaved, keeping the owner's type
  const OLD = '2000-01-01T00:00:00.000Z';
  P.mutate(dir, p => { Object.assign(p.architecture, { version: 4, advice: [{ id: 'old', say: 'Old advice' }], checkedAt: OLD }); });
  const again = (await svc.handle('state')).map;
  assert.deepEqual([again.override, 'advice' in again, again.checkedAt === OLD], ['cli-scripts', false, false]);
  assert.equal(P.load(dir).architecture.checkedAt, OLD, 'still unsaved');
  const html = '<h1>Orders</h1><div class="cat" style="--c:#2FBF71"><span class="cat-name">Build</span><span class="cat-blurb">b</span></div>'
    + '<section id="days"><details class="day"><li style="--c:#2FBF71"><div class="it-head"><span class="kind">Build</span><span class="st st-todo">to do</span></div><strong>Take orders</strong><span class="dim">BUILD-1 · D1</span></li></details></section>';
  await svc.handle('plan.importTracker', { html, overwrite: true });
  const a = P.load(dir).architecture;
  assert.deepEqual([a.type, a.override, a.detected], ['cli-scripts', 'cli-scripts', 'backend-api']);
  assert.notEqual(a.checkedAt, OLD, 'a fresh map');
});

test('Claude judges the fit: Make a plan and Check fit get the map as facts, and the check is kept on the plan', async t => {
  const C = require('../core/claude');
  const keep = C.makePlan;
  t.after(() => { C.makePlan = keep; });
  let facts = '';
  C.makePlan = async a => { facts = a.facts; return { plan: C.shapePlan({ title: 'Recipes', lede: 'A website where people log in to save recipes.', tasks: [{ name: 'Add log in' }] }, { goal: a.goal, days: a.days, unit: a.unit, today: a.today }), cost: 1 }; };
  const dir = project(t, 'mkplan', FRONT);
  const svc = createService({ root: dir, settings: { mode: 'off' } }), shown = (await svc.handle('state')).mapFacts;
  await svc.handle('claude.makePlan', { goal: 'A website where people log in to save recipes', amount: 5 });
  assert.ok(shown && facts.includes(shown), 'the welcome page shows word for word what Claude gets from the map');
  assert.match(facts, /Project map \(the board's own check[^\n]*Web front end/);
  assert.match(facts, /Proven layout: By feature[\s\S]*src\/features\//, 'the proven layout tree goes too');
  assert.doesNotMatch(facts, /advice|reads as/i, 'no verdict from word lists');
  assert.equal(P.load(dir).architecture.type, 'web-frontend');

  // Check fit: one call to a stand-in Claude Code, through the proposals; its note is kept for the map panel
  claude.answer = { tasks: [{ cat: 'build', name: 'Add a server for accounts', start: 1, end: 2, doneWhen: 'People can log in.' }], note: 'The goal needs accounts; the code is only a front end.' };
  assert.equal(P.load(dir).goal, 'A website where people log in to save recipes', 'the goal matt typed is kept on the plan, whole');
  const r = await createService({ root: dir, settings: { cliPath: process.execPath } }).handle('claude.checkFit');
  assert.match(claude.prompt, /the end goal the owner wrote, in their words: "A website where people log in to save recipes"/);
  assert.doesNotMatch(claude.prompt, /suits its end goal: Recipes\./, 'never the title and summary Claude wrote itself');
  assert.match(claude.prompt, /it can be wrong, so read the code[\s\S]*Web front end/);
  assert.deepEqual([r.tasks.map(x => x.name), r.cost], [['Add a server for accounts'], 0.4]);
  const fc = P.load(dir).fitCheck;
  assert.deepEqual([fc.note, fc.tasks, typeof fc.at], ['The goal needs accounts; the code is only a front end.', 1, 'string']);
  assert.equal(P.load(dir).tasks.length, 1, 'nothing is added until the owner picks tasks');

  // a new plan over this one keeps the owner's type, and Claude is told so
  await svc.handle('project.map', { type: 'game-dev' });
  await svc.handle('claude.makePlan', { goal: 'A browser game', amount: 5, overwrite: true });
  assert.match(facts, /Project map[^\n]*Game \(Games\), set by the owner/);
  assert.equal(P.load(dir).architecture.override, 'game-dev');
});

test('the fit check refuses a plan with no goal in the owner\'s words, and keeps the goal once given', async t => {
  const dir = project(t, 'nogoal', FRONT);
  P.save(dir, P.normalize({ title: 'Imported', lede: 'Claude wrote this line.', tasks: [{ name: 'x' }] }));
  const svc = createService({ root: dir, settings: { cliPath: process.execPath } });
  await assert.rejects(() => svc.handle('claude.checkFit'), /no end goal in your words/);
  claude.answer = { tasks: [], note: 'Fits.' };
  await svc.handle('claude.checkFit', { goal: '  A book library tracker for my shelf  ' });
  assert.equal(P.load(dir).goal, 'A book library tracker for my shelf');
  assert.match(claude.prompt, /in their words: "A book library tracker for my shelf"/);
  await svc.handle('status.update', { goal: 'A book library tracker, with loans' });
  assert.equal(P.load(dir).goal, 'A book library tracker, with loans');
});

// Review issues 3 and 5: a framework's own module layout counts as in place, and tests come before any move.
test('a NestJS back end is not told to split into modules it already has; tests come first in the restructure list', async t => {
  const nest = project(t, 'nest', { 'package.json': { dependencies: { '@nestjs/core': '^10', '@nestjs/common': '^10', express: '^4' } }, 'src/main.ts': '', 'src/users/users.module.ts': '', 'src/users/users.controller.ts': '', 'src/orders/orders.module.ts': '' });
  const m = AR.map(nest);
  assert.equal(m.type, 'backend-api');
  assert.equal(m.fit.convention, 'NestJS');
  assert.match(m.fit.items[0].found, /Nest modules \(NestJS's own layout\)/);
  assert.ok(!m.fit.missing.includes('src/modules/<name>/'), 'no src/modules/ demanded of a Nest app');
  assert.ok(!m.restructure.includes('Split code into domain modules'));
  const tasks = AR.tasksFor(m);
  assert.equal(tasks[0].name, 'Add tests before moving anything', 'tests first');
  assert.ok(tasks.slice(1).every(x => /After "Add tests before moving anything"/.test(x.detail)));
  assert.match(AR.facts(m), /NestJS lays modules out its own way; do not ask for src\/modules\//);
  // the same app with tests in place: no tests task, and the rest no longer wait on it
  const tested = project(t, 'nest2', { 'package.json': { dependencies: { '@nestjs/core': '^10' } }, 'src/main.ts': '', 'src/users/users.module.ts': '', 'test/users.spec.ts': '' });
  const m2 = AR.map(tested);
  assert.ok(!AR.tasksFor(m2).some(x => x.first || /Add tests before/.test(x.name)));
  assert.ok(AR.tasksFor(m2).every(x => !/After "Add tests/.test(x.detail)));
  // a Django app the same way
  const dj = project(t, 'django', { 'requirements.txt': 'django==5.0\n', 'manage.py': '', 'shop/apps.py': '', 'shop/models.py': '', 'shop/views.py': '' });
  const d = AR.map(dj);
  assert.equal(d.fit && d.fit.convention, 'Django');
});

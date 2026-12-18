'use strict';
// Loads the VS Code extension against a small fake of the vscode API and
// checks it activates, builds a safe webview page and routes requests.
const test = require('node:test');
const assert = require('node:assert/strict');
const Module = require('module');
const path = require('path');
const vm = require('vm');
const fs = require('fs');
const { repo, cleanup } = require('./helpers');

function fakeVscode(root) {
  const commands = {};
  // every message the extension posts; until() waits for one, however slow the machine (no clock)
  const posted = [], waiting = [];
  const post = m => { posted.push(m); for (const look of waiting.splice(0)) look(); };
  const until = pred => new Promise(resolve => { const look = () => { const m = posted.find(pred); if (m) resolve(m); else waiting.push(look); }; look(); });
  let onMessage = null;
  const disposable = { dispose() {} };
  const panel = {
    webview: {
      cspSource: 'vscode-resource:',
      asWebviewUri: u => ({ toString: () => `vscode-resource:${u.fsPath.replace(/\\/g, '/')}` }),
      html: '',
      postMessage: m => { post(m); return Promise.resolve(true); },
      onDidReceiveMessage: f => { onMessage = f; return disposable; },
    },
    reveal() {}, onDidChangeViewState: () => disposable, onDidDispose: () => disposable, title: '', iconPath: null,
  };
  const api = {
    Uri: { file: p => ({ fsPath: p }) },
    ViewColumn: { Active: -1, Beside: -2 },
    StatusBarAlignment: { Left: 1 },
    Range: class { constructor(...a) { this.a = a; } },
    RelativePattern: class { constructor(b, p) { this.b = b; this.p = p; } },
    workspace: {
      workspaceFolders: [{ uri: { fsPath: root } }],
      getWorkspaceFolder: () => ({ uri: { fsPath: root } }),
      getConfiguration: () => ({ get: (k, d) => (k === 'claude.mode' ? 'off' : d) }),
      createFileSystemWatcher: () => ({ onDidChange() {}, onDidCreate() {}, onDidDelete() {}, dispose() {} }),
      onDidSaveTextDocument: () => disposable, onDidChangeWorkspaceFolders: () => disposable, onDidChangeConfiguration: () => disposable,
      openTextDocument: async u => ({ uri: u }),
    },
    window: {
      activeTextEditor: null,
      createStatusBarItem: () => ({ show() {}, hide() {}, text: '', tooltip: '', command: '' }),
      createWebviewPanel: () => panel,
      showInformationMessage: async () => undefined, showErrorMessage: async () => undefined,
      showTextDocument: async (doc, opts) => { post({ opened: doc.uri.fsPath, line: opts.selection.a[0] }); },
      showOpenDialog: async () => undefined,
      showInputBox: async () => 'Board',
    },
    commands: { registerCommand: (id, f) => { commands[id] = f; return disposable; }, executeCommand: async () => undefined },
    env: { clipboard: { writeText: async () => undefined } },
  };
  return { api, commands, until, panel, send: m => onMessage(m) };
}

// a reply that never comes fails the test after a minute instead of hanging the run
test('extension activates, renders the board page and answers requests', { timeout: 60000 }, async t => {
  const dir = repo('ext');
  t.after(() => cleanup(dir));
  const fake = fakeVscode(dir);
  const orig = Module._load;
  Module._load = function (req, ...rest) { return req === 'vscode' ? fake.api : orig.call(this, req, ...rest); };
  t.after(() => { Module._load = orig; });
  delete require.cache[require.resolve('../vscode/extension')];
  const ext = require('../vscode/extension');

  const ctx = { subscriptions: [] };
  ext.activate(ctx);
  assert.deepEqual(Object.keys(fake.commands).sort(), ['throughline.connectClaude', 'throughline.init', 'throughline.logChange', 'throughline.makePlan', 'throughline.open']);

  await fake.commands['throughline.init']();
  const html = fake.panel.webview.html;
  assert.match(html, /script-src vscode-resource:;/);
  assert.doesNotMatch(html, /script-src 'self'/);
  assert.match(html, /src="vscode-resource:[^"]*\/ui\/app\.js"/);
  assert.match(html, /href="vscode-resource:[^"]*\/ui\/app\.css"/);
  assert.match(html, /src="vscode-resource:[^"]*\/ui\/flow\.js"/, 'the Flow view loads too');
  assert.match(html, /src="vscode-resource:[^"]*\/ui\/steps\.js"/, 'and the steps view');
  assert.doesNotMatch(html, /src="(?!vscode-resource:)[^"]*\.js"/, 'every script comes from the extension');

  const { until } = fake;
  fake.send({ type: 'req', id: 1, method: 'state' });
  const res = await until(m => m.type === 'res' && m.id === 1);
  assert.equal(res.result.exists, true);
  assert.equal(res.result.plan.title, 'Board');

  fake.send({ type: 'req', id: 2, method: 'host.open', params: { path: 'game.js', line: 5 } });
  const opened = await until(m => m.opened);
  assert.equal(path.basename(opened.opened), 'game.js');
  assert.equal(opened.line, 4);

  fake.send({ type: 'req', id: 3, method: 'host.open', params: { path: '../outside.txt', line: 1 } });
  fake.send({ type: 'req', id: 4, method: 'no.such' });
  assert.match((await until(m => m.id === 3)).error.message, /Not a project file path/);
  assert.match((await until(m => m.id === 4)).error.message, /Unknown request/);
});

test('board script and page parse', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'ui', 'app.js'), 'utf8');
  assert.doesNotThrow(() => new vm.Script(src, { filename: 'app.js' }));
  const html = fs.readFileSync(path.join(__dirname, '..', 'ui', 'index.html'), 'utf8');
  assert.match(html, /Content-Security-Policy" content="default-src 'none'; script-src 'self'/);
  assert.doesNotMatch(src, /\bon(click|change|submit)=/, 'no inline handlers (blocked by the CSP)');
  assert.doesNotMatch(src + fs.readFileSync(path.join(__dirname, '..', 'ui', 'app.css'), 'utf8'), /rgba\(|opacity="0?\.\d|fill-opacity|stroke-opacity/, 'solid colours only');
  const flowSrc = fs.readFileSync(path.join(__dirname, '..', 'ui', 'flow.js'), 'utf8');
  assert.doesNotThrow(() => new vm.Script(flowSrc, { filename: 'flow.js' }));
  assert.doesNotMatch(flowSrc, /rgba\(|opacity="0?\.\d|fill-opacity|stroke-opacity/, 'solid colours only');
  assert.match(html, /id="flow-view"/, 'the full-screen Flow layer');
  assert.ok(html.indexOf('flow.js') < html.indexOf('app.js'), 'flow.js loads before app.js');
  const stepsSrc = fs.readFileSync(path.join(__dirname, '..', 'ui', 'steps.js'), 'utf8');
  assert.doesNotThrow(() => new vm.Script(stepsSrc, { filename: 'steps.js' }));
  assert.doesNotMatch(stepsSrc, /rgba\(|opacity="0?\.\d|fill-opacity|stroke-opacity|\bon(click|change|submit)=/, 'solid colours, no inline handlers');
  assert.ok(html.indexOf('steps.js') > 0 && html.indexOf('steps.js') < html.indexOf('flow.js'), 'steps.js loads before flow.js');
});

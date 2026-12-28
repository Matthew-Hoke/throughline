'use strict';
// Throughline for VS Code: the board in a webview panel, a status-bar count,
// live refresh when the plan file changes (for example when a Claude Code
// session logs a change through the MCP server), and line numbers that open
// the file at that line.

const vscode = require('vscode');
const fs = require('fs');
const path = require('path');
const { createService } = require('../core/service');
const P = require('../core/plan');

const UI = path.join(__dirname, '..', 'ui');
const MCP_SERVER = path.join(__dirname, '..', 'mcp', 'server.js');

let panel = null;
let current = null; // { root, svc, watcher }
let statusItem = null;

function settings() {
  const c = vscode.workspace.getConfiguration('throughline');
  return { mode: c.get('claude.mode', 'cli'), cliPath: c.get('claude.cliPath', ''), engine: c.get('engine', 'claude'), codexPath: c.get('codex.cliPath', ''), codexModel: c.get('codex.model', '') };
}

function workspaceRoots() {
  return (vscode.workspace.workspaceFolders || []).map(f => f.uri.fsPath);
}

// The folder whose board to show: one that already has a plan, else the
// folder of the active editor, else the first workspace folder.
function pickRoot() {
  const roots = workspaceRoots();
  if (!roots.length) return null;
  const withPlan = roots.filter(r => P.exists(r));
  const ed = vscode.window.activeTextEditor;
  if (ed) {
    const f = vscode.workspace.getWorkspaceFolder(ed.document.uri);
    if (f && (P.exists(f.uri.fsPath) || !withPlan.length)) return f.uri.fsPath;
  }
  return withPlan[0] || roots[0];
}

function post(event, data) {
  if (panel) panel.webview.postMessage({ type: 'event', event, data });
}

function updateStatus() {
  if (!statusItem) return;
  const root = current ? current.root : pickRoot();
  if (root && P.exists(root)) {
    try {
      const plan = P.load(root);
      const s = P.stats(plan);
      statusItem.text = `◆ ${s.done}/${s.total}`;
      statusItem.tooltip = `${plan.title}: day ${plan.today} of ${plan.days}, ${s.done} of ${s.total} tasks done. Open the Throughline board.`;
      statusItem.show();
      return;
    } catch { /* fall through */ }
  }
  // no plan yet: the way in is making one
  statusItem.text = '◆ Make a plan';
  statusItem.tooltip = 'No Throughline plan in this folder yet. Click to have Claude analyse the project and plan it to your end goal and timeframe.';
  if (root) statusItem.show(); else statusItem.hide();
}

function useRoot(root) {
  if (current && current.root === root) return current;
  if (current && current.watcher) current.watcher.dispose();
  const svc = createService({ root, settings });
  const watcher = vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(root, `${P.DIR}/plan.json`));
  let t;
  const changed = () => { clearTimeout(t); t = setTimeout(() => { post('plan-changed'); updateStatus(); }, 100); };
  watcher.onDidChange(changed); watcher.onDidCreate(changed); watcher.onDidDelete(changed);
  current = { root, svc, watcher };
  return current;
}

function html(webview) {
  const uri = f => webview.asWebviewUri(vscode.Uri.file(path.join(UI, f))).toString();
  const csp = `default-src 'none'; script-src ${webview.cspSource}; style-src ${webview.cspSource} 'unsafe-inline'; font-src ${webview.cspSource}; img-src ${webview.cspSource} data:`;
  return fs.readFileSync(path.join(UI, 'index.html'), 'utf8')
    .replace(/(<meta http-equiv="Content-Security-Policy" content=")[^"]*(")/, `$1${csp}$2`)
    .replace('href="app.css"', `href="${uri('app.css')}"`)
    .replace(/src="([\w.-]+\.js)"/g, (m, f) => `src="${uri(f)}"`);
}

async function hostRequest(method, params) {
  const { svc } = current;
  switch (method) {
    case 'host.open': {
      const abs = await svc.resolveFile(params.path);
      if (!fs.existsSync(abs)) throw new Error('That file no longer exists in the working tree.');
      const line = Math.max(0, (+params.line || 1) - 1);
      // a range (a step's anchor, a changed hunk) is selected whole and centred
      const end = Math.max(line, (+params.end || +params.line || 1) - 1);
      const doc = await vscode.workspace.openTextDocument(vscode.Uri.file(abs));
      const range = new vscode.Range(line, 0, end, end > line ? Number.MAX_SAFE_INTEGER : 0);
      const editor = await vscode.window.showTextDocument(doc, {
        viewColumn: vscode.ViewColumn.Beside, preview: true, selection: range,
      });
      if (editor && editor.revealRange) editor.revealRange(range, vscode.TextEditorRevealType ? vscode.TextEditorRevealType.InCenter : undefined);
      return { ok: true };
    }
    case 'host.importTracker': {
      const pick = await vscode.window.showOpenDialog({
        canSelectMany: false, openLabel: 'Import', title: 'Choose a tracker page (.html)',
        filters: { 'Tracker page': ['html', 'htm'] },
      });
      if (!pick || !pick.length) return null;
      return svc.handle('plan.importTracker', { html: fs.readFileSync(pick[0].fsPath, 'utf8') });
    }
    case 'host.openFolder':
      await vscode.commands.executeCommand('vscode.openFolder');
      return null;
    default:
      throw new Error(`Unknown host request ${method}`);
  }
}

function openBoard(ctx, { root, goto } = {}) {
  root = root || pickRoot();
  if (!root) { vscode.window.showInformationMessage('Open a folder first: Throughline keeps its plan inside the project folder.'); return; }
  useRoot(root);
  if (panel) {
    panel.reveal();
    post('plan-changed');
  } else {
    panel = vscode.window.createWebviewPanel('throughline', 'Throughline', vscode.ViewColumn.Active, {
      enableScripts: true, retainContextWhenHidden: true, localResourceRoots: [vscode.Uri.file(UI)],
    });
    panel.iconPath = vscode.Uri.file(path.join(__dirname, 'icon.svg'));
    panel.webview.html = html(panel.webview);
    panel.webview.onDidReceiveMessage(async m => {
      if (!m || m.type !== 'req') return;
      try {
        const result = m.method.startsWith('host.') ? await hostRequest(m.method, m.params || {}) : await current.svc.handle(m.method, m.params || {});
        panel.webview.postMessage({ type: 'res', id: m.id, result });
      } catch (e) {
        panel.webview.postMessage({ type: 'res', id: m.id, error: { message: e.message, code: e.code } });
      }
    }, null, ctx.subscriptions);
    panel.onDidChangeViewState(e => { if (e.webviewPanel.visible) post('working-changed'); }, null, ctx.subscriptions);
    panel.onDidDispose(() => { panel = null; }, null, ctx.subscriptions);
  }
  panel.title = `Throughline · ${path.basename(root)}`;
  if (goto) setTimeout(() => post('goto', goto), 400);
}

async function connectClaude() {
  const root = (current && current.root) || pickRoot();
  if (!root) return;
  const file = path.join(root, '.mcp.json');
  const entry = { command: 'node', args: [MCP_SERVER, '--root', root] };
  const cmd = `claude mcp add throughline -- node "${MCP_SERVER}" --root "${root}"`;
  const choice = await vscode.window.showInformationMessage(
    'Connect Claude Code to this board? Claude Code sessions in this folder will get Throughline tools to read the plan, set task status and log changes with what and why. This adds a "throughline" server to the project\'s .mcp.json; Claude Code asks before using a new project server.',
    { modal: true }, 'Write .mcp.json', 'Copy command instead');
  if (choice === 'Copy command instead') {
    await vscode.env.clipboard.writeText(cmd);
    vscode.window.showInformationMessage('Copied. Paste it in a terminal in the project folder.');
    return;
  }
  if (choice !== 'Write .mcp.json') return;
  let cfg = {};
  if (fs.existsSync(file)) {
    try { cfg = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { vscode.window.showErrorMessage('.mcp.json exists but is not valid JSON; leaving it alone.'); return; }
  }
  cfg.mcpServers = { ...(cfg.mcpServers || {}), throughline: entry };
  fs.writeFileSync(file, JSON.stringify(cfg, null, 2) + '\n', 'utf8');
  vscode.window.showInformationMessage('Added the throughline server to .mcp.json. Start (or restart) Claude Code in this folder and approve it.');
}

function activate(ctx) {
  statusItem = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 50);
  statusItem.command = 'throughline.open';
  ctx.subscriptions.push(statusItem);
  updateStatus();

  // open the board by itself when a folder with a plan opens (setting, on by default)
  const startRoot = pickRoot();
  if (startRoot && P.exists(startRoot) && vscode.workspace.getConfiguration('throughline').get('openOnStartup', true)) {
    openBoard(ctx, { root: startRoot });
  }

  ctx.subscriptions.push(
    vscode.commands.registerCommand('throughline.open', () => openBoard(ctx)),
    // the board opens on its welcome page, where Claude makes the plan
    vscode.commands.registerCommand('throughline.makePlan', () => openBoard(ctx)),
    vscode.commands.registerCommand('throughline.init', async () => {
      const root = pickRoot();
      if (!root) { vscode.window.showInformationMessage('Open a folder first.'); return; }
      if (!P.exists(root)) {
        const title = await vscode.window.showInputBox({ prompt: 'Plan title', value: path.basename(root) });
        if (title === undefined) return;
        P.init(root, { title: title || path.basename(root) });
      }
      openBoard(ctx, { root });
      updateStatus();
    }),
    vscode.commands.registerCommand('throughline.connectClaude', connectClaude),
    vscode.commands.registerCommand('throughline.logChange', () => openBoard(ctx, { goto: 'wip' })),
    vscode.workspace.onDidSaveTextDocument(doc => {
      if (current && doc.uri.fsPath.startsWith(current.root)) post('working-changed');
    }),
    vscode.workspace.onDidChangeWorkspaceFolders(updateStatus),
    vscode.workspace.onDidChangeConfiguration(e => { if (e.affectsConfiguration('throughline')) post('plan-changed'); }),
    { dispose: () => { if (current && current.watcher) current.watcher.dispose(); } },
  );
}

function deactivate() {}

module.exports = { activate, deactivate, _html: html };

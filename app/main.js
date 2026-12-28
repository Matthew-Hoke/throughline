'use strict';
// Throughline desktop app (Electron). Same board, its own window. The page is
// served from a private tl:// scheme (no web server, nothing listening on a
// port); it reaches the shared service only through the preload bridge.
//
//   npm run app -- [--project <folder>] [--screenshot <file.png> [--expand]]

const { app, BrowserWindow, ipcMain, dialog, protocol, net, Menu, shell, clipboard } = require('electron');
const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');
const { execFileSync, spawn } = require('child_process');
const { createService } = require('../core/service');
const P = require('../core/plan');

const ROOT = path.join(__dirname, '..');
const UI = path.join(ROOT, 'ui');
// Portable: the window profile and settings stay inside the Throughline folder
// (.app-data), not in %APPDATA%. Screenshot runs use a throwaway profile.
app.setPath('userData', path.join(ROOT, process.argv.includes('--screenshot') ? 'test/.tmp/app-profile' : '.app-data'));
const ORIGIN = 'tl://app';
protocol.registerSchemesAsPrivileged([{ scheme: 'tl', privileges: { standard: true, secure: true, supportFetchAPI: true } }]);

let win = null;
let root = null;
let svc = null;
let watching = null;

const arg = name => { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : null; };
const flag = name => process.argv.includes(name);

const cfgFile = () => path.join(app.getPath('userData'), 'throughline.json');
function readCfg() { try { return JSON.parse(fs.readFileSync(cfgFile(), 'utf8')); } catch { return {}; } }
function writeCfg(c) { fs.mkdirSync(path.dirname(cfgFile()), { recursive: true }); fs.writeFileSync(cfgFile(), JSON.stringify(c, null, 2)); }

// Which AI the board's buttons use: "engine": "claude" (default) or "codex" in throughline.json,
// set from the AI menu. "codex": { "cliPath": "...", "model": "..." } is optional.
function aiSettings() {
  const cfg = readCfg(), cx = cfg.codex || {};
  return Object.assign({ mode: 'cli' }, cfg.claude, { engine: cfg.engine === 'codex' ? 'codex' : 'claude', codexPath: cx.cliPath || '', codexModel: cx.model || '' });
}
function setEngine(engine) {
  const cfg = readCfg();
  cfg.engine = engine;
  writeCfg(cfg);
  buildMenu();
  send('plan-changed');
}

function send(event, data) { if (win && !win.isDestroyed()) win.webContents.send('tl:event', event, data); }

const isDir = d => { try { return fs.statSync(d).isDirectory(); } catch { return false; } };

function setRoot(dir, { remember = true } = {}) {
  if (!isDir(dir)) { dialog.showErrorBox('Throughline', `That folder does not exist:
${dir}`); return; }
  root = path.resolve(dir);
  svc = createService({ root, settings: aiSettings });
  if (remember) {
    const cfg = readCfg();
    cfg.last = root;
    cfg.recent = [root, ...(cfg.recent || []).filter(r => r !== root)].slice(0, 8);
    writeCfg(cfg);
  }
  // plan.json is replaced atomically, which fs.watch can miss; poll its mtime
  if (watching) fs.unwatchFile(watching);
  watching = P.planPath(root);
  fs.watchFile(watching, { interval: 700 }, (cur, prev) => { if (cur.mtimeMs !== prev.mtimeMs) send('plan-changed'); });
  if (win) { win.setTitle(`Throughline · ${path.basename(root)}`); send('plan-changed'); }
  buildMenu();
}

async function chooseFolder() {
  const r = await dialog.showOpenDialog(win, { title: 'Open a project folder', properties: ['openDirectory'] });
  if (!r.canceled && r.filePaths[0]) setRoot(r.filePaths[0]);
  return null;
}

// VS Code's own program, found from the `code` command on PATH. Starting it
// with --goto opens the file at the line in the VS Code window already open
// (no shell, so the path needs no quoting).
let codeExe;
function findCodeExe() {
  if (codeExe !== undefined) return codeExe;
  codeExe = null;
  try {
    const out = execFileSync(process.platform === 'win32' ? 'where' : 'which', ['code'], { encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] });
    for (const l of out.split(/\r?\n/).map(s => s.trim()).filter(Boolean)) {
      const exe = process.platform === 'win32' ? path.resolve(path.dirname(l), '..', 'Code.exe') : l;
      if (fs.existsSync(exe)) { codeExe = exe; break; }
    }
  } catch { codeExe = null; }
  return codeExe;
}
async function openInCode(abs, line) {
  const exe = findCodeExe();
  if (exe) {
    // a clean environment: nothing of this Electron app leaks into VS Code
    const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(ELECTRON_|VSCODE_|CHROME_)/i.test(k)));
    const child = spawn(exe, ['--goto', `${abs}:${line}:1`], { detached: true, stdio: 'ignore', env, windowsHide: false });
    child.on('error', () => {});
    child.unref();
    return 'code';
  }
  // vscode://file/<path>:<line> opens it in VS Code when the link is registered
  const url = `vscode://file/${encodeURI(abs.replace(/\\/g, '/'))}:${line}`;
  try { await shell.openExternal(url); return 'link'; } catch { await shell.openPath(abs); return 'file'; }
}

async function hostRequest(method, params) {
  switch (method) {
    case 'host.openFolder': return chooseFolder();
    case 'host.open': {
      const abs = await svc.resolveFile(params.path);
      if (!fs.existsSync(abs)) throw new Error('That file no longer exists in the working tree.');
      const via = await openInCode(abs, Math.max(1, Math.round(+params.line) || 1));
      return { ok: true, via };
    }
    case 'host.openUrl': { const u = String(params && params.url || ''); if (/^https:\/\/github\.com\//.test(u)) await shell.openExternal(u); return { ok: true }; }
    case 'host.showFolder': { const rel = String(params && params.dir || ''); const abs = path.resolve(root, rel); if (!abs.startsWith(root)) throw new Error('Outside the project.'); await shell.openPath(abs); return { ok: true }; }
    case 'host.mtos': {
      // MTOS (the agent terminal): a path in the config, else the agent-terminal folder beside this
      // repo: its built program in dist/ if there is one, else `npm start` there
      const cfg = readCfg();
      const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(ELECTRON_|CHROME_)/i.test(k)));
      const launch = (cmd, args, cwd) => { const ch = spawn(cmd, args, { cwd, detached: true, stdio: 'ignore', env, windowsHide: false }); ch.on('error', () => {}); ch.unref(); };
      const exe = cfg.mtos || (cfg.claude && cfg.claude.mtos);
      if (exe && fs.existsSync(exe)) { launch(exe, ['--folder', root], path.dirname(exe)); return { ok: true, via: 'mtos' }; }
      const home = path.join(ROOT, '..', 'agent-terminal');
      if (isDir(home)) {
        const built = [];
        const walk = (d, depth) => { if (depth > 2) return; let es = []; try { es = fs.readdirSync(d, { withFileTypes: true }); } catch { return; } for (const e of es) { const f = path.join(d, e.name); if (e.isDirectory()) walk(f, depth + 1); else if (/\.exe$/i.test(e.name) && !/^(electron|unins|setup)/i.test(e.name)) built.push(f); } };
        walk(path.join(home, 'dist'), 0);
        if (built[0]) { launch(built[0], ['--folder', root], path.dirname(built[0])); return { ok: true, via: 'mtos' }; }
        if (fs.existsSync(path.join(home, 'package.json'))) {
          if (process.platform === 'win32') launch('cmd.exe', ['/c', 'start', 'MTOS', '/d', home, 'cmd', '/c', 'npm start -- --folder "' + root + '"'], home);
          else launch('npm', ['start', '--', '--folder', root], home);
          return { ok: true, via: 'mtos' };
        }
      }
      params = Object.assign({}, params, { noMtos: true });
      // falls through to a terminal
    }
    case 'host.terminal': {
      // Windows Terminal when it is there, else a plain console; Claude Code starts in the project folder
      if (params && params.brief) clipboard.writeText(params.brief);
      const cwd = params && params.dir ? path.resolve(root, String(params.dir)) : root;
      if (!cwd.startsWith(root)) throw new Error('Outside the project.');
      // the task's own thread: `claude --session-id <id>` the first time, `--resume <id>` after
      const claudeCmd = params && params.shell ? 'git status' : ['claude', ...((params && Array.isArray(params.args)) ? params.args.filter(x => /^[\w-]+$/.test(x)) : [])].join(' ');
      const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(ELECTRON_|CHROME_)/i.test(k)));
      const start = (cmd, args) => { const ch = spawn(cmd, args, { cwd, detached: true, stdio: 'ignore', env, windowsHide: false }); ch.on('error', () => {}); ch.unref(); };
      if (process.platform === 'win32') {
        try { execFileSync('where', ['wt'], { stdio: 'ignore', windowsHide: true }); start('wt.exe', ['-d', cwd, 'cmd', '/k', claudeCmd]); return { ok: true, via: 'wt', noMtos: !!(params && params.noMtos) }; } catch { /* no Windows Terminal */ }
        start('cmd.exe', ['/c', 'start', 'Claude Code', '/d', cwd, 'cmd', '/k', claudeCmd]); return { ok: true, via: 'cmd', noMtos: !!(params && params.noMtos) };
      }
      start('x-terminal-emulator', ['-e', claudeCmd]); return { ok: true, via: 'x' };
    }
    case 'host.importTracker': {
      const r = await dialog.showOpenDialog(win, { title: 'Choose a tracker page', properties: ['openFile'], filters: [{ name: 'Tracker page', extensions: ['html', 'htm'] }] });
      if (r.canceled || !r.filePaths[0]) return null;
      return svc.handle('plan.importTracker', { html: fs.readFileSync(r.filePaths[0], 'utf8') });
    }
    default: throw new Error(`Unknown host request ${method}`);
  }
}

ipcMain.handle('tl:request', async (e, method, params) => {
  if (!e.senderFrame || !String(e.senderFrame.url).startsWith(`${ORIGIN}/`)) return { error: { message: 'Refused.' } };
  try {
    const result = String(method).startsWith('host.') ? await hostRequest(method, params || {}) : await svc.handle(method, params || {});
    return { result };
  } catch (err) {
    return { error: { message: err.message, code: err.code } };
  }
});

function buildMenu() {
  const recent = (readCfg().recent || []).filter(r => fs.existsSync(r));
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    { label: 'File', submenu: [
      { label: 'Open Project Folder…', accelerator: 'CmdOrCtrl+O', click: chooseFolder },
      { label: 'Open Recent', submenu: recent.length ? recent.map(r => ({ label: r, click: () => setRoot(r) })) : [{ label: 'None yet', enabled: false }] },
      { type: 'separator' },
      { label: 'Show Plan File', enabled: !!root && P.exists(root), click: () => shell.showItemInFolder(P.planPath(root)) },
      { type: 'separator' }, { role: 'quit' },
    ] },
    { label: 'View', submenu: [
      { label: 'Reload Board', accelerator: 'CmdOrCtrl+R', click: () => send('plan-changed') },
      { label: 'Reload Window (after an update)', accelerator: 'CmdOrCtrl+Shift+R', click: () => win && win.webContents.reloadIgnoringCache() },
      { role: 'resetZoom' }, { role: 'zoomIn' }, { role: 'zoomOut' }, { type: 'separator' }, { role: 'togglefullscreen' },
      { role: 'toggleDevTools' },
    ] },
    { label: 'AI', submenu: [
      { label: 'Claude Code', type: 'radio', checked: aiSettings().engine === 'claude', click: () => setEngine('claude') },
      { label: 'Codex', type: 'radio', checked: aiSettings().engine === 'codex', click: () => setEngine('codex') },
    ] },
  ]));
}

async function screenshot(file) {
  const wc = win.webContents;
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const settle = async () => {
    for (let i = 0; i < 60; i++) {
      await sleep(500);
      if (!(await wc.executeJavaScript("!!document.querySelector('.loading, .boot')"))) break;
    }
    await sleep(400);
  };
  // a hidden window does not run animations to the end: pictures are taken without motion
  await wc.executeJavaScript("document.documentElement.classList.add('no-motion')");
  await settle();
  if (flag('--expand')) {
    // open one of each dropdown kind so the picture shows the line view
    await wc.executeJavaScript(`(() => {
      const g = document.querySelector('#wip details.grp'); if (g) g.open = true;
      const ch = [...document.querySelectorAll('details.change')].find(d => d.querySelector('.files')); if (ch) ch.open = true;
      const cm = document.querySelector('details.commit'); if (cm) cm.open = true;
      return true; })()`);
    await settle();
    await wc.executeJavaScript(`(() => {
      const pick = root => root && [...root.querySelectorAll('details[data-lazy$="file"]')].find(d => !/binary/.test(d.querySelector('.franges').textContent));
      for (const root of [document.querySelector('#wip'), document.querySelector('details.change[open]'), document.querySelector('details.commit[open]')]) {
        const f = pick(root); if (f) f.open = true;
      }
      return true; })()`);
    await settle();
  }
  const base = path.resolve(file).replace(/.png$/i, '');
  const save = async name => {
    const img = await wc.capturePage();
    const out = `${base}-${name}.png`;
    fs.writeFileSync(out, img.toPNG());
    console.log(`screenshot ${out} ${img.getSize().width}x${img.getSize().height}`);
  };
  // one viewport per section, or per opened dropdown when expanded
  const targets = flag('--expand')
    ? ['#wip details[data-lazy="wfile"][open]', 'details.change[open] .files details[open]', 'details.commit[open]']
    : ['@flow', '#status', '#map', '#timeline', '#days', '#reference', '#wip', '#changes', '#commits', '#claude'];
  if (arg('--click')) {
    // several clicks in turn: --click "<first> >> <second>"; "scroll:<selector>" scrolls to it instead
    for (const step of arg('--click').split(' >> ')) {
      const scroll = step.startsWith('scroll:');
      const sel = scroll ? step.slice(7) : step;
      const ok = await wc.executeJavaScript(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); if (el) { if (${scroll}) el.scrollIntoView({ block: 'center' }); else el.click(); } return !!el; })()`);
      if (!ok) console.log(`(nothing to click for ${sel})`);
      await sleep(800);
    }
    await wc.capturePage();
    wc.invalidate(); await sleep(600);
    await save('click');
    app.quit();
    return;
  }
  await wc.capturePage(); // the first capture of a hidden window can be a stale frame
  let i = 0;
  for (const sel of targets) {
    if (sel === '@flow') {
      if (await wc.executeJavaScript("!!document.querySelector('#flow-view:not([hidden])')")) await save('flow');
      await wc.executeJavaScript("(() => { const a = document.querySelector('[data-act=nav][data-id=status]'); if (a) a.click(); })()");
      await sleep(500);
      continue;
    }
    await wc.executeJavaScript(`(() => { const a = document.querySelector('[data-act=nav][data-id=${sel.slice(1)}]'); if (a) a.click(); })()`);
    await sleep(300);
    const found = await wc.executeJavaScript(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); if (!el) return false; el.scrollIntoView({ block: "start" }); window.scrollBy(0, -70); return JSON.stringify({ top: Math.round(el.getBoundingClientRect().top), y: Math.round(scrollY), h: el.offsetHeight, open: el.open, path: el.dataset.path, body: (el.querySelector(".lazy-body") || {}).innerHTML ? el.querySelector(".lazy-body").innerHTML.slice(0, 120) : null }); })()`);
    if (!found) { console.log(`(nothing for ${sel})`); continue; }
    wc.invalidate();
    await sleep(900);
    await save(String(++i));
  }
  if (!i) await save('page');
  app.quit();
}

app.whenReady().then(() => {
  protocol.handle('tl', req => {
    const u = new URL(req.url);
    const rel = decodeURIComponent(u.pathname).replace(/^\/+/, '') || 'index.html';
    const file = path.resolve(UI, rel);
    if (u.host !== 'app' || !file.startsWith(UI + path.sep) || !fs.existsSync(file)) return new Response('Not found', { status: 404 });
    return net.fetch(pathToFileURL(file).toString());
  });

  const cfg = readCfg();
  const asked = arg('--project');
  if (asked && !isDir(asked)) { console.error(`No such folder: ${asked}`); app.exit(2); return; }
  const start = asked || (cfg.last && isDir(cfg.last) ? cfg.last : process.cwd());
  setRoot(start, { remember: !flag('--screenshot') });

  win = new BrowserWindow({
    width: 1360, height: flag('--screenshot') ? 1100 : 920, minWidth: 720, minHeight: 480,
    backgroundColor: '#111318', icon: path.join(__dirname, 'icon.ico'), title: `Throughline · ${path.basename(root)}`,
    show: !flag('--screenshot'),
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, sandbox: true, nodeIntegration: false, spellcheck: false, backgroundThrottling: !flag('--screenshot') },
  });
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (e, url) => { if (!url.startsWith(`${ORIGIN}/`)) e.preventDefault(); });
  win.on('focus', () => send('working-changed'));
  win.loadURL(`${ORIGIN}/index.html`);
  if (flag('--screenshot')) win.webContents.once('did-finish-load', () => screenshot(arg('--screenshot')).catch(e => { console.error(e); app.exit(1); }));
});

app.on('window-all-closed', () => app.quit());

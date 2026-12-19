'use strict';
// One request handler shared by the VS Code panel, the desktop app and the
// tests: handle(method, params) -> result. Hosts only move messages.

const fs = require('fs');
const path = require('path');
const P = require('./plan');
const G = require('./git');
const C = require('./claude');
const SUB = require('./subtasks');
const R = require('./results');
const PE = require('./promptedits');
const D = require('./drift');
const SK = require('./skills');
const AR = require('./architecture');
const APP_ROOT = path.join(__dirname, '..');
const { parseDiff, fileSummaries } = require('./diff');
const { fromTrackerHtml, mergeKept } = require('./importer');

const SHA_RE = /^[0-9a-f]{4,40}$/i;

function bad(msg) { const e = new Error(msg); e.code = 'BAD_REQUEST'; return e; }
function needSha(sha) { if (!SHA_RE.test(String(sha || ''))) throw bad('Not a commit id.'); return String(sha); }
function relPath(p) {
  const s = String(p || '').replace(/\\/g, '/');
  if (!s || s.startsWith('/') || /^[a-z]:/i.test(s) || s.split('/').includes('..')) throw bad('Not a project file path.');
  return s;
}

function createService({ root, settings = () => ({}) }) {
  root = path.resolve(root);
  const getSettings = typeof settings === 'function' ? settings : () => settings;

  function repoDir(plan) {
    const p = plan && plan.repo ? path.resolve(root, plan.repo) : root;
    return fs.existsSync(p) ? p : root;
  }
  async function top(plan) {
    const i = await G.info(repoDir(plan));
    return i.isRepo ? i.top : null;
  }
  function loadOrNull() { return P.exists(root) ? P.load(root) : null; }
  function helpers(plan) { return SUB.findHelpers([plan ? repoDir(plan) : root, root]); }
  function needTask(plan, id) {
    const t = plan.tasks.find(x => x.id === id);
    if (!t) throw bad(`No task ${id}.`);
    return t;
  }
  // workers still on a task that is open, seen in the last day
  const MAX_WORKERS = 24, PER_TASK = 6, WORKER_KEEP = 24 * 3600000;
  function liveWorkers(plan) {
    return (Array.isArray(plan.workers) ? plan.workers : [])
      .filter(w => w && w.id && w.task && Date.now() - Date.parse(w.at) < WORKER_KEEP && plan.tasks.some(t => t.id === w.task && t.status !== 'done'))
      .map(w => ({ id: String(w.id), n: Math.max(1, Math.round(+w.n) || 1), name: String(w.name || '').slice(0, 40), task: String(w.task), at: String(w.at), since: String(w.since || w.at) }))
      .slice(0, MAX_WORKERS);
  }
  function needStep(task, id) {
    const s = (task.subtasks || []).find(x => x.id === id);
    if (!s) throw bad(`${task.id} has no step ${id}.`);
    return s;
  }
  // tracked files of the repo, for finding a file named only by its name
  let tracked = { at: 0, dir: '', files: [] };
  async function trackedFiles(dir, fresh = false) {
    if (!fresh && tracked.dir === dir && Date.now() - tracked.at < 60000) return tracked.files;
    let files = [];
    try { files = (await G.git(dir, ['ls-files', '--cached', '--others', '--exclude-standard'])).split(/\r?\n/).filter(Boolean); } catch { files = []; }
    tracked = { at: Date.now(), dir, files };
    return files;
  }
  function readInside(dir, rel) {
    const abs = path.resolve(dir, rel);
    if (!abs.startsWith(dir + path.sep)) return null;
    try {
      const st = fs.statSync(abs);
      if (!st.isFile() || st.size > 4 * 1024 * 1024) return null;
      return fs.readFileSync(abs, 'utf8');
    } catch { return null; }
  }

  // the project map (core/architecture.js, no model): kept on the plan so the board shows it without a rescan.
  // It reads git's list as it is now (with fresh: false, as of the last minute, for a board load), cut to the
  // board's own folder when that is below the top of the repo. The owner's type comes from the plan's map, or
  // from `from`, the map of the plan being replaced.
  async function mapNow(plan, { override, from, fresh = true } = {}) {
    const dir = repoDir(plan), t = await top(plan), a = from || (plan && plan.architecture) || {};
    const rel = t ? path.relative(t, dir).replace(/\\/g, '/') : '', under = rel ? `${rel}/` : '';
    const files = t && (await trackedFiles(t, fresh)).filter(f => f.startsWith(under)).map(f => f.slice(under.length));
    return AR.map(dir, { files, override: override === undefined ? a.override : override });
  }

  // a few facts about a folder, so Claude starts from what git and the project map already know
  async function projectFacts(dir, map) {
    const out = [];
    try {
      const names = fs.readdirSync(dir, { withFileTypes: true }).filter(e => !/^(\.git|node_modules|\.throughline|Library|Temp|obj|bin|dist|build)$/i.test(e.name)).slice(0, 40);
      out.push(`Top level: ${names.map(e => (e.isDirectory() ? `${e.name}/` : e.name)).join(', ')}`);
    } catch { /* unreadable */ }
    const gi = await G.info(dir);
    if (gi.isRepo) {
      const files = await trackedFiles(gi.top);
      const ext = {};
      for (const f of files) { const e = path.extname(f).toLowerCase() || '(none)'; ext[e] = (ext[e] || 0) + 1; }
      out.push(`Git: branch ${gi.branch}, ${files.length} files. Most common: ${Object.entries(ext).sort((a, b) => b[1] - a[1]).slice(0, 8).map(([e, k]) => `${e} ${k}`).join(', ')}`);
      try {
        const log = await G.log(gi.top, { limit: 15 });
        if (log.length) out.push(`Recent commits:\n${log.map(c => `- ${c.date.slice(0, 10)} ${c.subject}`).join('\n')}`);
      } catch { /* no history */ }
    } else out.push('Not a git repository.');
    if (map) out.push(AR.facts(map));
    return out.join('\n');
  }

  // ---------------------------------------------------------------- steps for chosen tasks, in the background
  // The board writes steps and prompts only for the tasks the owner ticks (about $1-2 each), one task at a time,
  // saving each as it lands. One queue per board: the host that starts it (the desktop app or VS Code, both may
  // be open) holds .throughline/autoplan.json while it works; the others read it. Their Stop is a file of its own,
  // autoplan.stop, which only the queue's host removes, so no save of the queue can overwrite it.
  const AUTO = () => path.join(P.planDir(root), 'autoplan.json'), STOP = () => path.join(P.planDir(root), 'autoplan.stop');
  const STALE = 20 * 60000;
  let job = null;
  const alive = pid => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };
  const unstop = () => { try { fs.rmSync(STOP(), { force: true }); } catch { /* locked: the next start removes it */ } };
  function readAuto() { try { return JSON.parse(fs.readFileSync(AUTO(), 'utf8')); } catch { return null; } }
  function writeAuto(st) {
    fs.mkdirSync(P.planDir(root), { recursive: true });
    const tmp = `${AUTO()}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(st, null, 2));
    P.renameRetry(tmp, AUTO());
  }
  function autoState() {
    const st = job ? job.st : readAuto();
    if (!st) return { running: false, queue: [], current: [], done: [], failed: [], cost: 0 };
    const live = st.running && (st.pid === process.pid ? !!job : alive(st.pid)) && Date.now() - Date.parse(st.updatedAt) < STALE;
    return { ...st, running: !!live };
  }
  const unplanned = plan => plan.tasks.filter(t => t.status !== 'done' && !(t.subtasks && t.subtasks.length));
  // Due now: tasks that start by tomorrow. The picker marks them, since a prompt written days ahead goes
  // stale, and a fifth of the prompts written ahead were never run (review of 2026-12-02).
  const dueSoon = plan => unplanned(plan).filter(t => !(Number(t.start) > Number(plan.today || 1) + 1));
  // Which of a step's files were committed to after its prompt was written. One git call, no model.
  async function changedSince(plan, step) {
    if (!step.promptAt || step.status === 'done' || !(step.files || []).length) return [];
    try {
      const dir = (await top(plan)) || repoDir(plan);
      // git keeps whole seconds: G.committedSince counts only commits in a later second than the prompt
      return ((await G.committedSince(dir, step.promptAt, step.files)) || []).slice(0, 8);
    } catch { return []; }
  }
  // A step was just marked done: write its done row to the result log, with what git can say about it
  // (files committed to while it was worked on, and which of them its file list does not name). No model.
  // Never fails the status change; without git or a prompt time the row has no touched/outside.
  async function recordDone(taskId, stepId, by) {
    try {
      const plan = P.load(root);
      const task = needTask(plan, taskId);
      const step = needStep(task, stepId);
      const start = R.windowStart(task, step);
      const dir = start ? await top(plan) : null;
      const touched = dir ? await G.committedSince(dir, start.at) : null;
      const row = R.recordDone(root, { task: taskId, step: stepId, by, promptAt: step.promptAt, files: step.files, ...(touched ? { since: start.at, sinceFrom: start.from, touched } : {}) });
      return row.touched ? { touched: row.touched, outside: row.outside } : {};
    } catch { return {}; }
  }
  async function runQueue(j) {
    const st = j.st;
    const save = () => { if (fs.existsSync(STOP())) j.stop = st.stopAsked = true; st.updatedAt = new Date().toISOString(); try { writeAuto(st); } catch { /* the next save tries again */ } };
    const beat = setInterval(save, 60000);
    try {
      while (!j.stop && st.queue.length) {
        const now = P.load(root);
        const id = st.queue.shift();
        const t = now.tasks.find(x => x.id === id);
        if (!t || t.status === 'done' || (t.subtasks && t.subtasks.length)) { save(); continue; } // planned meanwhile
        st.current = [id];
        save();
        try {
          const r = await methods['claude.breakdown']({ taskId: id, goal: t.stepsGoal || '' });
          st.done.push({ id, steps: r.ids.length, cost: r.cost || 0 });
          st.cost = Math.round((st.cost + (r.cost || 0)) * 100) / 100;
        } catch (e) {
          st.failed.push({ id, error: String(e.message || e).slice(0, 200) });
        }
        st.current = [];
        save();
      }
    } finally {
      clearInterval(beat);
      st.running = false;
      st.stopped = !!j.stop;
      st.finishedAt = new Date().toISOString();
      save();
      job = null;
      unstop();
    }
  }

  // what the board may set on a step by hand
  function stepInput(s) {
    const list = v => (Array.isArray(v) ? v : String(v || '').split(/\r?\n/)).map(x => String(x).trim()).filter(Boolean);
    const out = { name: String(s.name).trim() };
    if (s.id) out.id = String(s.id);
    for (const k of ['lang', 'agent', 'skill', 'prompt', 'note', 'verify']) if (s[k] !== undefined) out[k] = String(s[k]);
    if (s.files !== undefined) out.files = list(s.files).map(relPath);
    if (s.checks !== undefined) out.checks = list(s.checks);
    if (s.anchors !== undefined) out.anchors = Array.isArray(s.anchors) ? s.anchors.map(a => ({ ...a, file: relPath(a && a.file) })) : undefined;
    if (s.after !== undefined) out.after = Array.isArray(s.after) ? s.after.map(String) : undefined;
    if (s.est !== undefined) out.est = s.est && typeof s.est === 'object' ? { added: s.est.added, removed: s.est.removed } : undefined;
    if (s.status !== undefined) out.status = String(s.status);
    return out;
  }

  // The skills loop's free health check (core/skilllab.js health), for the Status page: lines a person should
  // read and the paid runs that are due. Never throws; a board without the lab shows nothing.
  function skillsHealth() {
    try {
      const L = require('./skilllab');
      const h = L.health(APP_ROOT, SK.active('step-prompter'), { logRoots: [root] });
      return { ok: h.ok, version: h.version, lines: h.lines, due: h.due.map(d => ({ what: d.what, why: d.why, cmd: d.cmd, cost: d.cost })), dueCost: h.dueCost };
    } catch { return null; }
  }

  // Runs one check command in the project folder through the shell, with a time limit. Returns the exit code
  // (null when it could not start or was stopped) and the last 2,000 characters of what it printed.
  function runCheck(cmd, cwd, ms = 120000) {
    return new Promise(resolve => {
      const { spawn } = require('child_process');
      let out = '', done = false, timedOut = false;
      const finish = (code) => { if (done) return; done = true; clearTimeout(t); resolve({ code, tail: out.slice(-2000), timedOut }); };
      let child;
      try { child = spawn(cmd, { cwd, shell: true, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] }); } catch (e) { return resolve({ code: null, tail: String(e.message || e), timedOut: false }); }
      const t = setTimeout(() => { timedOut = true; try { child.kill(); } catch { /* gone */ } finish(null); }, ms);
      child.stdout.on('data', d => { out += d; });
      child.stderr.on('data', d => { out += d; });
      child.on('error', e => { out += `\n${e.message}`; finish(null); });
      child.on('close', code => finish(Number.isInteger(code) ? code : null));
    });
  }

  function patchFile(change) {
    if (!change.patch) return null;
    const name = path.basename(change.patch);
    if (name !== change.patch.replace(/^diffs[\\/]/, '') || !/^[\w.-]+\.patch$/.test(name)) return null;
    const f = path.join(P.diffsDir(root), name);
    return fs.existsSync(f) ? f : null;
  }
  function patchText(change) {
    const f = patchFile(change);
    return f ? fs.readFileSync(f, 'utf8') : '';
  }

  async function changePatchText(plan, change) {
    let text = patchText(change);
    if (!text && change.commits.length) {
      const t = await top(plan);
      if (t) for (const sha of change.commits.filter(s => SHA_RE.test(s))) {
        try { text += await G.commitPatchText(t, sha); } catch { /* commit gone */ }
      }
    }
    return text;
  }

  async function state() {
    const plan = loadOrNull();
    const gitInfo = await G.info(plan ? repoDir(plan) : root);
    // the free prompt checks (word count, quoted line numbers) for each written step, by reference
    const promptFlags = {};
    if (plan) for (const t of plan.tasks) for (const s of t.subtasks || []) if (s.prompt) promptFlags[SUB.ref(t, s)] = SUB.promptFlags(s);
    return {
      root, name: path.basename(root), exists: !!plan, plan,
      stats: plan ? P.stats(plan) : null,
      metrics: plan ? P.metrics(plan) : null,
      git: gitInfo, claude: C.status(getSettings()), promptFlags, wordLimit: SUB.WORD_LIMIT,
      skillsHealth: skillsHealth(),
      // a plan's own map, or with none (no plan, a plan made before the map, or a map made with older rules) one
      // read now: cheap, and not saved
      map: AR.current(plan && plan.architecture) || await mapNow(plan, { fresh: false }).catch(() => null), projectTypes: AR.list,
      get mapFacts() { return AR.facts(this.map); }, // exactly what Claude gets from the map, for the welcome page
    };
  }

  const mutate = (fn, opts) => P.mutate(root, fn, opts);
  const chat = [];
  let chatSeq = 0;
  const MAX_CHAT = 80;

  const methods = {
    state,

    'plan.init': async ({ title, days } = {}) => {
      if (!P.exists(root)) { const p = P.blank({ title: title || path.basename(root), days: days || 14 }); p.architecture = await mapNow(p); P.save(root, p); }
      return state();
    },

    'plan.importTracker': async ({ html, overwrite = false }) => {
      if (P.exists(root) && !overwrite) throw bad('This folder already has a plan.');
      const imported = fromTrackerHtml(String(html || ''));
      const { missingDays } = imported;
      if (!imported.plan.tasks.length) throw bad('No tasks were found in that page. Is it a tracker page?');
      const old = loadOrNull(), plan = mergeKept(old, imported.plan);
      plan.architecture = await mapNow(plan, { from: old && old.architecture }); // a fresh map, the owner's type kept
      P.save(root, plan);
      return { missingDays, tasks: plan.tasks.length, changes: plan.changes.length };
    },

    'plan.save': ({ plan, rev }) => {
      if (!plan || typeof plan !== 'object') throw bad('No plan given.');
      mutate(p => {
        const next = P.normalize({ ...plan, rev: p.rev, changes: p.changes });
        Object.assign(p, next, { changes: p.changes });
      }, { expectRev: rev });
      return state();
    },

    'task.upsert': ({ task }) => {
      if (!task || !String(task.name || '').trim()) throw bad('A task needs a name.');
      const { result } = mutate(p => P.upsertTask(p, task));
      return { id: result };
    },
    'tasks.addMany': ({ tasks }) => {
      if (!Array.isArray(tasks)) throw bad('No tasks given.');
      const { result } = mutate(p => tasks.map(t => P.upsertTask(p, { ...t, id: undefined })));
      return { ids: result };
    },
    'task.status': ({ id, status }) => {
      if (!P.STATUSES.includes(status)) throw bad('Unknown status.');
      mutate(p => {
        const t = p.tasks.find(x => x.id === id);
        if (!t) throw bad(`No task ${id}.`);
        const now = new Date().toISOString();
        // time tracking: when work started and when it was finished
        if (status === 'active' && !t.startedAt) t.startedAt = now;
        if (status === 'done' && t.status !== 'done') t.doneAt = now;
        if (status !== 'done') delete t.doneAt;
        t.status = status;
      });
      return { ok: true };
    },
    'task.remove': ({ id }) => {
      mutate(p => {
        p.tasks = p.tasks.filter(t => t.id !== id);
        for (const c of p.changes) c.tasks = c.tasks.filter(x => x !== id);
      });
      return { ok: true };
    },

    'status.update': (s = {}) => {
      mutate(p => {
        if (s.goal !== undefined) p.goal = String(s.goal).trim().slice(0, 2000);
        if (s.today !== undefined) p.today = Math.max(1, Math.min(p.days, Math.round(+s.today) || p.today));
        if (s.dayState !== undefined && P.DAY_STATES.includes(s.dayState)) p.dayState = s.dayState;
        if (s.latest !== undefined) p.latest = String(s.latest);
        if (Array.isArray(s.waiting)) p.waiting = s.waiting.map(String).filter(x => x.trim());
      });
      return { ok: true };
    },

    'change.upsert': ({ change }) => {
      if (!change || !String(change.title || '').trim()) throw bad('A change needs a title.');
      const { result } = mutate(p => {
        const old = p.changes.find(c => c.id === change.id);
        // the board may edit words and task links; files, patch and commits stay as logged
        const keep = old ? { files: old.files, patch: old.patch, commits: old.commits } : {};
        return P.upsertChange(p, { ...change, ...keep });
      });
      return { id: result };
    },
    'change.remove': ({ id }) => {
      let patch = null;
      mutate(p => { const c = p.changes.find(x => x.id === id); if (c) patch = patchFile(c); p.changes = p.changes.filter(x => x.id !== id); });
      if (patch) fs.unlinkSync(patch);
      return { ok: true };
    },

    // Snapshot the uncommitted diff (all of it, or chosen files) into a change note.
    'change.logWorking': async ({ title, summary = '', what = '', why = '', tasks = [], steps, paths = [], by = 'owner', complete = [], minutes }) => {
      if (!String(title || '').trim()) throw bad('A change needs a title.');
      const plan = P.load(root);
      const t = await top(plan);
      if (!t) throw bad('This project is not a git repository, so there is no diff to log.');
      const { text, files, truncated } = await G.workingPatchText(t, paths.map(relPath));
      if (!files.length) throw bad('Nothing has changed since the last commit.');
      const parsed = parseDiff(text);
      const sums = fileSummaries(parsed);
      const seen = new Set(sums.map(f => f.path));
      for (const f of files) if (!seen.has(f.path)) sums.push({ path: f.path, status: f.status, added: f.added, removed: f.removed, binary: f.binary });
      const { result } = mutate(p => {
        const id = P.nextChangeId(p);
        fs.mkdirSync(P.diffsDir(root), { recursive: true });
        fs.writeFileSync(path.join(P.diffsDir(root), `${id}.patch`), text + (truncated ? '\n# [patch cut at 8 MB]\n' : ''), 'utf8');
        for (const tid of complete) { const tk = p.tasks.find(x => x.id === tid); if (tk) tk.status = 'done'; }
        return P.upsertChange(p, { id, title, summary, what, why, tasks, steps, files: sums, patch: `${id}.patch`, by, minutes });
      });
      return { id: result };
    },

    'change.logCommit': async ({ sha, title, summary = '', what = '', why = '', tasks = [], steps, by = 'owner', minutes }) => {
      sha = needSha(sha);
      const plan = P.load(root);
      const t = await top(plan);
      if (!t) throw bad('Not a git repository.');
      const files = await G.commitFiles(t, sha);
      const parsed = parseDiff(await G.commitPatchText(t, sha));
      const ranges = Object.fromEntries(fileSummaries(parsed).map(f => [f.path, f.ranges]));
      const [fullSha, subject] = (await G.git(t, ['log', '-n1', '--pretty=format:%H%x1f%s', sha])).split('\x1f');
      const { result } = mutate(p => P.upsertChange(p, {
        title: title || subject, summary, what, why, tasks, steps, by, minutes,
        commits: [fullSha], files: files.map(f => ({ ...f, ranges: ranges[f.path] })),
      }));
      return { id: result };
    },

    // Files and changed lines for one change note.
    'change.patch': async ({ id, path: file }) => {
      const plan = P.load(root);
      const change = plan.changes.find(c => c.id === id);
      if (!change) throw bad(`No change ${id}.`);
      const text = await changePatchText(plan, change);
      const files = parseDiff(text);
      if (file) return { file: files.find(f => f.path === file || f.oldPath === file) || null };
      return { files };
    },

    'git.working': async () => {
      const plan = loadOrNull();
      const t = await top(plan);
      if (!t) return { isRepo: false, files: [] };
      const w = await G.workingFiles(t);
      return { isRepo: true, ...w };
    },
    'git.workingFile': async ({ path: file, untracked }) => {
      const t = await top(loadOrNull());
      if (!t) throw bad('Not a git repository.');
      return { file: await G.workingFilePatch(t, relPath(file), { untracked: !!untracked }) };
    },
    'git.log': async ({ limit = 40 } = {}) => {
      const plan = loadOrNull();
      const t = await top(plan);
      if (!t) return { isRepo: false, commits: [] };
      const commits = await G.log(t, { limit: Math.min(200, +limit || 40) });
      const linked = {};
      if (plan) for (const c of plan.changes) for (const s of c.commits) linked[s] = c.id;
      for (const c of commits) c.change = linked[c.sha] || null;
      return { isRepo: true, commits };
    },
    'git.commitFiles': async ({ sha }) => {
      const t = await top(loadOrNull());
      return { files: await G.commitFiles(t, needSha(sha)) };
    },
    'git.commitFile': async ({ sha, path: file }) => {
      const t = await top(loadOrNull());
      return { file: await G.commitFilePatch(t, needSha(sha), relPath(file)) };
    },

    'claude.status': () => C.status(getSettings()),

    'claude.draftWorking': async ({ paths = [], hint = '' } = {}) => {
      const plan = P.load(root);
      const t = await top(plan);
      if (!t) throw bad('Not a git repository.');
      const { text, files } = await G.workingPatchText(t, paths.map(relPath));
      if (!files.length) throw bad('Nothing has changed since the last commit.');
      return C.draftChange({ cwd: t, plan, patch: text || files.map(f => `${f.status} ${f.path}`).join('\n'), settings: getSettings(), hint });
    },
    'claude.draftCommit': async ({ sha, hint = '' }) => {
      const plan = P.load(root);
      const t = await top(plan);
      const text = await G.commitPatchText(t, needSha(sha));
      return C.draftChange({ cwd: t, plan, patch: text, settings: getSettings(), hint });
    },
    // Questions and answers stay for the whole session (until this window or
    // app closes), also when the board panel is closed and opened again. They
    // are kept in memory only, never written to disk.
    'chat.list': () => ({ items: chat }),
    'chat.clear': () => { chat.splice(0, chat.length, ...chat.filter(c => c.pending)); return { items: chat }; },
    'claude.ask': async ({ question, changeId, taskId }) => {
      if (!String(question || '').trim()) throw bad('Ask a question first.');
      const plan = P.load(root);
      const change = changeId ? plan.changes.find(c => c.id === changeId) : null;
      const task = taskId ? plan.tasks.find(x => x.id === taskId) : null;
      const item = {
        id: ++chatSeq, at: new Date().toISOString(), kind: change ? 'change' : task ? 'task' : 'plan',
        ref: change ? change.id : task ? task.id : '', label: change ? change.title : task ? task.name : '',
        q: String(question).trim(), a: '', cost: 0, pending: true, err: false,
      };
      const history = chat.filter(c => !c.pending && !c.err && c.kind === item.kind && c.ref === item.ref).slice(-3);
      chat.push(item);
      while (chat.length > MAX_CHAT) chat.shift();
      try {
        const t = (await top(plan)) || root;
        const patch = change ? await changePatchText(plan, change) : '';
        const r = await C.ask({ cwd: t, plan, question: item.q, change, task, patch, settings: getSettings(), history });
        item.a = r.answer; item.cost = r.cost || 0;
        return { ...r, id: item.id };
      } catch (e) {
        item.err = true; item.a = String(e.message || e);
        throw e;
      } finally { item.pending = false; }
    },
    // Claude estimates lines and hours for unfinished tasks (and finished ones
    // with no logged lines); the estimates are saved on the tasks.
    'claude.estimate': async ({ ids } = {}) => {
      const plan = P.load(root);
      const t = (await top(plan)) || root;
      const M = P.metrics(plan);
      const pick = Array.isArray(ids) && ids.length;
      // finished tasks cost nothing: they are only estimated when named
      const want = plan.tasks.filter(x => (pick ? ids.includes(x.id) : x.status !== 'done'));
      if (!want.length) return { estimates: [], note: 'Every open task is finished, so there is nothing to estimate.' };
      const r = await C.estimateTasks({ cwd: t, plan, tasks: want, settings: getSettings() });
      mutate(p => {
        for (const e of r.estimates) {
          const tk = p.tasks.find(x => x.id === e.id);
          if (tk) tk.estimate = P.normEstimate({ lines: e.lines, hours: e.hours, by: 'claude', note: e.note });
        }
      });
      return r;
    },
    // ---------------------------------------------------------------- steps inside a task
    // Agents and skills a step may name (the project's .claude folders and the built-in ones).
    'helpers.list': () => helpers(loadOrNull()),

    'subtask.upsert': async ({ taskId, step }) => {
      if (!step || !String(step.name || '').trim()) throw bad('A step needs a name.');
      // the owner's own change to a prompt Claude or the board wrote is logged for the prompt tuner (never blocks the save)
      let was = null, wasStatus;
      try {
        const o = step.id && ((needTask(P.load(root), taskId).subtasks || []).find(x => x.id === String(step.id)));
        if (o) wasStatus = o.status;
        if (o && o.prompt && step.prompt !== undefined && String(step.prompt) !== o.prompt) was = o;
      } catch { /* logging only */ }
      const { result } = mutate(p => SUB.upsert(needTask(p, taskId), stepInput(step), 'owner'));
      if (was) { try { const i = R.skillInfo(); PE.record(root, { task: taskId, step: was.id, before: was.prompt, after: String(step.prompt), fromGenerated: was.promptBy !== 'owner', skill: i.skill, skillVersion: i.skillVersion, model: getSettings().model }); } catch { /* logging only */ } }
      // marked done in the edit dialog: the same done row as the status menu writes
      if (wasStatus !== undefined && wasStatus !== 'done' && step.status === 'done') await recordDone(taskId, result, 'owner');
      return { id: result };
    },
    // keep the steps the board drafted (from the task or its change notes) as the task's own
    'subtask.keepDrafts': ({ taskId, steps }) => {
      if (!Array.isArray(steps) || !steps.length) throw bad('No steps to keep.');
      mutate(p => {
        const t = needTask(p, taskId);
        if (t.subtasks && t.subtasks.length) throw bad(`${taskId} already has steps.`);
        t.subtasks = SUB.normalize(steps.slice(0, SUB.MAX_STEPS).map((s, i) => {
          const one = stepInput({ ...s, name: String(s.name || `Step ${i + 1}`), after: undefined, status: undefined });
          const act = s.actual && typeof s.actual === 'object' ? { added: +s.actual.added || 0, removed: +s.actual.removed || 0 } : undefined;
          return { ...one, id: `S${i + 1}`, status: SUB.STATUSES.includes(s.status) ? s.status : 'todo', actual: act, promptBy: 'board' };
        }));
      });
      return { ok: true };
    },
    'subtask.remove': ({ taskId, stepId }) => {
      mutate(p => { const t = needTask(p, taskId); needStep(t, stepId); SUB.remove(t, stepId); });
      return { ok: true };
    },
    // Marking a step is never refused, but one started or finished before the
    // steps it follows comes back with a warning for whoever marked it.
    'subtask.status': async ({ taskId, stepId, status, by = 'owner' }) => {
      if (!SUB.STATUSES.includes(status)) throw bad('Unknown step status.');
      const who = by === 'claude' ? 'claude' : 'owner';
      let became = false;
      const { result } = mutate(p => {
        const t = needTask(p, taskId);
        const s = needStep(t, stepId);
        became = status === 'done' && s.status !== 'done';
        SUB.setStatus(s, status, who);
        const early = status === 'todo' ? [] : SUB.notDone(t.subtasks, s);
        const out = [];
        if (early.length) out.push(`${taskId}.${stepId} comes after ${early.join(', ')}, which ${early.length === 1 ? 'is' : 'are'} not done yet.`);
        if (s.held && status !== 'todo') out.push(`Its prompt is not written yet: it waits on the result of ${s.waitsOn.join(', ')}.`);
        return out.join(' ');
      });
      // finished just now: the done row (files git saw) goes to the result log
      const outcome = became ? await recordDone(taskId, stepId, who) : undefined;
      return { ok: true, warn: result || undefined, ...(outcome ? { outcome } : {}) };
    },
    // What came of a step: a line or two and whether its done-when was met.
    // The prompts of the steps after it are written from this.
    'subtask.result': ({ taskId, stepId, text, met, fault, by = 'owner' }) => {
      const previous = (needStep(needTask(P.load(root), taskId), stepId).result) || undefined;
      mutate(p => SUB.setResult(needStep(needTask(p, taskId), stepId), { text: text === undefined ? undefined : String(text), met: met === true ? true : met === false ? false : met === null ? null : undefined, fault: SUB.FAULTS.includes(fault) ? fault : undefined }, by === 'claude' ? 'claude' : 'owner'));
      const s = needStep(needTask(P.load(root), taskId), stepId);
      R.recordResult(root, { task: taskId, step: stepId, text: (s.result || {}).text, met: (s.result || {}).met, fault: (s.result || {}).fault, by: by === 'claude' ? 'claude' : 'owner', previous });
      return { ok: true };
    },
    // The board runs the step's verify command itself and records met from its exit code, by "check".
    // This is the one result nobody wrote: not the agent that did the work, not the owner reading its report.
    // It runs only on this call (the owner's click, or tools/board.js), never on its own.
    'subtask.verify': async ({ taskId, stepId }) => {
      const plan = P.load(root);
      const s = needStep(needTask(plan, taskId), stepId);
      if (!s.verify) throw bad(`${taskId}.${stepId} has no check command. Add one with Edit (Check command).`);
      const cwd = (await top(plan)) || root;
      const run = await runCheck(s.verify, cwd);
      const previous = s.result || undefined;
      const met = run.code === 0;
      mutate(p => SUB.setResult(needStep(needTask(p, taskId), stepId), { met, check: { cmd: s.verify, code: run.code, at: new Date().toISOString(), tail: run.tail } }, 'check'));
      const r = needStep(needTask(P.load(root), taskId), stepId).result || {};
      R.recordResult(root, { task: taskId, step: stepId, text: r.text, met, fault: r.fault, by: 'check', previous, check: { cmd: s.verify, code: run.code } });
      return { met, code: run.code, tail: run.tail, timedOut: run.timedOut, disagrees: previous && previous.met !== undefined && previous.met !== met ? previous.by : undefined };
    },
    // Who is working where. One worker is one terminal window today (later a
    // person sharing the board). It joins a task, says it is still there now
    // and then, and leaves; the board shows one figure for each. Kept in the
    // plan so every open board sees it at once.
    'results.summary': () => ({ steps: R.steps(root).length, bySkill: R.summary(root) }),
    'worker.list': () => { const p = loadOrNull(); return { workers: p ? liveWorkers(p) : [] }; },
    'worker.join': ({ id, name, taskId }) => {
      const { result } = mutate(p => {
        const t = needTask(p, taskId);
        if (t.status === 'done') throw bad(`${taskId} is finished, so nobody is put on it.`);
        const list = liveWorkers(p);
        const now = new Date().toISOString();
        let w = id ? list.find(x => x.id === String(id)) : null;
        if (!w) {
          if (list.length >= MAX_WORKERS) throw bad(`The board shows at most ${MAX_WORKERS} workers.`);
          let n = 1;
          while (list.some(x => x.n === n)) n++;
          w = { id: id ? String(id).slice(0, 60) : `w${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, n, name: `Window ${n}`, since: now };
          list.push(w);
        }
        if (w.task !== taskId && list.filter(x => x.task === taskId).length >= PER_TASK) throw bad(`${taskId} already has ${PER_TASK} workers.`);
        if (name) w.name = String(name).trim().slice(0, 40) || w.name;
        w.task = taskId; w.at = now;
        p.workers = list;
        return w;
      });
      return { id: result.id, n: result.n, name: result.name };
    },
    // still there: moves the time on (at most one write a minute)
    'worker.touch': ({ id }) => {
      const p = loadOrNull();
      const w = p && liveWorkers(p).find(x => x.id === String(id));
      if (!w) return { ok: false };
      if (Date.now() - Date.parse(w.at) < 60000) return { ok: true };
      mutate(q => { const list = liveWorkers(q); const x = list.find(y => y.id === w.id); if (x) x.at = new Date().toISOString(); q.workers = list; });
      return { ok: true };
    },
    'worker.leave': ({ id }) => {
      mutate(p => { const list = liveWorkers(p).filter(x => x.id !== String(id)); if (list.length) p.workers = list; else delete p.workers; });
      return { ok: true };
    },
    // The task's own finish line, apart from its steps: met, not met, or not said.
    'task.goal': ({ id, met }) => {
      mutate(p => {
        const t = needTask(p, id);
        if (met === true || met === false) t.goalMet = met; else delete t.goalMet;
      });
      return { ok: true };
    },
    // A change the owner wants in a step: kept for Claude to fold in, or added
    // to the prompt word for word (mode "append").
    'subtask.request': ({ taskId, stepId, text = '', mode = 'save' }) => {
      let was = null; // "add word for word" changes the prompt: the prompt tuner records it
      if (mode === 'append') { try { const o = needStep(needTask(P.load(root), taskId), stepId); was = { prompt: o.prompt, by: o.promptBy, asked: [...o.requests.filter(q => !q.applied).map(q => q.text), ...(String(text).trim() ? [String(text).trim()] : [])] }; } catch { /* logging only */ } }
      mutate(p => {
        const s = needStep(needTask(p, taskId), stepId);
        if (String(text).trim()) SUB.addRequest(s, String(text));
        else if (mode !== 'append') throw bad('Write the change you want first.');
        if (mode === 'append' && !SUB.appendRequests(s)) throw bad('There is no change to add.');
      });
      if (was && was.prompt) { try { const s = needStep(needTask(P.load(root), taskId), stepId), i = R.skillInfo(); PE.record(root, { task: taskId, step: stepId, before: was.prompt, after: s.prompt, via: 'append', requests: was.asked, fromGenerated: was.by !== 'owner', skill: i.skill, skillVersion: i.skillVersion, model: getSettings().model }); } catch { /* logging only */ } }
      return { ok: true };
    },
    'subtask.dropRequest': ({ taskId, stepId, at }) => {
      mutate(p => {
        const s = needStep(needTask(p, taskId), stepId);
        s.requests = s.requests.filter(r => r.applied || r.at !== at);
      });
      return { ok: true };
    },
    'subtask.undo': ({ taskId, stepId }) => {
      mutate(p => {
        try { SUB.undo(needStep(needTask(p, taskId), stepId)); } catch (e) { throw e.code ? e : bad(e.message); }
      });
      return { ok: true };
    },
    // left: open tasks with no steps (the picker's list); due: those of them that start by tomorrow
    'auto.status': () => {
      const plan = loadOrNull();
      return { ...autoState(), left: plan ? unplanned(plan).map(t => t.id) : [], due: plan ? dueSoon(plan).map(t => t.id) : [] };
    },
    // start (or join) the background queue for exactly the tasks chosen; with no ids nothing is written
    'auto.start': ({ ids } = {}) => {
      if (!Array.isArray(ids) || !ids.length) throw bad('Choose the tasks to write prompts for first.');
      const joined = () => ({ ...methods['auto.status'](), joined: true }); // another window's queue: ids not added
      if (autoState().running) return joined();
      if (!C.status(getSettings()).available) throw bad('Claude Code is not available here, so prompts cannot be written.');
      const want = new Set(ids.map(String));
      const queue = unplanned(P.load(root)).filter(t => want.has(t.id)).map(t => t.id);
      if (!queue.length) throw bad('Those tasks are finished or already have steps, so there is nothing to write.');
      const now = new Date().toISOString();
      const st = { running: true, pid: process.pid, startedAt: now, updatedAt: now, total: queue.length, queue, current: [], done: [], failed: [], cost: 0 };
      try {
        fs.mkdirSync(P.planDir(root), { recursive: true });
        fs.writeFileSync(AUTO(), JSON.stringify(st, null, 2), { flag: 'wx' });
      } catch {
        if (autoState().running) return joined(); // another host took it meanwhile
        writeAuto(st); // an old, finished or dead queue
      }
      unstop(); // a Stop left from an earlier queue
      job = { st, stop: false };
      runQueue(job);
      return methods['auto.status']();
    },
    // the queue ends after the task in hand; until then it still runs, marked stopAsked, so no second one starts
    'auto.stop': () => {
      if (job) job.stop = job.st.stopAsked = true;
      else { const st = readAuto(); if (st && st.running) { fs.writeFileSync(STOP(), ''); writeAuto({ ...st, stopAsked: true }); } }
      return { ok: true };
    },

    // Where a step's change goes, with the lines as they are now in the
    // working tree (a few around each place), and which of its files exist.
    'code.forStep': async ({ taskId, stepId }) => {
      const plan = P.load(root);
      const step = needStep(needTask(plan, taskId), stepId);
      const dir = (await top(plan)) || repoDir(plan);
      const files = await trackedFiles(dir);
      const find = name => {
        const n = String(name).replace(/\\/g, '/');
        if (n.includes('/') && fs.existsSync(path.join(dir, n))) return n;
        const base = n.split('/').pop().toLowerCase();
        const hits = files.filter(f => f.toLowerCase() === n.toLowerCase() || f.split('/').pop().toLowerCase() === base);
        return hits.find(f => f.toLowerCase().endsWith(n.toLowerCase())) || hits[0] || (fs.existsSync(path.join(dir, n)) ? n : null);
      };
      const anchors = SUB.anchorsOf(step).map(a => {
        let rel;
        try { rel = find(relPath(a.file)); } catch { rel = null; }
        const text = rel ? readInside(dir, rel) : null;
        if (text === null) return { ...a, path: rel, missing: true };
        const all = text.split(/\r?\n/);
        const lo = Math.max(1, a.line - 3);
        const hi = Math.min(all.length, Math.max(a.end, a.line) + 3, lo + 44);
        return { ...a, path: rel, total: all.length, lines: all.slice(lo - 1, hi).map((s, i) => ({ n: lo + i, s: s.slice(0, 400) })) };
      });
      return { anchors, files: step.files.map(f => ({ path: f, exists: fs.existsSync(path.join(dir, f)) })) };
    },

    // The text a coding agent gets: one step, or every step in order.
    'subtask.prompt': async ({ taskId, stepId }) => {
      const p = P.load(root);
      const t = needTask(p, taskId);
      if (!stepId) {
        if (!t.subtasks) throw bad(`${taskId} has no steps yet.`);
        return { text: SUB.promptForAll(p, t) };
      }
      const step = needStep(t, stepId);
      // files committed to after the prompt was written: its quoted facts may be out of date
      const changed = await changedSince(p, step);
      const note = changed.length
        ? `Note from the board: ${changed.length === 1 ? 'this file has' : 'these files have'} been committed to since this prompt was written (${String(step.promptAt).slice(0, 10)}): ${changed.join(', ')}. Check every fact the prompt quotes about ${changed.length === 1 ? 'it' : 'them'} against the file first.\n\n`
        : '';
      return { text: note + SUB.promptFor(p, t, step), changed, note };
    },

    // Claude reads the code and breaks a task into steps, each with its own
    // prompt. Steps already done stay; the rest are replaced.
    //
    // Finished work costs nothing unless the owner asks: a finished task is
    // only planned with `improve`, which plans the improvement alone, keeps
    // what is there and opens the task again (paused, until someone starts).
    'claude.breakdown': async ({ taskId, goal = '', improve = false }) => {
      const plan = P.load(root);
      const task = needTask(plan, taskId);
      const finished = task.status === 'done';
      if (finished && !improve) throw bad(`${taskId} is finished, so no Claude usage is spent on it. Choose "Improve with Claude" to plan an improvement.`);
      const cwd = (await top(plan)) || root;
      const want = String(goal || '').trim();
      const prefs = PE.preferenceLines(root); // the owner's standing preferences (prompt tuner), in their words
      const r = await C.breakdownTask({ cwd, plan, task, goal: want, helpers: helpers(plan), settings: getSettings(), improve: finished, prefs, lessons: R.lessons(root) });
      const { result } = mutate(p => {
        const t = needTask(p, taskId);
        if (finished) for (const s of t.subtasks || []) if (s.status !== 'done') SUB.setStatus(s, 'done'); // nothing finished is dropped
        const ids = SUB.replacePlanned(t, r.steps, 'claude');
        t.stepsGoal = want || undefined;
        t.stepsNote = r.note || undefined;
        if (finished && t.status === 'done') { t.status = 'paused'; delete t.doneAt; }
        return ids;
      });
      {
        const t = needTask(P.load(root), taskId);
        const info = R.skillInfo();
        for (const id of result) { const s = t.subtasks.find(x => x.id === id); if (s && !s.held) R.recordPrompt(root, { task: taskId, step: id, prompt: s.prompt, by: 'claude', model: r.model || getSettings().model, skill: info, prefs: PE.preferenceLines(root).length }); }
      }
      // the model that wrote these prompts against the rules it was tested on (core/drift.js): a line, never a stop
      const flags = SUB.flagLines(needTask(P.load(root), taskId));
      try { const d = D.drift(root, path.join(SK.ROOT, SK.active('step-prompter')), r.model); if (!d.ok) flags.push(d.message); } catch { /* drift is advice */ }
      return { ids: result, note: r.note, cost: r.cost, reopened: finished, model: r.model, flags };
    },
    // Claude rewrites one step's prompt with the changes the owner asked for.
    // A finished step is left as it is unless the owner asks (`improve`).
    'claude.refineStep': async ({ taskId, stepId, request = '', improve = false }) => {
      {
        const tk = needTask(P.load(root), taskId);
        const s = needStep(tk, stepId);
        // a step is finished when it is marked done, or when its whole task is
        if ((s.status === 'done' || tk.status === 'done') && !improve) throw bad(`${taskId}.${stepId} is finished, so its prompt is left as it is. Choose "Improve this finished step" to rewrite it.`);
        // a held step is written from a result, so the result has to exist first
        const open = s.held ? (s.waitsOn || []).filter(id => (tk.subtasks.find(x => x.id === id) || {}).status !== 'done') : [];
        if (open.length) throw bad(`${taskId}.${stepId} waits on the result of ${open.join(', ')}, which ${open.length === 1 ? 'is' : 'are'} not done yet. Nothing is spent on writing it from a guess.`);
      }
      if (String(request).trim()) mutate(p => SUB.addRequest(needStep(needTask(p, taskId), stepId), String(request)));
      const plan = P.load(root);
      const task = needTask(plan, taskId);
      const step = needStep(task, stepId);
      const handled = step.requests.filter(q => !q.applied);
      const before = { prompt: step.prompt, by: step.promptBy };
      const cwd = (await top(plan)) || root;
      const prefs = PE.preferenceLines(root);
      const r = await C.refineStep({ cwd, plan, task, step, helpers: helpers(plan), settings: getSettings(), prefs });
      mutate(p => SUB.applyRewrite(needStep(needTask(p, taskId), stepId), r, handled));
      { const s = needStep(needTask(P.load(root), taskId), stepId); R.recordPrompt(root, { task: taskId, step: stepId, prompt: s.prompt, by: 'claude', model: r.model || getSettings().model, skill: R.skillInfo(), prefs: prefs.length });
        // the prompt tuner runs only here, when the owner asked for changes (not for a plain sharpen or a held step)
        if (handled.length) { try { const i = R.skillInfo(); PE.record(root, { task: taskId, step: stepId, before: before.prompt, after: s.prompt, via: 'request', requests: handled.map(q => q.text), fromGenerated: before.by !== 'owner', skill: i.skill, skillVersion: i.skillVersion, model: getSettings().model }); } catch { /* logging only */ } } }
      return { note: r.note, cost: r.cost };
    },
    // No plan yet: Claude analyses the project and plans the way from where it
    // stands to the owner's end goal, inside the timeframe (days or weeks).
    'claude.makePlan': async ({ goal, amount, unit = 'Day', notes = '', overwrite = false } = {}) => {
      goal = String(goal || '').trim();
      if (!goal) throw bad('Say what the end goal is.');
      const u = unit === 'Week' ? 'Week' : 'Day';
      const n = Math.round(+amount);
      if (!(n >= 1 && n <= (u === 'Week' ? 104 : 365))) throw bad(u === 'Week' ? 'Give a timeframe of 1 to 104 weeks.' : 'Give a timeframe of 1 to 365 days.');
      if (P.exists(root) && !overwrite) throw bad('This folder already has a plan.');
      const dir = (await top(null)) || root;
      const map = await mapNow(null, { from: (loadOrNull() || {}).architecture }); // the owner's type is kept
      const r = await C.makePlan({ cwd: dir, goal, days: n, unit: u, notes: String(notes || '').trim(), facts: await projectFacts(dir, map), helpers: helpers(null), settings: getSettings(), today: P.today() });
      const plan = P.normalize({ ...r.plan, goal, architecture: map, rev: P.exists(root) ? P.load(root).rev + 1 : 0, updated: P.today() });
      if (!plan.tasks.length) throw bad('Claude did not return any tasks. Try again with a more concrete end goal.');
      P.save(root, plan);
      return { title: plan.title, tasks: plan.tasks.length, categories: plan.categories.length, milestones: plan.milestones.length, cost: r.cost };
    },

    // ---------------------------------------------------------------- project map
    // Check the files again (no model, no cost) and keep the result on the plan. `type` is the owner's word
    // on what the project is: a type id sets it, '' goes back to what the files say, left out keeps it.
    'project.map': async ({ type } = {}) => {
      if (type && !AR.isType(type)) throw bad('Unknown project type.');
      const plan = loadOrNull(), m = await mapNow(plan, { override: type === undefined ? undefined : type || null });
      if (plan) mutate(p => { p.architecture = m; });
      return m;
    },
    // The map's restructure tasks for its recommended layout, added as normal tasks from today. A task
    // already in the plan by name is not added again.
    'project.addRestructure': async () => {
      const plan = P.load(root), list = AR.tasksFor(AR.current(plan.architecture) || await mapNow(plan));
      if (!list.length) throw bad('The project map has no restructure tasks: every part of the proven layout is in place, or the kind of project is not clear yet. Choose what it is, or check again.');
      const { result } = mutate(p => {
        const have = new Set(p.tasks.map(t => t.name.trim().toLowerCase()));
        const cat = (p.categories.find(c => /restruct|refactor|\barch|tidy|clean ?up/i.test(`${c.id} ${c.name}`)) || p.categories.find(c => /build/i.test(`${c.id} ${c.name}`)) || p.categories[0]).id;
        return list.filter(t => !have.has(t.name.toLowerCase())).map((t, i) => {
          const day = Math.min(p.days, p.today + i);
          return P.upsertTask(p, { cat, name: t.name, detail: t.detail, doneWhen: t.doneWhen, start: day, end: day, status: 'todo' });
        });
      });
      return { ids: result, skipped: list.length - result.length };
    },
    // Does the structure suit the goal? Claude reads the code with the map as its reference, says why in a note
    // (kept on the plan for the map panel) and proposes only the restructure tasks the goal needs.
    // `goal`: the owner's end goal in their words, saved on the plan when given (an imported plan has none
    // until the owner writes it). Without one the check is refused, so Claude never grades its own summary.
    'claude.checkFit': async ({ goal } = {}) => {
      if (goal !== undefined && String(goal).trim()) mutate(p => { p.goal = String(goal).trim().slice(0, 2000); });
      const plan = P.load(root), m = AR.current(plan.architecture) || await mapNow(plan);
      if (!String(plan.goal || '').trim()) throw bad('This plan has no end goal in your words yet. Write it first (the map asks for it), so the fit is judged against what you want, not against the plan\'s title.');
      const r = await C.checkFit({ cwd: (await top(plan)) || root, plan, facts: AR.facts(m), settings: getSettings() });
      mutate(p => { p.fitCheck = { note: r.note, tasks: r.tasks.length, at: new Date().toISOString() }; });
      return r;
    },

    'claude.propose': async ({ goal }) => {
      if (!String(goal || '').trim()) throw bad('Say what you want to plan.');
      const plan = P.load(root);
      const t = (await top(plan)) || root;
      return C.proposeTasks({ cwd: t, plan, goal: String(goal), settings: getSettings() });
    },
  };

  async function handle(method, params = {}) {
    const fn = methods[method];
    if (!fn) throw bad(`Unknown request: ${method}`);
    return fn(params || {});
  }

  // Absolute path of a project file, for hosts that open it in an editor.
  async function resolveFile(file) {
    const t = (await top(loadOrNull())) || root;
    const abs = path.resolve(t, relPath(file));
    if (!abs.startsWith(t + path.sep) && abs !== t) throw bad('Outside the project.');
    return abs;
  }

  return { handle, resolveFile, recordDone, root, planPath: () => P.planPath(root), methods: Object.keys(methods) };
}

module.exports = { createService };

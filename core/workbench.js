'use strict';
// The workbench: every task has its own workspace under .throughline/work/<TASK>/ with its own
// Claude Code session (so its chat history is one thread you can go back to), its brief, and the
// log of what the sub-agents on it said and did. A milestone runs as one batch: every open task in
// it becomes drafts, each sub-agent in its own git worktree so none can overwrite another's files,
// and the owner merges the branches in order when the checks have passed.
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { execFileSync, spawn } = require('child_process');
const MT = require('./mtos');
const MI = require('./mirror');

const WORK = path.join('.throughline', 'work');
const WT = path.join('.throughline', 'wt');
const MAX_LOG = 400; // entries kept per task log

const uuid = () => (crypto.randomUUID ? crypto.randomUUID() : crypto.randomBytes(16).toString('hex'));
const readJson = (f, d) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return d; } };
const writeJson = (f, o) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, JSON.stringify(o, null, 2) + '\n', 'utf8'); };

// ---- one task's workspace
function dirFor(root, taskId, plan) {
  const t = plan && (plan.tasks || []).find(x => x.id === taskId);
  if (t) return MI.taskDir(root, plan, t);
  return path.join(root, WORK, String(taskId).replace(/[^\w.-]/g, '_'));
}
function sessionFor(root, task, plan) {
  const f = path.join(dirFor(root, task.id, plan), 'session.json');
  const s = readJson(f, null);
  if (s && s.session) return s;
  const made = { task: task.id, session: uuid(), created: new Date().toISOString(), runs: 0 };
  writeJson(f, made);
  return made;
}
// the command that opens this task's own Claude Code thread: a new session the first time, the
// same one resumed after that, so the history of the task is one conversation
function terminalArgs(root, task, plan) {
  const s = sessionFor(root, task, plan);
  const f = path.join(dirFor(root, task.id, plan), 'session.json');
  const args = s.runs ? ['--resume', s.session] : ['--session-id', s.session];
  s.runs = (s.runs || 0) + 1; s.last = new Date().toISOString();
  writeJson(f, s);
  return { args, session: s.session, first: s.runs === 1 };
}

// Claude Code keeps each session's transcript under ~/.claude/projects/<folder slug>/<session>.jsonl;
// the slug is the folder's absolute path with every separator and colon turned into '-'
function projectSlug(root) { return path.resolve(root).replace(/[\\/:]/g, '-'); }
function transcriptPath(root, session, { home = os.homedir() } = {}) {
  return path.join(home, '.claude', 'projects', projectSlug(root), `${session}.jsonl`);
}
function readTranscript(file, { max = MAX_LOG } = {}) {
  let text;
  try { text = fs.readFileSync(file, 'utf8'); } catch { return []; }
  const out = [];
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    let e; try { e = JSON.parse(line); } catch { continue; }
    const m = e.message || {};
    const role = e.type === 'assistant' ? 'agent' : e.type === 'user' ? 'owner' : null;
    if (!role) continue;
    const parts = Array.isArray(m.content) ? m.content : [{ type: 'text', text: String(m.content || '') }];
    for (const p of parts) {
      if (p.type === 'text' && p.text && p.text.trim()) out.push({ at: e.timestamp || '', who: role, kind: 'say', text: p.text.slice(0, 2000) });
      else if (p.type === 'tool_use') out.push({ at: e.timestamp || '', who: 'agent', kind: 'tool', text: `${p.name}${p.input && (p.input.file_path || p.input.command || p.input.pattern) ? ` · ${String(p.input.file_path || p.input.command || p.input.pattern).slice(0, 160)}` : ''}` });
      else if (p.type === 'tool_result' && role === 'owner') { /* the tool's answer: noise for the log */ }
    }
  }
  return out.slice(-max);
}

// everything that happened on a task, in order: the owner's own Claude Code thread, and what each
// sub-agent said in its mtos result
function history(root, task, opts = {}) {
  const s = readJson(path.join(dirFor(root, task.id, opts.plan), 'session.json'), null);
  const entries = [];
  if (s && s.session) for (const e of readTranscript(transcriptPath(root, s.session, opts))) entries.push({ ...e, thread: 'owner' });
  for (const r of MT.readResults(root)) {
    if (r.task !== task.id) continue;
    const at = r.mtime ? new Date(r.mtime).toISOString() : '';
    entries.push({ at, who: `sub-agent ${r.step}`, kind: r.status === 'passed' ? 'done' : r.status, thread: r.step, text: String(r.said || '').slice(0, 2000) });
    const log = paneLog(root, r.name, { max: 3000 });
    if (log) entries.push({ at, who: `sub-agent ${r.step}`, kind: 'log', thread: r.step, text: log.text.slice(-2000) });
    for (const c of r.changes || []) entries.push({ at, who: `sub-agent ${r.step}`, kind: 'change', thread: r.step, text: String(c).slice(0, 300) });
  }
  entries.sort((a, b) => String(a.at).localeCompare(String(b.at)));
  return { session: s ? s.session : null, runs: s ? s.runs || 0 : 0, entries: entries.slice(-MAX_LOG) };
}

// ---- a milestone as one run, isolated per sub-agent
// a run's target: a milestone by id, or a stage of the plan as "day:<n>" (its tasks are the ones that start there)
function targetOf(plan, id) {
  const dm = /^day:(\d+)$/.exec(String(id));
  if (dm) { const d = +dm[1]; const st = (plan.steps || [])[d - 1]; return { id: `day-${d}`, stage: d, name: st && (st.name || st.short) ? `${st.short || ''} ${st.name || ''}`.trim() : `Day ${d}` }; }
  return (plan.milestones || []).find(x => x.id === id) || null;
}
// a task whose editing steps touch one file between them runs in one branch, step after step
function stepsShareFiles(t) {
  const seen = new Set();
  for (const s of (t.subtasks || []).filter(x => x.status !== 'done' && !MT.isReadOnly(x))) {
    for (const f of MT.ownsOf(s)) { if (seen.has(f)) return true; seen.add(f); }
  }
  return false;
}
function targetTasks(plan, m) { return m.stage ? (plan.tasks || []).filter(t => t.start === m.stage && t.status !== 'done') : tasksOf(plan, m.id); }
function unstepped(plan, id) { const m = targetOf(plan, id); return m ? targetTasks(plan, m).filter(t => !(t.subtasks || []).length).map(t => t.id) : []; }
function tasksOf(plan, milestoneId) {
  return (plan.tasks || []).filter(t => t.feeds === milestoneId && t.status !== 'done');
}
function wtName(draft) { return String(draft).replace(/[^\w.-]/g, '_').slice(0, 60); }
function branchFor(draft) { return `tl/${wtName(draft)}`; }

function git(root, args) {
  return execFileSync('git', args, { cwd: root, encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] }).trim();
}
function isRepo(root) { try { git(root, ['rev-parse', '--is-inside-work-tree']); return true; } catch { return false; } }

const SHARED = ['node_modules', '.venv', 'vendor', 'Library', 'Packages'];
function shareDeps(root, dir) {
  for (const name of SHARED) {
    const src = path.join(root, name), dst = path.join(dir, name);
    if (!fs.existsSync(src) || fs.existsSync(dst)) continue;
    try { fs.symlinkSync(src, dst, 'junction'); } catch { /* the agent can install its own */ }
  }
}

// a worktree per draft: the sub-agent works on its own branch in its own folder, so two agents on
// one task can never write over each other; a draft that is read-only needs none
function worktreeFor(root, draft) {
  const dir = path.join(root, WT, wtName(draft));
  if (fs.existsSync(path.join(dir, '.git'))) return { dir, branch: branchFor(draft), made: false };
  fs.mkdirSync(path.dirname(dir), { recursive: true });
  const branch = branchFor(draft);
  let exists = false;
  try { git(root, ['rev-parse', '--verify', '--quiet', `refs/heads/${branch}`]); exists = true; } catch { /* new */ }
  git(root, exists ? ['worktree', 'add', dir, branch] : ['worktree', 'add', '-b', branch, dir]);
  shareDeps(root, dir);
  return { dir, branch, made: true };
}

// Write the run of a whole milestone: every open task's drafts, each in its own worktree. The
// drafts carry `folder` (the worktree, relative to the project), `branch`, and `worktree: true`,
// and a run file lists them in merge order.
function runMilestone(root, plan, milestoneId, opts = {}) {
  const m = targetOf(plan, milestoneId);
  if (!m) throw new Error(`no milestone ${milestoneId}`);
  const repo = isRepo(root) && !opts.noWorktrees;
  const run = { milestone: m.id, name: m.name, at: new Date().toISOString(), tasks: [], merge: [] };
  for (const t of targetTasks(plan, m)) {
    const w = MT.writeRun(root, plan, t.id, opts);
    const shared = stepsShareFiles(t);
    let taskWt = null;
    const order = [];
    for (const d of w.drafts) {
      if (!d.file) continue;
      const file = path.join(root, d.file);
      const draft = readJson(file, null);
      if (!draft) continue;
      if (repo && !draft.readOnly) {
        const wt = shared ? (taskWt = taskWt || worktreeFor(root, t.id)) : worktreeFor(root, d.name);
        draft.folder = path.relative(root, wt.dir).replace(/\\/g, '/');
        draft.branch = wt.branch;
        draft.worktree = true;
        if (shared) { draft.inOrder = true; order.push(d.name); }
        if (!shared) run.merge.push({ task: t.id, step: d.step, draft: d.name, branch: wt.branch, folder: draft.folder });
      }
      writeJson(file, draft);
    }
    if (shared && taskWt) run.merge.push({ task: t.id, drafts: order, draft: order[order.length - 1], branch: taskWt.branch, folder: path.relative(root, taskWt.dir).replace(/\\/g, '/'), perTask: true });
    run.tasks.push({ task: t.id, drafts: w.drafts.map(x => x.name), decision: w.decision ? w.decision.step : null, brief: w.brief, perTask: !!(shared && taskWt) });
  }
  writeJson(path.join(root, MT.DIR, `milestone-${m.id}.json`), run);
  fs.writeFileSync(path.join(root, MT.DIR, `milestone-${m.id}.md`), milestoneBrief(plan, m, run, repo), 'utf8');
  return run;
}

function milestoneBrief(plan, m, run, repo) {
  const L = [`# Milestone ${m.id} · ${m.name}`, ''];
  if (m.when) L.push(`Due: ${m.when}`, '');
  L.push('You are the Proctor for this milestone. Each task below has its own brief (`.throughline/mtos/<TASK>/brief.md`) and its drafts. Send a task\'s drafts in that brief\'s order; different tasks may run at the same time.', '');
  if (repo) L.push('Every editing draft has `folder` set to its own git worktree on its own branch (`tl/<draft>`). The sub-agent works only there: it cannot touch the main working tree or another agent\'s files. Do not change a draft\'s folder. When a draft has passed, the owner merges its branch from Throughline (Merge on the milestone circle) in the listed order; an agent never merges.', '');
  else L.push('This project is not a git repository, so drafts share the working tree: each may edit only the files it owns (the `owns` list). Send drafts that own the same file one after the other, never together.', '');
  L.push('Context stays small on purpose: a sub-agent sees its step, its files and the rules, nothing of the other steps. Do not paste other drafts or results into a draft. If a step needs something another step produced, wait for that result, then send it.', '');
  L.push('| Task | Drafts | Owner decides |', '|---|---|---|');
  for (const t of run.tasks) L.push(`| ${t.task}${t.perTask ? ' (one branch, steps in order)' : ''} | ${t.drafts.map(d => `\`${d}\``).join(', ') || '(none yet)'} | ${t.decision ? `step ${t.decision}` : ''} |`);
  L.push('', `Merge order: ${run.merge.map(b => b.branch).join(' → ') || '(no branches)'}`, '');
  return L.join('\n');
}

// Merge the finished branches of a milestone into the current branch, in the run's order: only
// drafts whose result passed; a branch that does not merge cleanly stops the merge and is left
// for the owner, nothing after it is touched.
function mergeMilestone(root, milestoneId, { results } = {}) {
  const run = readJson(path.join(root, MT.DIR, `milestone-${milestoneId}.json`), null);
  if (!run) throw new Error(`no run for milestone ${milestoneId}`);
  const res = results || MT.readResults(root);
  const passed = new Set(res.filter(r => r.status === 'passed').map(r => r.name));
  const out = { merged: [], skipped: [], stopped: null };
  for (const b of run.merge) {
    if (b.merged) { out.merged.push(b.branch); continue; }
    const need = b.perTask ? b.drafts : [b.draft];
    if (!need.every(n => passed.has(n))) { out.skipped.push({ branch: b.branch, why: b.perTask ? `${need.filter(n => !passed.has(n)).length} of ${need.length} steps not passed yet` : 'no passed result' }); continue; }
    try {
      git(root, ['merge', '--no-ff', '--no-edit', '-m', `Merge ${b.branch}: ${b.task}${b.perTask ? '' : ` step ${b.step}`}`, b.branch]);
      b.merged = new Date().toISOString();
      out.merged.push(b.branch);
    } catch (e) {
      try { git(root, ['merge', '--abort']); } catch { /* nothing to abort */ }
      out.stopped = { branch: b.branch, folder: b.folder, why: String(e.stderr || e.message || e).split('\n').filter(Boolean).pop() };
      // the conflict is brought into the branch's own worktree and a resolver draft is written for it;
      // once that passes, Merge again is clean. The owner can also open the worktree and fix it by hand.
      try { out.stopped.resolver = writeResolver(root, b); } catch (err) { out.stopped.resolverError = String(err.message || err); }
      break;
    }
  }
  writeJson(path.join(root, MT.DIR, `milestone-${milestoneId}.json`), run);
  return out;
}

function writeResolver(root, b) {
  const wt = path.join(root, b.folder);
  const head = git(root, ['rev-parse', '--abbrev-ref', 'HEAD']);
  let conflicts = [];
  try { git(wt, ['merge', '--no-commit', head]); git(wt, ['merge', '--abort']); return null; } // merges clean there: nothing to resolve
  catch { try { conflicts = git(wt, ['diff', '--name-only', '--diff-filter=U']).split('\n').filter(Boolean); } catch { /* none listed */ } }
  const name = `resolve-${wtName(b.branch.replace(/^tl\//, ''))}`.slice(0, MT.MAX_NAME);
  const task = [
    `Branch ${b.branch} does not merge cleanly into ${head}. You are in its worktree, where \`git merge ${head}\` has been started and stopped on conflicts.`,
    conflicts.length ? `Files in conflict: ${conflicts.join(', ')}.` : 'Run `git status` to see the files in conflict.',
    'Resolve each conflict so that BOTH sides\' intent survives: the branch\'s change and what landed on the main branch since. Keep the conflict markers out. Do not drop either side to make it compile.',
    'Then: `git add -A && git commit -m "Resolve merge with main"`. Run the project\'s tests or check if there is one and fix what the merge broke.',
    'You may edit only the files in conflict and what they directly break. When finished, end your last message with the line [mtos: done].',
  ].join('\n');
  const draft = { name, task: task.slice(0, MT.MAX_TASK), folder: b.folder, owns: conflicts.length ? conflicts : ['.'], readOnly: false, resolver: true, branch: b.branch };
  const file = path.join(root, MT.DRAFTS, `${name}.json`);
  writeJson(file, draft);
  const index = MT.readIndex(root);
  index.drafts[name] = { task: b.task, step: b.step || 'merge', at: new Date().toISOString(), resolver: true };
  MT.writeIndex(root, index);
  return { draft: name, file: path.relative(root, file), conflicts };
}

// every sub-agent sent for a task, with where it stands: sent (draft written, no result), running
// (MTOS wrote a running result or a log is growing), passed / failed / stopped / rejected / denied,
// merged. Read from the drafts index, the results and the run files.
function agents(root) {
  const index = MT.readIndex(root);
  const res = new Map(MT.readResults(root).map(r => [r.name, r]));
  const merged = new Set();
  try {
    for (const f of fs.readdirSync(path.join(root, MT.DIR))) {
      if (!/^milestone-.*\.json$/.test(f)) continue;
      const run = readJson(path.join(root, MT.DIR, f), null);
      for (const b of (run && run.merge) || []) if (b.merged) for (const n of (b.perTask ? b.drafts : [b.draft])) merged.add(n);
    }
  } catch { /* no runs */ }
  const out = {};
  for (const [name, ref] of Object.entries(index.drafts || {})) {
    const draftFile = path.join(root, MT.DRAFTS, `${name}.json`);
    const draft = readJson(draftFile, null);
    const r = res.get(name);
    let logSize = 0; try { logSize = fs.statSync(path.join(root, MT.RESULTS, `${name}.log`)).size; } catch { /* none */ }
    const status = merged.has(name) ? 'merged' : r ? (r.status || 'running') : logSize ? 'running' : draft ? 'sent' : 'gone';
    const t = out[ref.task] || (out[ref.task] = { drafts: [], counts: {} });
    t.drafts.push({ name, step: ref.step, status, branch: draft && draft.branch, folder: draft && draft.folder, resolver: !!ref.resolver, said: r && r.said ? String(r.said).slice(0, 200) : '', at: ref.at });
    t.counts[status] = (t.counts[status] || 0) + 1;
  }
  return out;
}

// the pane log MTOS writes beside a result (.agent-terminal/results/<draft>.log): its tail
function paneLog(root, name, { max = 12000 } = {}) {
  const f = path.join(root, MT.RESULTS, `${String(name).replace(/[^\w.-]/g, '_')}.log`);
  let st; try { st = fs.statSync(f); } catch { return null; }
  const fd = fs.openSync(f, 'r');
  try {
    const len = Math.min(max, st.size);
    const buf = Buffer.alloc(len);
    fs.readSync(fd, buf, 0, len, st.size - len);
    return { size: st.size, truncated: st.size > len, text: buf.toString('utf8') };
  } finally { fs.closeSync(fd); }
}

// remove the worktrees of merged branches (the branches stay; git keeps the history)
function pruneWorktrees(root, milestoneId) {
  const run = readJson(path.join(root, MT.DIR, `milestone-${milestoneId}.json`), null);
  if (!run) return [];
  const gone = [];
  for (const b of run.merge) {
    if (!b.merged) continue;
    try { git(root, ['worktree', 'remove', '--force', path.join(root, b.folder)]); gone.push(b.folder); } catch { /* already gone */ }
  }
  return gone;
}

// the state of a milestone run, for the board: per draft, pending / passed / failed / merged
function milestoneState(root, milestoneId) {
  const run = readJson(path.join(root, MT.DIR, `milestone-${milestoneId}.json`), null);
  if (!run) return null;
  const res = new Map(MT.readResults(root).map(r => [r.name, r]));
  const drafts = run.merge.map(b => ({ ...b, status: b.merged ? 'merged' : res.has(b.draft) ? res.get(b.draft).status : 'pending' }));
  const counts = {};
  for (const d of drafts) counts[d.status] = (counts[d.status] || 0) + 1;
  return { milestone: run.milestone, name: run.name, at: run.at, tasks: run.tasks.length, drafts, counts };
}

module.exports = { agents, paneLog, stepsShareFiles, writeResolver, shareDeps, targetTasks, unstepped, targetOf, milestoneBrief, WORK, WT, dirFor, sessionFor, terminalArgs, projectSlug, transcriptPath, readTranscript, history, tasksOf, worktreeFor, runMilestone, mergeMilestone, pruneWorktrees, milestoneState, branchFor, wtName };

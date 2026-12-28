'use strict';
// The project's folder view of the board: .throughline/work/<milestone>/<task>/ with what any
// agent (or the owner, in Explorer) needs to pick the task up: CLAUDE.md (the brief), the steps
// as files, a copy of the files the steps touch, and the task's own session and results. It is
// generated from plan.json on every save and is a view: the code the build needs is never moved.
const fs = require('fs');
const path = require('path');

const WORK = path.join('.throughline', 'work');
const MAX_COPY = 2 * 1024 * 1024; // a file bigger than this is listed, not copied
const MAX_FILES = 60;             // per task

const slug = s => String(s || '').replace(/[<>:"/\\|?*\x00-\x1f]/g, '').replace(/\s+/g, ' ').trim().replace(/\.+$/, '').slice(0, 70);
const folderName = (id, name) => slug(name ? `${id} ${name}` : id);
const readJson = (f, d) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return d; } };

// a folder is found by the id that starts its name, so a renamed milestone or task keeps its folder
function findDir(base, id) {
  let es = [];
  try { es = fs.readdirSync(base, { withFileTypes: true }); } catch { return null; }
  const d = es.find(e => e.isDirectory() && (e.name === id || e.name.startsWith(`${id} `)));
  return d ? path.join(base, d.name) : null;
}
function ensureDir(base, id, name) {
  const want = path.join(base, folderName(id, name));
  const have = findDir(base, id);
  if (have && have !== want) { try { fs.renameSync(have, want); } catch { return have; } }
  fs.mkdirSync(want, { recursive: true });
  return want;
}

function milestoneDir(root, plan, task) {
  const m = (plan.milestones || []).find(x => x.id === task.feeds);
  return ensureDir(path.join(root, WORK), m ? m.id : 'unassigned', m ? m.name : 'No milestone');
}
function taskDir(root, plan, task) { return ensureDir(milestoneDir(root, plan, task), task.id, task.name); }

function claudeMd(plan, task, m) {
  const L = [`# ${task.id} · ${task.name}`, ''];
  L.push(`Project: ${plan.title}${m ? ` · Milestone ${m.id} ${m.name}${m.when ? ` (${m.when})` : ''}` : ''} · Status: ${task.status}${task.role ? ` · Role: ${task.role}` : ''}`, '');
  if (task.doneWhen) L.push(`**Done when:** ${task.doneWhen}`, '');
  if (task.detail) L.push(task.detail, '');
  const steps = task.subtasks || [];
  if (steps.length) {
    L.push('## Steps', '');
    steps.forEach((s, i) => L.push(`${i + 1}. [${s.status || 'todo'}] ${s.name}${s.files && s.files.length ? ` — ${s.files.join(', ')}` : ''}`));
    L.push('');
  }
  if (task.after && task.after.length) L.push(`After: ${task.after.join(', ')}`, '');
  L.push('## How to work here', '',
    '- This folder is a view of the task; the code lives in the project root. Edit files in the project, not the copies under `files/`.',
    '- Read `steps/` for each step\'s prompt and result. Mark a step done through the Throughline MCP server (`throughline_set_step`) or `node tools/board.js`.',
    '- Stay within this task; flag anything outside it instead of doing it.', '');
  return L.join('\n');
}
function stepMd(s, i) {
  const L = [`# Step ${i + 1} · ${s.name}`, '', `Status: ${s.status || 'todo'}${s.lang ? ` · ${s.lang}` : ''}${s.agent ? ` · agent: ${s.agent}` : ''}${s.skill ? ` · skill: ${s.skill}` : ''}`, ''];
  if (s.files && s.files.length) L.push(`Files: ${s.files.join(', ')}`, '');
  if (s.verify) L.push(`Check: \`${s.verify}\``, '');
  if (s.prompt) L.push('## Prompt', '', s.prompt, '');
  if (s.result) L.push('## Result', '', `${s.result.met === true ? 'Met' : s.result.met === false ? 'Not met' : 'Said'}${s.result.by ? ` by ${s.result.by}` : ''}: ${s.result.text || ''}`, '');
  return L.join('\n');
}
function milestoneMd(plan, m, tasks) {
  const done = tasks.filter(t => t.status === 'done').length;
  return [`# ${m.id} · ${m.name}`, '', `${m.when ? `Due: ${m.when} · ` : ''}${done}/${tasks.length} tasks done`, '', ...tasks.map(t => `- [${t.status === 'done' ? 'x' : ' '}] ${t.id} ${t.name}`), ''].join('\n');
}

// write only what changed: a file is rewritten when its text differs, a copy when its source is newer
function put(file, text) {
  let old = null; try { old = fs.readFileSync(file, 'utf8'); } catch { /* new */ }
  if (old !== text) fs.writeFileSync(file, text, 'utf8');
}
function copyFiles(root, task, dir) {
  const want = [...new Set((task.subtasks || []).flatMap(s => s.files || []))].slice(0, MAX_FILES);
  const out = path.join(dir, 'files');
  const listed = [];
  for (const rel of want) {
    const src = path.join(root, rel);
    if (!src.startsWith(root + path.sep) || !fs.existsSync(src)) continue;
    let st; try { st = fs.statSync(src); } catch { continue; }
    if (!st.isFile()) continue;
    if (st.size > MAX_COPY) { listed.push(`${rel} (${Math.round(st.size / 1024)} KB, not copied)`); continue; }
    const dst = path.join(out, rel);
    let have = null; try { have = fs.statSync(dst); } catch { /* new */ }
    if (!have || have.mtimeMs < st.mtimeMs) { fs.mkdirSync(path.dirname(dst), { recursive: true }); fs.copyFileSync(src, dst); }
    listed.push(rel);
  }
  if (listed.length) put(path.join(out, 'FILES.md'), ['# Files this task touches (copies, refreshed on every save; edit the originals)', '', ...listed.map(f => `- ${f}`), ''].join('\n'));
  return listed.length;
}

function sync(root, plan) {
  if (!plan || !Array.isArray(plan.tasks)) return null;
  const base = path.join(root, WORK);
  fs.mkdirSync(base, { recursive: true });
  const ms = plan.milestones || [];
  const out = { milestones: 0, tasks: 0, files: 0 };
  for (const m of ms) {
    const dir = ensureDir(base, m.id, m.name);
    put(path.join(dir, '_MILESTONE.md'), milestoneMd(plan, m, plan.tasks.filter(t => t.feeds === m.id)));
    out.milestones++;
  }
  for (const t of plan.tasks) {
    const m = ms.find(x => x.id === t.feeds);
    const dir = taskDir(root, plan, t);
    put(path.join(dir, 'CLAUDE.md'), claudeMd(plan, t, m));
    const sd = path.join(dir, 'steps');
    if ((t.subtasks || []).length) { fs.mkdirSync(sd, { recursive: true }); (t.subtasks || []).forEach((s, i) => put(path.join(sd, `${slug(`${i + 1} ${s.name}`)}.md`), stepMd(s, i))); }
    out.files += copyFiles(root, t, dir);
    out.tasks++;
  }
  put(path.join(base, 'README.md'), [`# ${plan.title}`, '', 'One folder per milestone, one per task, generated from `.throughline/plan.json` on every save. Each task folder has `CLAUDE.md` (its brief), `steps/`, `files/` (copies of what its steps touch; edit the originals in the project), `session.json` (its own Claude Code thread) and, once it ran, `results/`.', '', ...ms.map(m => `- ${folderName(m.id, m.name)}/`), ''].join('\n'));
  return out;
}

module.exports = { WORK, sync, taskDir, milestoneDir, folderName, slug, findDir };

'use strict';
// Fault cases: each prompt fault a result log recorded (stale, missed, wrong), kept as a test that code
// scores for free. A case names a project and a task and says what a correct breakdown of that task had
// to contain (`must`) or must not contain (`mustNot`); a saved breakdown (what tools/ab-breakdown.js
// writes) is scored against every case for its project and task. No model, no network.
//
//   { id, project, task, step, fault, about, must: [rule], mustNot: [rule], quote? }
//   rule = { in: "prompt" | "files" | "anchors" | "any", pattern: "<regex source>", flags?: "i" }
//
// `project` is the project folder relative to the Throughline folder ("." for the board kept here).
// The text a rule is tested against comes from every written step of the breakdown (held steps, which
// wait on a result, are left out): prompt = each step's name, prompt and checks; files = the steps' file
// lists, one per line; anchors = the code places' file names, one per line; any = all three.

const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const DIR = path.join(ROOT, 'skills', '_lab', 'cases');
const FAULTS = ['stale', 'missed', 'wrong'];
const PLACES = ['prompt', 'files', 'anchors', 'any'];
const KEYS = ['id', 'project', 'task', 'step', 'fault', 'about', 'must', 'mustNot', 'quote', 'packFiles', 'commit'];
const ID_RE = /^[a-z0-9][a-z0-9-]{0,79}$/;

const str = v => (typeof v === 'string' ? v : '');

// ------------------------------------------------------------------ checking a case
function validateRule(rule, where) {
  const errs = [];
  if (!rule || typeof rule !== 'object' || Array.isArray(rule)) return [`${where} is not an object`];
  for (const k of Object.keys(rule)) if (!['in', 'pattern', 'flags'].includes(k)) errs.push(`${where} has an unknown key "${k}"`);
  if (!PLACES.includes(rule.in)) errs.push(`${where}.in must be one of ${PLACES.join(', ')}`);
  if (!str(rule.pattern)) errs.push(`${where}.pattern must be a non-empty string`);
  // g and y keep state between tests, so they are not allowed
  if (rule.flags !== undefined && (typeof rule.flags !== 'string' || !/^[imsu]*$/.test(rule.flags) || new Set(rule.flags).size !== rule.flags.length)) errs.push(`${where}.flags may only hold i, m, s, u, each once`);
  if (str(rule.pattern) && !errs.length) { try { new RegExp(rule.pattern, rule.flags || ''); } catch (e) { errs.push(`${where}.pattern does not compile: ${e.message}`); } }
  return errs;
}

// The problems with one case, as plain lines; an empty list means it is valid.
function validate(c) {
  if (!c || typeof c !== 'object' || Array.isArray(c)) return ['a case must be a JSON object'];
  const errs = [];
  for (const k of Object.keys(c)) if (!KEYS.includes(k)) errs.push(`unknown key "${k}"`);
  if (!ID_RE.test(str(c.id))) errs.push('id must be lower-case letters, digits and dashes');
  if (!str(c.project).trim()) errs.push('project must name a folder relative to the Throughline folder ("." for this board)');
  else if (path.isAbsolute(c.project) || /^[a-z]:/i.test(c.project)) errs.push('project must be relative to the Throughline folder');
  if (!str(c.task).trim()) errs.push('task must be a task id');
  if (!/^S\d{1,3}$/.test(str(c.step))) errs.push('step must be a step id like S3');
  if (!FAULTS.includes(c.fault)) errs.push(`fault must be one of ${FAULTS.join(', ')}`);
  if (!str(c.about).trim()) errs.push('about must say in one sentence what the prompt got wrong');
  for (const k of ['must', 'mustNot']) {
    if (c[k] === undefined) continue;
    if (!Array.isArray(c[k])) { errs.push(`${k} must be a list`); continue; }
    c[k].forEach((r, i) => errs.push(...validateRule(r, `${k}[${i}]`)));
  }
  if (!(c.must || []).length && !(c.mustNot || []).length) errs.push('a case needs at least one rule in must or mustNot');
  if (c.quote !== undefined && typeof c.quote !== 'string') errs.push('quote must be a string');
  // optional, for core/pack.js: files a replay needs beyond what the task's steps name, and the commit to
  // read the repo at (the state the prompts were written against)
  if (c.packFiles !== undefined) {
    if (!Array.isArray(c.packFiles)) errs.push('packFiles must be a list of repo-relative file paths');
    else c.packFiles.forEach((f, i) => { if (!PACK_FILE_RE(f)) errs.push(`packFiles[${i}] must be a repo-relative path inside the repo`); });
  }
  if (c.commit !== undefined && !/^[0-9a-f]{4,40}$/i.test(str(c.commit))) errs.push('commit must be a git commit id (4 to 40 hex digits)');
  return errs;
}
const PACK_FILE_RE = f => typeof f === 'string' && f.trim() !== '' && !path.isAbsolute(f) && !/^[a-z]:/i.test(f) && !f.replace(/\\/g, '/').split('/').includes('..');

// Every case in a folder (one JSON file each). Bad files are reported, not thrown: one broken case must
// not stop the others from being scored.
function load(dir = DIR) {
  const cases = [], problems = [];
  let names = [];
  try { names = fs.readdirSync(dir).filter(f => f.endsWith('.json')).sort(); } catch { return { cases, problems, dir }; }
  const seen = new Map();
  for (const name of names) {
    let c;
    try { c = JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8').replace(/^\uFEFF/, '')); } catch (e) { problems.push({ file: name, errors: [`not JSON: ${e.message}`] }); continue; }
    const errors = validate(c);
    if (!errors.length && seen.has(c.id)) errors.push(`id "${c.id}" is also used by ${seen.get(c.id)}`);
    if (errors.length) { problems.push({ file: name, errors }); continue; }
    seen.set(c.id, name);
    cases.push(c);
  }
  return { cases, problems, dir };
}

// ------------------------------------------------------------------ the text of a breakdown
// The steps that have a real prompt: a held step (it waits on an earlier result) has only one sentence.
function written(run) {
  return (Array.isArray(run && run.steps) ? run.steps : []).filter(s => s && typeof s === 'object' && !s.held && !(Array.isArray(s.waitsOn) && s.waitsOn.length));
}

function texts(run) {
  const steps = written(run);
  const list = v => (Array.isArray(v) ? v : []);
  const prompt = steps.map(s => [str(s.name), str(s.prompt), ...list(s.checks).map(str)].filter(Boolean).join('\n')).join('\n\n');
  const files = steps.flatMap(s => list(s.files).map(str)).filter(Boolean).join('\n');
  const anchors = steps.flatMap(s => list(s.anchors).map(a => str(a && (a.file || a.path)))).filter(Boolean).join('\n');
  return { prompt, files, anchors, any: [prompt, files, anchors].join('\n\n') };
}

const show = r => `/${r.pattern}/${r.flags || ''} in ${r.in}`;
// the matched text with a little on each side, on one line; a long match is cut after 100 characters
const around = (text, m) => {
  const from = Math.max(0, m.index - 30), end = m.index + m[0].length;
  const hit = m[0].length > 100 ? `${m[0].slice(0, 100)}…` : `${m[0]}${text.slice(end, end + 30)}${end + 30 < text.length ? '…' : ''}`;
  return `${from ? '…' : ''}${text.slice(from, m.index)}${hit}`.replace(/\s+/g, ' ').trim();
};

// Score one case against one breakdown: pass when every must rule matches and no mustNot rule does.
// Does not look at whether the case belongs to the run's task; scoreAll does that.
function scoreCase(c, run, t = texts(run)) {
  const reasons = [];
  for (const r of c.must || []) {
    if (!new RegExp(r.pattern, r.flags || '').test(t[r.in] || '')) reasons.push(`must: nothing matches ${show(r)}`);
  }
  for (const r of c.mustNot || []) {
    const text = t[r.in] || '';
    const m = new RegExp(r.pattern, r.flags || '').exec(text);
    if (m) reasons.push(`mustNot: ${show(r)} matched "${around(text, m)}"`);
  }
  return { id: c.id, project: c.project, task: c.task, step: c.step, fault: c.fault, about: c.about, pass: !reasons.length, reasons };
}

// ------------------------------------------------------------------ which cases belong to a run
// forward slashes, no trailing slash; compared without case (the board runs on Windows)
const normProject = p => {
  const s = path.posix.normalize(String(p || '.').replace(/\\/g, '/')).replace(/\/+$/, '');
  return s === '' ? '.' : s;
};
const sameProject = (a, b) => normProject(a).toLowerCase() === normProject(b).toLowerCase();

// A project folder as the cases name it: relative to the Throughline folder.
function projectArg(folder, root = ROOT) {
  const rel = path.relative(root, path.resolve(folder)).replace(/\\/g, '/');
  return rel || '.';
}

function planTitle(project, root = ROOT) {
  try { return JSON.parse(fs.readFileSync(path.join(root, project, '.throughline', 'plan.json'), 'utf8').replace(/^\uFEFF/, '')).title || null; } catch { return null; }
}

// The project a run comes from: opts.project, else run.project, else the one case project whose plan
// title is the run's plan title (ab-breakdown.js saves the title, not the folder). null when unknown.
function projectOf(run, cases, { project, root = ROOT, titleOf = p => planTitle(p, root) } = {}) {
  if (project) return normProject(project);
  if (run && typeof run.project === 'string' && run.project.trim()) return normProject(run.project);
  if (!run || !run.plan) return null;
  const seen = new Map();
  for (const c of cases) { const p = normProject(c.project); if (!seen.has(p.toLowerCase())) seen.set(p.toLowerCase(), p); }
  const hits = [...seen.values()].filter(p => titleOf(p) === run.plan);
  return hits.length === 1 ? hits[0] : null;
}

function matching(cases, run, opts = {}) {
  const project = projectOf(run, cases, opts);
  return { project, cases: project ? cases.filter(c => c.task === (run && run.task) && sameProject(c.project, project)) : [] };
}

// Score every case that belongs to the run's project and task.
//   { project, task, matched, passed: [score], failed: [score], note }
// `note` says why nothing was scored, when nothing was.
function scoreAll(cases, run, opts = {}) {
  const task = run && run.task;
  const { project, cases: mine } = matching(cases, run, opts);
  const t = texts(run);
  const scores = mine.map(c => scoreCase(c, run, t));
  let note = '';
  if (!mine.length) {
    const covered = [...new Set(cases.map(c => `${c.project} ${c.task}`))].join(', ') || 'none';
    note = !project
      ? `No case was scored: the run does not say its project${run && run.plan ? ` and no case project has a plan titled "${run.plan}"` : ''}. Give --project. Cases cover: ${covered}.`
      : `No case for task ${task || '?'} in ${project}. Cases cover: ${covered}.`;
  }
  return { project, task, matched: mine.length, passed: scores.filter(s => s.pass), failed: scores.filter(s => !s.pass), note };
}

// The steps a plan holds for one task, in the shape of a saved breakdown: a baseline, since for a finished
// task they are the prompts that were run (and that the faults were found in).
function runFromPlan(projectDir, taskId, { root = ROOT } = {}) {
  const P = require('./plan');
  const abs = path.resolve(root, projectDir);
  const plan = P.load(abs);
  const task = plan.tasks.find(t => t.id === taskId);
  if (!task) throw new Error(`No task ${taskId} in ${plan.title}.`);
  return {
    task: taskId, plan: plan.title, project: projectArg(abs, root), skill: 'plan', skillVersion: 'as saved',
    steps: (task.subtasks || []).map(s => ({ name: s.name, prompt: s.prompt, checks: s.checks, files: s.files, anchors: s.anchors, waitsOn: s.held ? s.waitsOn : undefined, held: s.held })),
  };
}

module.exports = { DIR, ROOT, FAULTS, PLACES, validate, load, written, texts, scoreCase, normProject, sameProject, projectArg, planTitle, projectOf, matching, scoreAll, runFromPlan };

'use strict';
// Throughline <-> mtos. A task on the board becomes work for the Proctor in mtos
// (github.com/Matthew-Hoke/mtos): each step that a machine can do alone becomes a
// sub-agent draft in .agent-terminal/drafts/, and each step that needs the owner
// (a design or architecture decision, anything that moves or deletes, anything the
// prompt says to choose) is held as a decision file for the owner to answer first.
// Results mtos writes to .agent-terminal/results/ come back here as results on the
// step, recorded by "mtos", and a passed check marks the step done.
//
// Nothing here sends a request: only the Proctor's key can, from inside mtos. This
// module writes drafts and a brief; the Proctor (or matt) sends them.
const fs = require('fs');
const path = require('path');

const DRAFTS = path.join('.agent-terminal', 'drafts');
const RESULTS = path.join('.agent-terminal', 'results');
const DIR = path.join('.throughline', 'mtos');
const MAX_NAME = 40;
const MAX_TASK = 2000;

// A step the owner decides, not a sub-agent: flagged, or its name says so, or it
// moves / renames / deletes / changes a contract. Checked on the name and the first
// lines of the prompt only, so a prompt that merely mentions "schema" in passing
// does not hold a step.
const DECIDE_RE = /\b(decide|decision|choose|pick one|option [ab]|architecture|architectural|data model|schema change|api shape|contract|public api|rename|move (the )?(files|folders|module)|restructure|delete|drop|remove the|breaking|migration)\b/i;
function isDecision(step) {
  if (!step) return false;
  if (step.decide === true) return true;
  if (step.decide === false) return false;
  const head = String(step.prompt || '').split(/\r?\n/).slice(0, 4).join(' ');
  return DECIDE_RE.test(`${step.name || ''} ${head}`);
}

// Research or review work gets a read-only sub-agent (mtos then allows Read, Glob
// and Grep only): no files named and the step reads as looking, not changing.
function isReadOnly(step) {
  if (step.readOnly === true) return true;
  if ((step.files || []).length) return false;
  return /\b(research|review|read|audit|find|list|compare|investigate|look at)\b/i.test(step.name || '') && !/\b(fix|add|write|build|change|implement)\b/i.test(step.name || '');
}

function draftName(task, step) {
  const raw = `${task.id}-${step.id}`.toLowerCase().replace(/[^a-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '');
  return (raw || 'step').slice(0, MAX_NAME);
}

// The folders a step's files sit in: what the sub-agent may edit. Files at the top
// of the project own only themselves.
function ownsOf(step) {
  const out = new Set();
  for (const f of step.files || []) {
    const p = String(f).replace(/\\/g, '/').replace(/^\.\//, '').replace(/\/+$/, '');
    if (!p || p.startsWith('..') || path.isAbsolute(p)) continue;
    out.add(p);
  }
  return [...out].slice(0, 24);
}

const trim = (s, n) => (String(s || '').length <= n ? String(s || '') : String(s || '').slice(0, n - 1).trimEnd() + '…');

// The sub-agent's whole prompt: it sees nothing else. Rules first (the same fixed
// rules the board sends), then the step, then what it may edit and how to end.
function taskText(plan, task, step, { rules } = {}) {
  const owns = ownsOf(step);
  const tail = [
    '',
    owns.length ? `You may edit only: ${owns.join(', ')}. Anything else is read-only.` : 'Read-only: do not change any file.',
    step.verify ? `Done when this passes: ${step.verify}` : (task.doneWhen ? `The task is done when: ${trim(task.doneWhen, 200)}` : ''),
    'When finished, end your last message with the line [mtos: done].',
  ].filter(Boolean).join('\n');
  const head = [
    rules ? `Rules that never change:\n${trim(rules, 400)}\n` : '',
    `Project: ${trim(plan.title, 80)}. Task ${task.id}: ${trim(task.name, 120)}. Step ${step.id} of ${(task.subtasks || []).length}: ${trim(step.name, 120)}.`,
    '',
  ].join('\n');
  const room = MAX_TASK - head.length - tail.length;
  return head + trim(step.prompt || step.name || '', Math.max(200, room)) + tail;
}

function draftFor(plan, task, step, opts = {}) {
  const readOnly = isReadOnly(step);
  const d = {
    name: draftName(task, step),
    task: taskText(plan, task, step, opts),
    folder: '.',
    owns: readOnly ? [] : ownsOf(step),
    readOnly,
  };
  if (opts.model) d.model = String(opts.model);
  if (step.verify && !readOnly) d.check = String(step.verify);
  return d;
}

// What a run of one task looks like, in order: auto steps go to drafts; the first
// decision step (and everything after it) waits for the owner. Done steps are
// skipped. Steps with `after` wait for those to be done.
function planRun(task) {
  const steps = (task.subtasks || []).filter(s => s.status !== 'done');
  const doneIds = new Set((task.subtasks || []).filter(s => s.status === 'done').map(s => s.id));
  const out = { auto: [], decide: null, blocked: [], later: [] };
  for (const s of steps) {
    if (out.decide) { out.later.push(s); continue; }
    if (isDecision(s)) { out.decide = s; continue; }
    const waits = (s.after || []).filter(a => !doneIds.has(a));
    if (waits.length) out.blocked.push({ step: s, after: waits }); else out.auto.push(s);
  }
  return out;
}

// The Proctor's brief for one task: what the task is, which steps are its to send
// and which are the owner's, and the one rule that matters most.
function brief(plan, task, run, { rules } = {}) {
  const L = [];
  L.push(`# ${task.id} · ${task.name}`, '');
  if (plan.goal) L.push(`End goal, in the owner's words: ${plan.goal}`, '');
  if (task.doneWhen) L.push(`Done when: ${task.doneWhen}`, '');
  L.push('You are the Proctor. Throughline wrote the drafts below from this task\'s steps. Send them in order; send a step only after the ones it follows have passed. Do not do the work in your own pane.', '');
  L.push('| Step | Who | Draft | Note |', '|---|---|---|---|');
  for (const s of task.subtasks || []) {
    const who = s.status === 'done' ? 'done' : isDecision(s) ? '**owner decides**' : 'sub-agent';
    const d = s.status !== 'done' && !isDecision(s) ? `\`${draftName(task, s)}\`` : '';
    const note = s.status === 'done' ? '' : isDecision(s) ? 'Stop here. Ask the owner; do not guess.' : (s.after && s.after.length ? `after ${s.after.join(', ')}` : '');
    L.push(`| ${s.id} ${s.name} | ${who} | ${d} | ${note} |`);
  }
  L.push('');
  if (run.decide) L.push(`The first decision is **${run.decide.id} ${run.decide.name}**. Everything after it waits until the owner has answered in Throughline (the board shows the question). Do not send drafts for later steps.`, '');
  if (rules) L.push('Rules that never change:', '', rules.trim(), '');
  L.push('Results: mtos writes `.agent-terminal/results/<draft>.json`. Throughline imports them (`node tools/mtos.js import`) and marks a step done only when its check passed.', '');
  return L.join('\n');
}

function decisionFor(task, step) {
  return {
    task: task.id, step: step.id, name: step.name,
    question: `Step ${step.id} "${step.name}" is a decision: it changes structure, a contract, or removes something. Decide it before mtos continues.`,
    prompt: step.prompt || '',
    files: step.files || [],
    options: step.options || [],
    askedAt: new Date().toISOString(),
    answer: null,
  };
}

// Writes drafts, brief and decision files for one task. Returns what was written.
function writeRun(root, plan, taskId, opts = {}) {
  const task = (plan.tasks || []).find(t => t.id === taskId);
  if (!task) throw new Error(`no task ${taskId}`);
  const run = planRun(task);
  const draftsDir = path.join(root, DRAFTS);
  const taskDir = path.join(root, DIR, task.id);
  fs.mkdirSync(draftsDir, { recursive: true });
  fs.mkdirSync(taskDir, { recursive: true });
  const index = readIndex(root);
  const written = { drafts: [], decision: null, blocked: run.blocked.map(b => ({ step: b.step.id, after: b.after })), later: run.later.map(s => s.id), brief: '' };
  for (const s of run.auto) {
    const d = draftFor(plan, task, s, opts);
    const file = path.join(draftsDir, `${d.name}.json`);
    if (fs.existsSync(file) && !opts.force) { written.drafts.push({ step: s.id, name: d.name, skipped: 'draft exists' }); continue; }
    fs.writeFileSync(file, JSON.stringify(d, null, 2) + '\n', 'utf8');
    index.drafts[d.name] = { task: task.id, step: s.id, at: new Date().toISOString() };
    written.drafts.push({ step: s.id, name: d.name, file: path.relative(root, file) });
  }
  if (run.decide) {
    const dec = decisionFor(task, run.decide);
    const file = path.join(taskDir, `decide-${run.decide.id}.json`);
    if (!fs.existsSync(file)) fs.writeFileSync(file, JSON.stringify(dec, null, 2) + '\n', 'utf8');
    written.decision = { step: run.decide.id, name: run.decide.name, file: path.relative(root, file) };
  }
  const b = brief(plan, task, run, opts);
  const bfile = path.join(taskDir, 'brief.md');
  fs.writeFileSync(bfile, b, 'utf8');
  written.brief = path.relative(root, bfile);
  writeIndex(root, index);
  return written;
}

// Open decisions across tasks, for the board.
function decisions(root) {
  const base = path.join(root, DIR);
  if (!fs.existsSync(base)) return [];
  const out = [];
  for (const t of fs.readdirSync(base)) {
    const dir = path.join(base, t);
    if (!fs.statSync(dir).isDirectory()) continue;
    for (const f of fs.readdirSync(dir)) {
      if (!/^decide-.*\.json$/.test(f)) continue;
      try { const d = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')); d.file = path.relative(root, path.join(dir, f)); out.push(d); } catch { /* a half-written file */ }
    }
  }
  return out.sort((a, b) => String(a.askedAt).localeCompare(String(b.askedAt)));
}

// The owner answers a decision: the answer is kept on the step as a request the next
// prompt rewrite folds in, the step stops being a decision, and the run can go on.
function answerDecision(root, plan, taskId, stepId, answer, { by = 'owner' } = {}) {
  const task = (plan.tasks || []).find(t => t.id === taskId);
  const step = task && (task.subtasks || []).find(s => s.id === stepId);
  if (!step) throw new Error(`no step ${taskId}/${stepId}`);
  const file = path.join(root, DIR, taskId, `decide-${stepId}.json`);
  let dec = null;
  try { dec = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { dec = decisionFor(task, step); }
  dec.answer = { text: String(answer || '').trim(), by, at: new Date().toISOString() };
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(dec, null, 2) + '\n', 'utf8');
  step.decide = false;
  step.requests = [...(step.requests || []), { text: `Owner decided: ${dec.answer.text}`, at: dec.answer.at, by, applied: false }];
  return dec;
}

function indexPath(root) { return path.join(root, DIR, 'index.json'); }
function readIndex(root) {
  try { const i = JSON.parse(fs.readFileSync(indexPath(root), 'utf8')); return { drafts: i.drafts || {}, imported: i.imported || {} }; } catch { return { drafts: {}, imported: {} }; }
}
function writeIndex(root, index) {
  fs.mkdirSync(path.dirname(indexPath(root)), { recursive: true });
  fs.writeFileSync(indexPath(root), JSON.stringify(index, null, 2) + '\n', 'utf8');
}

// Results mtos has written for drafts this module made, newest state of each.
function readResults(root) {
  const dir = path.join(root, RESULTS);
  const index = readIndex(root);
  if (!fs.existsSync(dir)) return [];
  const out = [];
  for (const f of fs.readdirSync(dir)) {
    if (!f.endsWith('.json')) continue;
    const name = f.slice(0, -5);
    const ref = index.drafts[name];
    if (!ref) continue; // not ours
    try {
      const r = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
      out.push({ name, task: ref.task, step: ref.step, status: String(r.status || ''), why: r.why, said: r.said, exitCode: r.exitCode, check: r.check, changes: r.changes, reasons: r.reasons, mtime: fs.statSync(path.join(dir, f)).mtimeMs });
    } catch { /* being written */ }
  }
  return out;
}

const ENDED = new Set(['passed', 'failed', 'stopped', 'rejected', 'denied']);

// Brings ended results onto the board: a result on the step by "mtos", met when the
// check passed; a passed step is marked done by mtos. Each ended result is imported
// once (by name and mtime), so a reopened sub-agent that passes again imports again.
function importResults(root, plan, { record, setResult, now = () => new Date().toISOString() } = {}) {
  const index = readIndex(root);
  const done = [];
  for (const r of readResults(root)) {
    if (!ENDED.has(r.status)) continue;
    const key = `${r.name}@${Math.round(r.mtime)}`;
    if (index.imported[key]) continue;
    const task = (plan.tasks || []).find(t => t.id === r.task);
    const step = task && (task.subtasks || []).find(s => s.id === r.step);
    if (!step) continue;
    const met = r.status === 'passed' ? true : r.status === 'failed' ? false : null;
    const text = r.status === 'passed' ? (r.said || r.why || 'mtos: passed') : `mtos: ${r.status}${r.why ? ': ' + r.why : ''}${Array.isArray(r.reasons) && r.reasons.length ? ' (' + r.reasons.join('; ') + ')' : ''}`;
    const check = r.check && typeof r.check === 'object' ? { command: r.check.command || step.verify, exitCode: r.check.exitCode, tail: trim(r.check.output || r.check.tail || '', 400) } : undefined;
    const previous = step.result ? { ...step.result } : undefined;
    if (setResult) setResult(step, { text: trim(text, 2000), met, check }, 'mtos');
    else step.result = { text: trim(text, 2000), met, by: 'mtos', at: now(), ...(check ? { check } : {}) };
    if (met === true) { step.status = 'done'; step.doneAt = now(); step.doneBy = 'mtos'; }
    if (record) record(root, { task: task.id, step: step.id, text: trim(text, 2000), met, by: 'mtos', previous, check: check && { command: check.command, code: check.exitCode } });
    index.imported[key] = { task: task.id, step: step.id, status: r.status, at: now() };
    done.push({ task: task.id, step: step.id, status: r.status, met });
  }
  writeIndex(root, index);
  return done;
}

module.exports = { DRAFTS, RESULTS, DIR, MAX_NAME, MAX_TASK, writeIndex, isDecision, isReadOnly, draftName, ownsOf, taskText, draftFor, planRun, brief, decisionFor, writeRun, decisions, answerDecision, readResults, importResults, readIndex };

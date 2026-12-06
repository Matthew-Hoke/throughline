'use strict';
// The result log: one line per event, appended, never rewritten.
//   .throughline/results.jsonl
// It records what prompt each step got (and which skill version and model wrote it) and what came of it
// (the result text, whether done-when was met, who said so). plan.json keeps only the latest state of a
// step; this file keeps every version, which is what the skill lab needs to learn from real use.

const fs = require('fs');
const path = require('path');

const FILE = 'results.jsonl';
function logPath(root) { return path.join(root, '.throughline', FILE); }

// Which rules really went into the prompt: the step-prompter skill and its version, or the built-in
// PROMPT_RULES (skill "prompt-rules") when the skill folder is missing. Asked of core/claude.js itself,
// so the log can't claim a skill the board didn't send.
function skillInfo() {
  const { skill, skillVersion, wired } = require('./claude').promptSource();
  return { skill, skillVersion, wired };
}

function record(root, event) {
  const line = { at: new Date().toISOString(), ...event };
  fs.mkdirSync(path.dirname(logPath(root)), { recursive: true });
  fs.appendFileSync(logPath(root), JSON.stringify(line) + '\n');
  return line;
}

// prompt: a step got a (new) prompt
function recordPrompt(root, { task, step, prompt, by = 'claude', model, skill, prefs = 0, at, imported }) {
  if (!prompt) return null;
  return record(root, { kind: 'prompt', task, step, by, model: model || 'default', ...(skill || {}), prefs: Number(prefs) || 0, chars: String(prompt).length, prompt: String(prompt), ...(at ? { at } : {}), ...(imported ? { imported: true } : {}) });
}

// result: someone said what came of a step. `previous` is the result it replaces, if any.
// by: owner (typed on the board), claude (the agent's own report), or check (the board ran the step's verify
// command: the only result nobody wrote). overruled: a check said the opposite of what claude reported.
function recordResult(root, { task, step, text, met, fault, by = 'owner', previous, at, imported, check }) {
  const redo = !!(previous && previous.by === 'claude' && by === 'owner' && (previous.met !== met || (text && text !== previous.text)));
  const overruled = !!(previous && previous.by === 'claude' && by === 'check' && previous.met !== undefined && previous.met !== null && previous.met !== met);
  return record(root, { kind: 'result', task, step, by, met: met === undefined ? null : met, text: text || '', redo, overruled, previousMet: previous ? previous.met : undefined, ...(fault ? { fault } : {}), ...(check ? { check } : {}), ...(at ? { at } : {}), ...(imported ? { imported: true } : {}) });
}

// done: a step was marked done (by the board, an agent through MCP, or tools/board.js). Filled in by code
// with no model: the step's file list, and from git which files were committed to while the step was worked
// on (`touched`, from `since` to now) and which of those its file list does not name (`outside`). Kept apart
// from result rows on purpose: it says nothing about whether the step worked, so it never counts as a
// result and never overwrites one (copies of the board that predate it skip it). Without git or a prompt
// time the row carries no touched/outside.
const MAX_TOUCHED = 200;
function recordDone(root, { task, step, by = 'owner', promptAt, since, sinceFrom, files, touched, at }) {
  const row = { kind: 'done', task, step, by, ...(promptAt ? { promptAt } : {}), files: Array.isArray(files) ? files.slice(0, 24) : [] };
  if (Array.isArray(touched)) {
    row.since = since; row.sinceFrom = sinceFrom;
    row.touched = touched.slice(0, MAX_TOUCHED);
    if (touched.length > MAX_TOUCHED) row.moreTouched = touched.length - MAX_TOUCHED;
    row.outside = outsideOf(touched, row.files).slice(0, MAX_TOUCHED);
  }
  return record(root, { ...row, ...(at ? { at } : {}) });
}

// Which of the touched files the step's list does not name. A listed folder ("docs/") covers what is in it.
// Paths compare with forward slashes and without case (the board runs on Windows).
const normFile = f => String(f || '').replace(/\\/g, '/').replace(/^\.\//, '').replace(/\/+$/, '').toLowerCase();
function outsideOf(touched, files) {
  const listed = (files || []).map(normFile).filter(Boolean);
  return (touched || []).filter(f => { const n = normFile(f); return !listed.some(l => n === l || n.startsWith(`${l}/`)); });
}

// Where a step's own commits start, for `touched`. Every step of a breakdown gets its prompt at the same
// moment, so counting from the prompt alone would give a later step every earlier step's commits. The
// window starts at the latest of: the prompt, the step being started, the task's last other step marked
// done before now. Returns { at, from } or null when the step has no readable prompt time.
function windowStart(task, step, now = Date.now()) {
  const p = Date.parse(step && step.promptAt);
  if (!Number.isFinite(p)) return null;
  let best = { ms: p, at: step.promptAt, from: 'prompt' };
  const s = Date.parse(step.startedAt);
  if (Number.isFinite(s) && s > best.ms && s <= now) best = { ms: s, at: step.startedAt, from: 'started' };
  for (const o of (task && task.subtasks) || []) {
    if (o.id === step.id || o.status !== 'done') continue;
    const d = Date.parse(o.doneAt);
    if (Number.isFinite(d) && d > best.ms && d <= now) best = { ms: d, at: o.doneAt, from: `${o.id} done` };
  }
  return { at: best.at, from: best.from };
}

function read(root) {
  if (!fs.existsSync(logPath(root))) return [];
  return fs.readFileSync(logPath(root), 'utf8').split('\n').filter(Boolean).map(l => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
}

// One row per step: the last prompt it got, the last result, the last time it was marked done (with the
// files git saw), plus counts.
function steps(root) {
  const by = {};
  for (const e of read(root)) {
    const k = `${e.task}.${e.step}`;
    const r = (by[k] ||= { task: e.task, step: e.step, prompts: 0, results: 0, redo: 0, done: 0, checked: 0 });
    if (e.kind === 'prompt') { r.prompts++; r.prompt = e.prompt; r.skill = e.skill; r.skillVersion = e.skillVersion; r.model = e.model; r.promptAt = e.at; }
    if (e.kind === 'result') { r.results++; r.met = e.met; r.result = e.text; r.resultBy = e.by; r.resultAt = e.at; r.fault = e.fault; if (e.redo) r.redo++; if (e.overruled) r.overruled = (r.overruled || 0) + 1; if (e.by === 'check') { r.checked++; r.checkMet = e.met; } }
    if (e.kind === 'done') {
      r.done++; r.doneAt = e.at; r.doneBy = e.by;
      if (Array.isArray(e.touched)) { r.touched = e.touched; r.outside = e.outside || []; r.since = e.since; }
    }
  }
  return Object.values(by);
}

// Rework: a step whose touched files include one that an earlier finished step of the same task touched.
// One entry per later step, with the earlier steps and the shared files. Only steps marked done since the
// done row exists have touched files, so older work is not counted.
function rework(root, rows = steps(root)) {
  const out = [];
  const byTask = {};
  for (const r of rows) if (r.doneAt && Array.isArray(r.touched) && r.touched.length) (byTask[r.task] ||= []).push(r);
  for (const list of Object.values(byTask)) {
    list.sort((a, b) => String(a.doneAt).localeCompare(String(b.doneAt)));
    list.forEach((b, i) => {
      const mine = new Set(b.touched.map(normFile));
      const earlier = list.slice(0, i).filter(a => a.doneAt < b.doneAt);
      const hits = earlier.map(a => ({ step: a.step, files: a.touched.filter(f => mine.has(normFile(f))) })).filter(h => h.files.length);
      if (hits.length) out.push({ task: b.task, step: b.step, earlier: hits.map(h => h.step), files: [...new Set(hits.flatMap(h => h.files))] });
    });
  }
  return out;
}

// Steps the plan shows as done, as "TASK.Sn" keys: a step finished before done rows were written has none.
function doneInPlan(root) {
  try {
    const P = require('./plan');
    if (!P.exists(root)) return new Set();
    return new Set(P.load(root).tasks.flatMap(t => (t.subtasks || []).filter(s => s.status === 'done').map(s => `${t.id}.${s.id}`)));
  } catch { return new Set(); }
}

// The numbers a person wants: how often prompts led to a met done-when, by skill version.
//   finished     steps with a result (as before)
//   markedDone   steps marked done (a done row, or done in the plan)
//   noResult     marked done but no result at all: the part of the evidence that is missing
//   byOwner / byClaude   whose word the last result is: the owner's (confirmed) or claude's (self-graded)
//   firstTry     last result met, the owner did not overrule it, and it was marked done only once
//   withOutside  done with committed files its file list does not name
//   rework       done with a file an earlier finished step of the same task had touched
function summary(root) {
  const all = steps(root);
  const rows = all.filter(r => r.prompt);
  const planDone = doneInPlan(root);
  const reworked = new Set(rework(root, all).map(x => `${x.task}.${x.step}`));
  const bySkill = {};
  for (const r of rows) {
    const k = `${r.skill || '?'}@${r.skillVersion || '?'}`;
    const s = (bySkill[k] ||= { skill: k, prompted: 0, finished: 0, met: 0, notMet: 0, redone: 0, rewritten: 0, faultSaid: 0, faulted: 0, stale: 0, missed: 0, wrong: 0,
      markedDone: 0, noResult: 0, byOwner: 0, byClaude: 0, byCheck: 0, checkMet: 0, checkNotMet: 0, overruled: 0, firstTry: 0, withOutside: 0, rework: 0 });
    s.prompted++;
    if (r.results) s.finished++;
    if (r.met === true) s.met++;
    if (r.met === false) s.notMet++;
    if (r.redo) s.redone++;
    if (r.prompts > 1) s.rewritten++;
    // faultSaid: results that say whether the prompt was at fault; faulted: those that say it was
    if (r.fault) { s.faultSaid++; if (r.fault !== 'none') { s.faulted++; if (s[r.fault] !== undefined) s[r.fault]++; } }
    const key = `${r.task}.${r.step}`;
    if (r.done || planDone.has(key)) { s.markedDone++; if (!r.results) s.noResult++; }
    if (r.results && r.resultBy === 'owner') s.byOwner++;
    if (r.results && r.resultBy === 'claude') s.byClaude++;
    // checked: the board ran the verify command; what it said is the independent number
    if (r.checked) { s.byCheck++; if (r.checkMet === true) s.checkMet++; if (r.checkMet === false) s.checkNotMet++; }
    if (r.overruled) s.overruled++;
    if (r.met === true && !r.redo && r.done <= 1) s.firstTry++;
    if (r.outside && r.outside.length) s.withOutside++;
    if (reworked.has(key)) s.rework++;
  }
  return Object.values(bySkill);
}

// The newest results that say the prompt was at fault, as short lines for the next breakdown.
const FAULT_WORDS = { stale: 'a quoted fact was out of date', missed: 'existing code was missed or misdescribed', wrong: 'an instruction was wrong' };
// `before` (an ISO time) keeps only results logged before it and `exceptTask` leaves one task's own results
// out: a replay of an old task (core/pack.js) gets the lessons the board had when that task was broken down.
function lessons(root, limit = 5, { before, exceptTask } = {}) {
  return steps(root)
    .filter(r => FAULT_WORDS[r.fault] && r.result)
    .filter(r => (!before || String(r.resultAt || '') < String(before)) && (!exceptTask || r.task !== exceptTask))
    .sort((a, b) => String(b.resultAt).localeCompare(String(a.resultAt)))
    .slice(0, limit)
    .map(r => `${r.task}.${r.step} (${FAULT_WORDS[r.fault]}): ${String(r.result).replace(/\s+/g, ' ').slice(0, 260)}`);
}

module.exports = { FILE, logPath, skillInfo, record, recordPrompt, recordResult, recordDone, outsideOf, windowStart, read, steps, rework, summary, lessons };

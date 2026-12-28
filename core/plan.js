'use strict';
// The plan file: .throughline/plan.json in the project folder. It holds the
// kinds of work, the tasks, the releases they feed, today's status and the
// change log. Code-change snapshots sit beside it in .throughline/diffs/.

const fs = require('fs');
const path = require('path');
const SUB = require('./subtasks');

const DIR = '.throughline';
const FILE = 'plan.json';
const STATUSES = ['todo', 'active', 'paused', 'done'];
const DAY_STATES = ['active', 'paused', 'done'];

const DEFAULT_CATEGORIES = [
  { id: 'plan', name: 'Planning & design', color: '#4F6CF0', blurb: 'What to build and how it should look' },
  { id: 'build', name: 'Build', color: '#6F9452', blurb: 'The code and content that make it work' },
  { id: 'fix', name: 'Fix & polish', color: '#7D5BC7', blurb: 'Bugs, feel and finish' },
  { id: 'ship', name: 'Test & release', color: '#C25B8C', blurb: 'Checks, packaging and getting it to people' },
];

function planDir(root) { return path.join(root, DIR); }
function planPath(root) { return path.join(root, DIR, FILE); }
function diffsDir(root) { return path.join(root, DIR, 'diffs'); }
function exists(root) { return fs.existsSync(planPath(root)); }

function today() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function blank({ title = 'Project plan', days = 14 } = {}) {
  return normalize({
    schema: 1, rev: 0, title, tag: '', lede: '',
    days, today: 1, dayState: 'active', updated: today(),
    latest: 'The plan is set up. Add tasks, or ask Claude to propose some.',
    waiting: [], decisions: [],
    categories: DEFAULT_CATEGORIES.map(c => ({ ...c })),
    milestones: [{ id: 'release', name: 'First release', when: `end of day ${days}`, day: days, gate: false }],
    tasks: [], changes: [],
  });
}

// Work estimate for a task: lines of code/content to add, change or delete,
// and hours of focused work. Missing numbers stay missing.
function normEstimate(e) {
  if (!e || typeof e !== 'object') return undefined;
  const num = v => v !== '' && v !== null && v !== undefined && Number.isFinite(+v);
  const lines = num(e.lines) ? Math.max(0, Math.round(+e.lines)) : undefined;
  const hours = num(e.hours) ? Math.max(0, Math.round(+e.hours * 10) / 10) : undefined;
  if (lines === undefined && hours === undefined) return undefined;
  return { lines, hours, by: e.by ? String(e.by) : undefined, note: e.note ? String(e.note).slice(0, 200) : undefined };
}

// unknown keys of a plain object (skipping anything that could alter prototypes)
const extras = o => {
  const r = {};
  if (o && typeof o === 'object' && !Array.isArray(o)) for (const [k, v] of Object.entries(o)) if (k !== '__proto__' && k !== 'constructor' && k !== 'prototype') r[k] = v;
  return r;
};

const str = (v, d = '') => (typeof v === 'string' ? v : v == null ? d : String(v));
const int = (v, d) => (Number.isFinite(+v) && v !== '' && v !== null ? Math.round(+v) : d);

function normalize(p) {
  p = p && typeof p === 'object' ? p : {};
  const out = {
    schema: 1,
    rev: int(p.rev, 0),
    title: str(p.title, 'Project plan'),
    tag: str(p.tag),
    lede: str(p.lede),
    repo: p.repo ? str(p.repo) : undefined,
    days: Math.max(1, int(p.days, 14)),
    // optional named steps (e.g. stages L0..L6) instead of plain numbered days
    unit: str(p.unit, 'Day').trim() || 'Day',
    // how the Flow draws: milestones across with cards fanning off (flow), or milestones down the
    // left with the project's stages as columns (pipeline). Picked by hand for now; detection may
    // propose it later but never sets it.
    layout: ['flow', 'pipeline'].includes(p.layout) ? p.layout : 'flow',
    // a step may also be a milestone: the decision it stands for, why, what it needs and what to know
    steps: (Array.isArray(p.steps) ? p.steps : []).map(s => {
      const o = { short: str(s && s.short).trim(), name: str(s && s.name).trim() };
      for (const k of ['when', 'decision', 'why']) if (s && s[k]) o[k] = str(s[k]).slice(0, 2000);
      for (const k of ['needs', 'info']) if (s && Array.isArray(s[k]) && s[k].length) o[k] = s[k].map(x => str(x).slice(0, 600)).filter(Boolean);
      return o;
    }).filter(s => s.short),
    today: Math.max(1, int(p.today, 1)),
    dayState: DAY_STATES.includes(p.dayState) ? p.dayState : 'active',
    updated: str(p.updated, today()),
    latest: str(p.latest),
    waiting: Array.isArray(p.waiting) ? p.waiting.map(w => str(w)).filter(Boolean) : [],
    decisions: (Array.isArray(p.decisions) ? p.decisions : []).map(d => ({ label: str(d.label), value: str(d.value), note: str(d.note) })),
    categories: (Array.isArray(p.categories) && p.categories.length ? p.categories : DEFAULT_CATEGORIES).map(c => ({
      id: str(c.id).trim() || 'work', name: str(c.name, c.id), color: /^#[0-9a-f]{6}$/i.test(c.color) ? c.color : '#9AAAC2',
      blurb: str(c.blurb), prefix: c.prefix ? str(c.prefix) : undefined,
    })),
    milestones: (Array.isArray(p.milestones) ? p.milestones : []).map(m => ({
      id: str(m.id), name: str(m.name, m.id), when: str(m.when), day: m.day == null ? null : int(m.day, null), gate: !!m.gate,
    })),
    tasks: [], changes: [],
    // the source document's other breakdowns (figures, tables), shown on the Reference tab
    notes: (Array.isArray(p.notes) ? p.notes : []).map(n => ({
      id: str(n && n.id), eyebrow: str(n && n.eyebrow), title: str(n && n.title), text: str(n && n.text),
      svg: n && n.svg ? str(n.svg).slice(0, 400000) : undefined,
      caption: str(n && n.caption),
      tableTitle: n && n.tableTitle ? str(n.tableTitle) : undefined,
      table: n && n.table && Array.isArray(n.table.rows) ? {
        head: (Array.isArray(n.table.head) ? n.table.head : []).map(x => str(x)),
        rows: n.table.rows.map(r => (Array.isArray(r) ? r : []).map(x => str(x))),
      } : undefined,
    })).filter(n => n.title || n.svg || n.table),
  };
  if (out.steps.length) out.days = out.steps.length;
  out.today = Math.min(out.today, out.days);
  const catIds = new Set(out.categories.map(c => c.id));
  out.tasks = (Array.isArray(p.tasks) ? p.tasks : []).map(t => {
    const start = Math.max(1, int(t.start, 1));
    return {
      ...extras(t), // fields this version does not know survive a save
      id: str(t.id), cat: catIds.has(t.cat) ? t.cat : out.categories[0].id,
      name: str(t.name, t.id), short: str(t.short) || str(t.name).split(/\s+/).slice(0, 2).join(' '),
      start, end: Math.max(start, int(t.end, start)),
      feeds: t.feeds ? str(t.feeds) : (out.milestones[0] ? out.milestones[0].id : ''),
      detail: str(t.detail), doneWhen: str(t.doneWhen),
      status: STATUSES.includes(t.status) ? t.status : 'todo',
      estimate: normEstimate(t.estimate),
      after: Array.isArray(t.after) && t.after.length ? t.after.map(x => str(x)).filter(Boolean) : undefined,
      startedAt: t.startedAt ? str(t.startedAt) : undefined,
      doneAt: t.doneAt ? str(t.doneAt) : undefined,
      // the steps inside the task, each with its own prompt (core/subtasks.js)
      subtasks: SUB.normalize(t.subtasks),
      stepsGoal: t.stepsGoal ? str(t.stepsGoal).slice(0, 4000) : undefined,
      stepsNote: t.stepsNote ? str(t.stepsNote).slice(0, 600) : undefined,
    };
  }).filter(t => t.id);
  for (const t of out.tasks) for (const k of ['subtasks', 'stepsGoal', 'stepsNote']) if (t[k] === undefined) delete t[k];
  out.changes = (Array.isArray(p.changes) ? p.changes : []).map(c => ({
    ...extras(c),
    id: str(c.id), date: str(c.date), title: str(c.title), summary: str(c.summary),
    what: str(c.what), why: str(c.why),
    tasks: Array.isArray(c.tasks) ? c.tasks.map(x => str(x)) : [],
    steps: Array.isArray(c.steps) && c.steps.length ? c.steps.map(x => str(x)).filter(x => SUB.parseRef(x)) : undefined,
    commits: Array.isArray(c.commits) ? c.commits.map(x => str(x)) : [],
    files: Array.isArray(c.files) ? c.files.map(f => ({
      path: str(f.path), status: str(f.status, 'modified'), added: int(f.added, 0), removed: int(f.removed, 0),
      binary: f.binary ? true : undefined, ranges: f.ranges ? str(f.ranges) : undefined,
    })) : [],
    patch: c.patch ? str(c.patch) : undefined,
    by: c.by ? str(c.by) : undefined,
    minutes: c.minutes !== null && c.minutes !== '' && c.minutes !== undefined && Number.isFinite(+c.minutes) ? Math.max(0, Math.round(+c.minutes)) : undefined,
  })).filter(c => c.id);
  for (const c of out.changes) if (c.steps === undefined) delete c.steps;
  // keep top-level fields a newer version wrote, so an older copy of the
  // board (still open somewhere) cannot drop them when it saves
  for (const [k, v] of Object.entries(extras(p))) if (!(k in out)) out[k] = v;
  if (!out.repo) delete out.repo;
  return out;
}

function load(root) {
  const file = planPath(root);
  const raw = fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '');
  return normalize(JSON.parse(raw));
}

// Write atomically so a reader (the board, another Claude session) never sees
// half a file.
const afterSave = [];
function onSave(fn) { afterSave.push(fn); }
function save(root, plan) {
  fs.mkdirSync(planDir(root), { recursive: true });
  const file = planPath(root);
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(normalize(plan), null, 2) + '\n', 'utf8');
  fs.renameSync(tmp, file);
  for (const fn of afterSave) { try { fn(root, plan); } catch { /* a view, never the board */ } }
}

class ConflictError extends Error {
  constructor(rev) { super('The plan changed on disk since it was loaded. Reload and try again.'); this.code = 'CONFLICT'; this.rev = rev; }
}

// Load, change, save in one step, bumping rev and the updated date.
// `expectRev` guards whole-plan edits from the board against a newer file.
function mutate(root, fn, { expectRev } = {}) {
  const plan = load(root);
  if (expectRev !== undefined && expectRev !== plan.rev) throw new ConflictError(plan.rev);
  // which tasks this edit touches: the board shows a task as being worked on
  // right now while its last touch is recent (touchedAt)
  const snap = t => JSON.stringify({ ...t, touchedAt: undefined });
  const before = new Map(plan.tasks.map(t => [t.id, snap(t)]));
  const notes = new Set(plan.changes.map(c => c.id));
  const result = fn(plan);
  const now = new Date().toISOString();
  const logged = new Set(plan.changes.filter(c => !notes.has(c.id)).flatMap(c => c.tasks || []));
  for (const t of plan.tasks) if (before.get(t.id) !== snap(t) || logged.has(t.id)) t.touchedAt = now;
  plan.rev += 1;
  plan.updated = today();
  save(root, plan);
  return { plan: load(root), result };
}

function init(root, opts) {
  if (exists(root)) return load(root);
  const plan = blank(opts);
  save(root, plan);
  return plan;
}

function catPrefix(plan, catId) {
  const c = plan.categories.find(x => x.id === catId);
  return (c && c.prefix) || String(catId || 'task').replace(/[^a-z0-9]/gi, '').slice(0, 6).toUpperCase() || 'TASK';
}

function nextTaskId(plan, catId) {
  const prefix = catPrefix(plan, catId);
  let n = 0;
  for (const t of plan.tasks) {
    const m = new RegExp(`^${prefix}-(\\d+)$`).exec(t.id);
    if (m) n = Math.max(n, +m[1]);
  }
  return `${prefix}-${n + 1}`;
}

function nextChangeId(plan) {
  let n = 0;
  for (const c of plan.changes) { const m = /^CH-(\d+)$/.exec(c.id); if (m) n = Math.max(n, +m[1]); }
  return `CH-${n + 1}`;
}

// "D4" / "D4–5" for days, "L2A" / "L2A–L3" for named steps
function stepShort(plan, n) { const s = plan.steps && plan.steps[n - 1]; return s ? s.short : `D${n}`; }
function span(plan, t) {
  if (!plan.steps || !plan.steps.length) return t.start === t.end ? `D${t.start}` : `D${t.start}–${t.end}`;
  return t.start === t.end ? stepShort(plan, t.start) : `${stepShort(plan, t.start)}–${stepShort(plan, t.end)}`;
}
function where(plan) {
  if (!plan.steps || !plan.steps.length) return `Day ${plan.today} of ${plan.days}`;
  const s = plan.steps[plan.today - 1];
  return `${plan.unit} ${s ? `${s.short} (${s.name})` : plan.today}, ${plan.today} of ${plan.days}`;
}

// Work numbers per task, for sizing shapes and estimating what is left.
// - lines: added + deleted lines from the task's change notes (a note shared by
//   several tasks is split between them)
// - tokens: a rough measure of what writing those lines costs (TOKENS_PER_LINE)
// - spent: hours tracked (minutes on change notes, else started -> done if < 24 h)
// - size: what the shape shows: real lines once done, else the estimate, else a
//   rough guess from the task's length (marked as a guess)
const TOKENS_PER_LINE = 12;
const GUESS_LINES_PER_DAY = 150;
const GUESS_HOURS_PER_DAY = 2.5;
function metrics(plan) {
  const by = {};
  for (const t of plan.tasks) by[t.id] = { added: 0, removed: 0, minutes: 0, changes: 0 };
  for (const c of plan.changes) {
    const ids = c.tasks.filter(id => by[id]);
    if (!ids.length) continue;
    const a = c.files.reduce((n, f) => n + (f.added || 0), 0);
    const r = c.files.reduce((n, f) => n + (f.removed || 0), 0);
    for (const id of ids) {
      by[id].added += a / ids.length; by[id].removed += r / ids.length;
      by[id].minutes += (c.minutes || 0) / ids.length; by[id].changes += 1;
    }
  }
  const totals = { linesDone: 0, added: 0, removed: 0, tokensDone: 0, hoursLeft: 0, linesLeft: 0, spent: 0, unestimated: 0, guessed: 0, doneEst: 0 };
  for (const t of plan.tasks) {
    const m = by[t.id];
    m.added = Math.round(m.added); m.removed = Math.round(m.removed);
    m.lines = m.added + m.removed;
    let spent = m.minutes ? m.minutes / 60 : null;
    if (!spent && t.startedAt && t.doneAt) {
      const h = (Date.parse(t.doneAt) - Date.parse(t.startedAt)) / 3600000;
      if (h > 0 && h < 24) spent = h;
    }
    m.spent = spent ? Math.round(spent * 10) / 10 : null;
    const span = t.end - t.start + 1;
    m.steps = t.subtasks ? SUB.numbers(t, plan.changes) : null;
    let est = t.estimate || null;
    if ((!est || est.lines === undefined) && m.steps && m.steps.estimated) est = { ...(est || {}), lines: m.steps.estLines, by: (est && est.by) || 'steps' };
    m.estimate = est;
    m.guess = { lines: span * GUESS_LINES_PER_DAY, hours: span * GUESS_HOURS_PER_DAY };
    if (t.status === 'done' && m.lines > 0) { m.size = m.lines; m.sizeFrom = 'actual'; }
    else if (est && est.lines !== undefined) { m.size = est.lines; m.sizeFrom = 'estimate'; }
    else if (m.lines > 0) { m.size = m.lines; m.sizeFrom = 'actual'; }
    else { m.size = m.guess.lines; m.sizeFrom = 'guess'; }
    m.tokens = Math.round(m.size * TOKENS_PER_LINE);
    m.hoursLeft = t.status === 'done' ? 0 : (est && est.hours !== undefined ? est.hours : m.guess.hours);
    if (t.status === 'done') {
      totals.linesDone += m.lines; totals.added += m.added; totals.removed += m.removed;
      if (m.sizeFrom !== 'actual') totals.doneEst += m.size;
    }
    else {
      totals.hoursLeft += m.hoursLeft; totals.linesLeft += m.size;
      if (!est || est.hours === undefined) totals.unestimated += 1;
    }
    if (m.sizeFrom === 'guess') totals.guessed += 1;
    if (m.spent) totals.spent += m.spent;
  }
  totals.tokensDone = totals.linesDone * TOKENS_PER_LINE;
  totals.tokensLeft = totals.linesLeft * TOKENS_PER_LINE;
  totals.hoursLeft = Math.round(totals.hoursLeft * 10) / 10;
  totals.spent = Math.round(totals.spent * 10) / 10;
  return { byTask: by, totals, TOKENS_PER_LINE };
}

function stats(plan) {
  const byCat = {};
  for (const c of plan.categories) byCat[c.id] = { total: 0, done: 0 };
  for (const t of plan.tasks) {
    const b = byCat[t.cat] || (byCat[t.cat] = { total: 0, done: 0 });
    b.total++; if (t.status === 'done') b.done++;
  }
  const done = plan.tasks.filter(t => t.status === 'done').length;
  return { total: plan.tasks.length, done, byCat, changes: plan.changes.length };
}

function upsertTask(plan, input) {
  const t = { ...input };
  if (!t.id) t.id = nextTaskId(plan, t.cat);
  const i = plan.tasks.findIndex(x => x.id === t.id);
  if (i >= 0) plan.tasks[i] = { ...plan.tasks[i], ...t };
  else plan.tasks.push(t);
  return t.id;
}

function upsertChange(plan, input) {
  const c = { ...input };
  if (!c.id) c.id = nextChangeId(plan);
  if (!c.date) c.date = today();
  const i = plan.changes.findIndex(x => x.id === c.id);
  if (i >= 0) plan.changes[i] = { ...plan.changes[i], ...c };
  else plan.changes.unshift(c); // newest first, like the tracker
  return c.id;
}

module.exports = { onSave,
  DIR, STATUSES, DAY_STATES, DEFAULT_CATEGORIES,
  planDir, planPath, diffsDir, exists, blank, normalize, load, save, mutate, init,
  nextTaskId, nextChangeId, stats, metrics, stepShort, span, where, normEstimate, TOKENS_PER_LINE, upsertTask, upsertChange, today, ConflictError,
};

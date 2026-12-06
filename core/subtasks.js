'use strict';
// Steps inside a task (stored as task.subtasks): the small pieces of work a
// task breaks into, in order. Each step carries the lines it should add and
// delete, its language, the agent or skill that should do it, the prompt that
// executes it, and checks that say it is done. The owner can ask for changes
// to a step; those are folded into its prompt (by Claude, or as written)
// before the step runs. Earlier prompts are kept so a rewrite can be undone.
//
// A step's order: `after` lists the steps that must finish first. With no
// `after`, a step follows the one before it in the list; `after: []` means it
// can start at once.

const fs = require('fs');
const path = require('path');
const os = require('os');

const STATUSES = ['todo', 'active', 'done'];
const MAX_STEPS = 24;
const MAX_PROMPT = 16000;
const MAX_HISTORY = 8;
const MAX_REQUESTS = 40;
const ID_RE = /^S\d{1,3}$/;
const REF_RE = /^(.+)\.(S\d{1,3})$/;

const str = (v, d = '') => (typeof v === 'string' ? v : v == null ? d : String(v));
const cut = (v, n) => str(v).slice(0, n);
const lines = v => {
  if (!Number.isFinite(+v) || v === '' || v === null || v === undefined) return undefined;
  return Math.max(0, Math.round(+v));
};
const safeKeys = o => {
  const r = {};
  if (o && typeof o === 'object' && !Array.isArray(o)) for (const [k, v] of Object.entries(o)) if (k !== '__proto__' && k !== 'constructor' && k !== 'prototype') r[k] = v;
  return r;
};

// ------------------------------------------------------------------ languages
const EXT_LANG = {
  '.cs': 'C#', '.js': 'JavaScript', '.mjs': 'JavaScript', '.cjs': 'JavaScript', '.jsx': 'JavaScript',
  '.ts': 'TypeScript', '.tsx': 'TypeScript', '.py': 'Python', '.css': 'CSS', '.html': 'HTML', '.htm': 'HTML',
  '.md': 'Markdown', '.json': 'JSON', '.shader': 'ShaderLab', '.hlsl': 'HLSL', '.uss': 'USS', '.uxml': 'UXML',
  '.ps1': 'PowerShell', '.sh': 'Shell', '.bat': 'Batch', '.cmd': 'Batch', '.cpp': 'C++', '.cc': 'C++', '.h': 'C++', '.hpp': 'C++', '.c': 'C',
  '.rs': 'Rust', '.go': 'Go', '.java': 'Java', '.swift': 'Swift', '.kt': 'Kotlin', '.yml': 'YAML', '.yaml': 'YAML',
  '.toml': 'TOML', '.sql': 'SQL', '.lua': 'Lua', '.gd': 'GDScript', '.unity': 'Unity scene', '.prefab': 'Unity prefab',
  '.asset': 'Unity asset', '.blend': 'Blender', '.svg': 'SVG', '.xml': 'XML',
};
function langOf(files) {
  const n = {};
  for (const f of files || []) {
    const l = EXT_LANG[path.extname(str(f)).toLowerCase()];
    if (l) n[l] = (n[l] || 0) + 1;
  }
  const best = Object.entries(n).sort((a, b) => b[1] - a[1])[0];
  return best ? best[0] : '';
}

// ------------------------------------------------------------------ shape
function normStep(s, id) {
  const est = s.est && typeof s.est === 'object' ? s.est : { added: s.added, removed: s.removed };
  const act = s.actual && typeof s.actual === 'object' ? s.actual : null;
  const files = (Array.isArray(s.files) ? s.files : []).map(f => cut(f, 260).trim()).filter(Boolean).slice(0, 24);
  const out = {
    ...safeKeys(s),
    id,
    name: cut(s.name, 140).trim() || id,
    status: STATUSES.includes(s.status) ? s.status : 'todo',
    after: Array.isArray(s.after) ? s.after.map(x => str(x).trim()).filter(Boolean) : undefined,
    files,
    lang: cut(s.lang, 40).trim() || langOf(files),
    agent: cut(s.agent, 80).trim(),
    skill: cut(s.skill, 80).trim(),
    est: lines(est.added) === undefined && lines(est.removed) === undefined ? undefined : { added: lines(est.added) || 0, removed: lines(est.removed) || 0 },
    actual: act && (lines(act.added) !== undefined || lines(act.removed) !== undefined) ? { added: lines(act.added) || 0, removed: lines(act.removed) || 0 } : undefined,
    prompt: cut(s.prompt, MAX_PROMPT),
    checks: (Array.isArray(s.checks) ? s.checks : []).map(c => cut(c, 300).trim()).filter(Boolean).slice(0, 10),
    // one shell command the board can run itself; exit 0 means the done-when was met. Set by the owner or
    // proposed by Claude, run only when the owner asks (never on its own).
    verify: cut(s.verify, 300).trim() || undefined,
    anchors: normAnchors(s.anchors),
    requests: (Array.isArray(s.requests) ? s.requests : []).map(r => ({
      text: cut(r && r.text, 2000).trim(), at: cut(r && r.at, 40), by: cut(r && r.by, 20) || 'owner',
      applied: !!(r && r.applied), appliedAt: r && r.appliedAt ? cut(r.appliedAt, 40) : undefined,
    })).filter(r => r.text).slice(-MAX_REQUESTS),
    history: (Array.isArray(s.history) ? s.history : []).map(h => ({
      prompt: cut(h && h.prompt, MAX_PROMPT), at: cut(h && h.at, 40), by: cut(h && h.by, 20),
    })).filter(h => h.prompt).slice(-MAX_HISTORY),
    promptBy: s.promptBy ? cut(s.promptBy, 20) : undefined,
    promptAt: s.promptAt ? cut(s.promptAt, 40) : undefined,
    note: s.note ? cut(s.note, 400) : undefined,
    startedAt: s.startedAt ? cut(s.startedAt, 40) : undefined,
    doneAt: s.doneAt ? cut(s.doneAt, 40) : undefined,
    doneBy: s.doneBy && s.status === 'done' ? cut(s.doneBy, 20) : undefined,
    // a step whose content depends on what earlier steps find is held: its
    // prompt is written once those results are in (see hold / release below)
    waitsOn: Array.isArray(s.waitsOn) && s.waitsOn.length ? [...new Set(s.waitsOn.map(x => str(x).trim()).filter(Boolean))].slice(0, 6) : undefined,
    held: s.held ? true : undefined,
    result: normResult(s.result),
  };
  delete out.added; delete out.removed;
  for (const k of Object.keys(out)) if (out[k] === undefined) delete out[k];
  return out;
}

// What the agent wrote back when the step ended: one or two lines, and
// whether the step's done-when was met.
// What was wrong with the prompt, said when the result is given: none, a stale fact, existing code it
// missed or misdescribed, or a wrong instruction. Lets two rule versions be compared by numbers.
const FAULTS = ['none', 'stale', 'missed', 'wrong'];
function normResult(r) {
  if (!r || typeof r !== 'object') return undefined;
  const text = cut(r.text, 600).trim();
  const met = r.met === true ? true : r.met === false ? false : undefined;
  if (!text && met === undefined && !FAULTS.includes(r.fault)) return undefined;
  const out = { text, met, by: cut(r.by, 20) || 'owner', at: cut(r.at, 40) };
  if (met === undefined) delete out.met;
  if (FAULTS.includes(r.fault)) out.fault = r.fault;
  // what the board saw when it ran the step's verify command (by: "check")
  if (r.check && typeof r.check === 'object') out.check = { cmd: cut(r.check.cmd, 300), code: Number.isInteger(r.check.code) ? r.check.code : null, at: cut(r.check.at, 40), tail: cut(r.check.tail, 2000) };
  return out;
}

// Exact places in the code where a step's change goes: file, first and last
// line, and why. Paths are repo-relative; anything else is dropped.
function normAnchors(list) {
  if (!Array.isArray(list) || !list.length) return undefined;
  const out = [];
  for (const a of list) {
    if (!a || typeof a !== 'object') continue;
    const file = cut(a.file || a.path, 260).trim().replace(/\\/g, '/');
    const line = lines(a.line);
    if (!file || !line || /^[a-z]:|^\/|(^|\/)\.\.(\/|$)/i.test(file)) continue;
    const end = Math.max(line, lines(a.end) || line);
    out.push({ file, line, end: Math.min(end, line + 200), why: cut(a.why, 200).trim() });
    if (out.length >= 8) break;
  }
  return out.length ? out : undefined;
}

// Anchors for a step: the ones it was given, else the places its prompt
// names ("Records.cs line 18", "lines 73-90", "Profile.cs:29"). A line
// mention belongs to the last file named before it on the same line of text.
const FILE_RE = /([A-Za-z0-9_][\w./-]*\.(?:cs|js|mjs|cjs|ts|tsx|jsx|py|json|md|css|scss|html|uss|uxml|shader|hlsl|cginc|ps1|sh|cpp|cc|h|hpp|c|rs|go|java|kt|swift|lua|gd|yml|yaml|toml|sql|xml|txt))(?::(\d+)(?:-(\d+))?)?(?![\w])/g;
const LINE_RE = /\b(?:near\s+|at\s+)?lines?\s+(\d+(?:\s*[-–]\s*\d+)?(?:\s*(?:,|and|&)\s*\d+(?:\s*[-–]\s*\d+)?)*)/gi;
function anchorsOf(step) {
  if (step.anchors && step.anchors.length) return step.anchors;
  const out = [];
  const seen = new Set();
  const why = (text, from) => {
    // skip "and 322, " and the like; another file name next means no reason was given
    const rest = text.slice(from).replace(/^[\s:;,)\]-]+/, '').replace(/^(?:(?:and|&|,)?\s*\d+(?:\s*[-–]\s*\d+)?\s*[,;)]?\s*)+/, '');
    if (/^(?:and\s+)?[\w./-]+\.[a-z]{1,6}\b/i.test(rest) || /^\d/.test(rest)) return '';
    const m = /^(.*?)(?:[.;](?:\s|$)|$)/.exec(rest);
    return (m ? m[1] : rest).trim().replace(/[\s,(]+$/, '').slice(0, 140);
  };
  const add = (file, a, b, w) => {
    const line = +a, end = Math.max(line, +b || line);
    if (!line || out.length >= 8 || seen.has(`${file}:${line}`)) return;
    seen.add(`${file}:${line}`);
    out.push({ file, line, end: Math.min(end, line + 200), why: w, guessed: true });
  };
  for (const text of String(step.prompt || '').split(/\r?\n/)) {
    const files = [...text.matchAll(FILE_RE)];
    for (const f of files) if (f[2]) add(f[1], f[2], f[3], why(text, f.index + f[0].length));
    for (const m of text.matchAll(LINE_RE)) {
      const before = files.filter(f => f.index < m.index);
      if (!before.length) continue;
      const file = before[before.length - 1][1];
      for (const part of m[1].split(/\s*(?:,|and|&)\s*/)) {
        const [a, b] = part.split(/\s*[-–]\s*/);
        add(file, a, b, why(text, m.index + m[0].length));
      }
    }
  }
  // a bare file name means the step's file with that name
  for (const a of out) {
    if (a.file.includes('/')) continue;
    const full = (step.files || []).find(f => f.split('/').pop().toLowerCase() === a.file.toLowerCase());
    if (full) a.file = full;
  }
  return out;
}

function nextId(list) {
  let n = 0;
  for (const s of list) { const m = /^S(\d+)$/.exec(s.id || ''); if (m) n = Math.max(n, +m[1]); }
  return `S${n + 1}`;
}

// Clean a task's step list; undefined when there are none.
function normalize(list) {
  if (!Array.isArray(list) || !list.length) return undefined;
  const out = [];
  for (const s of list.slice(0, MAX_STEPS)) {
    if (!s || typeof s !== 'object') continue;
    let id = str(s.id).trim();
    if (!ID_RE.test(id) || out.some(x => x.id === id)) id = nextId([...out, ...list.filter(x => x && ID_RE.test(str(x.id)))]);
    out.push(normStep(s, id));
  }
  const ids = new Set(out.map(s => s.id));
  for (const s of out) {
    if (s.after) s.after = s.after.filter(a => ids.has(a) && a !== s.id);
    if (s.waitsOn) s.waitsOn = s.waitsOn.filter(a => ids.has(a) && a !== s.id);
    if (!s.waitsOn || !s.waitsOn.length) { delete s.waitsOn; delete s.held; }
  }
  return out.length ? out : undefined;
}

// ------------------------------------------------------------------ order
function preds(list, i) {
  const s = list[i];
  if (Array.isArray(s.after)) return s.after;
  return i > 0 ? [list[i - 1].id] : [];
}

// Column (level) of each step: 0 for steps that can start at once, else one
// more than the deepest step it waits for. Loops are cut.
function levels(list) {
  const idx = Object.fromEntries(list.map((s, i) => [s.id, i]));
  const lv = {};
  const visit = (i, seen) => {
    const s = list[i];
    if (lv[s.id] !== undefined) return lv[s.id];
    if (seen.has(s.id)) return 0;
    seen.add(s.id);
    let l = 0;
    for (const p of preds(list, i)) if (idx[p] !== undefined) l = Math.max(l, visit(idx[p], seen) + 1);
    seen.delete(s.id);
    lv[s.id] = l;
    return l;
  };
  list.forEach((_, i) => visit(i, new Set()));
  return lv;
}

function successors(list, id) {
  return list.filter((s, i) => preds(list, i).includes(id)).map(s => s.id);
}

// The next step to work on: not done, with everything it waits for done.
function ready(list) {
  const done = new Set(list.filter(s => s.status === 'done').map(s => s.id));
  const active = list.find(s => s.status === 'active');
  if (active) return active;
  return list.find((s, i) => s.status !== 'done' && preds(list, i).every(p => done.has(p)))
    || list.find(s => s.status !== 'done') || null;
}

// ------------------------------------------------------------------ numbers
// Lines per step: from change notes linked to it (`change.steps` holds refs
// like "ART-6.S2"; a note shared by several steps is split), else the actual
// numbers given when the step was finished, else the estimate.
function numbers(task, changes = []) {
  const list = task.subtasks || [];
  const by = {};
  for (const s of list) by[s.id] = { added: 0, removed: 0, notes: 0 };
  for (const c of changes) {
    const mine = (c.steps || []).map(r => REF_RE.exec(r)).filter(m => m && m[1] === task.id && by[m[2]]).map(m => m[2]);
    const all = (c.steps || []).length;
    if (!mine.length) continue;
    const a = (c.files || []).reduce((n, f) => n + (f.added || 0), 0);
    const r = (c.files || []).reduce((n, f) => n + (f.removed || 0), 0);
    for (const id of mine) { by[id].added += a / all; by[id].removed += r / all; by[id].notes += 1; }
  }
  const out = {};
  let estAdded = 0, estRemoved = 0, done = 0, estimated = 0;
  for (const s of list) {
    const b = by[s.id];
    let n;
    if (b.notes) n = { added: Math.round(b.added), removed: Math.round(b.removed), from: 'actual' };
    else if (s.actual) n = { ...s.actual, from: 'actual' };
    else if (s.est) n = { ...s.est, from: 'estimate' };
    else n = { added: 0, removed: 0, from: 'none' };
    out[s.id] = n;
    if (s.est) { estAdded += s.est.added; estRemoved += s.est.removed; estimated += 1; }
    if (s.status === 'done') done += 1;
  }
  return { byStep: out, total: list.length, done, estimated, estLines: estAdded + estRemoved, estAdded, estRemoved };
}

// ------------------------------------------------------------------ prompts
const ref = (task, step) => `${task.id}.${step.id}`;
function parseRef(r) {
  const m = REF_RE.exec(str(r).trim());
  return m ? { taskId: m[1], stepId: m[2] } : null;
}

function basePrompt(task, step) {
  if (step.prompt.trim()) return step.prompt.trim();
  return [
    `${step.name}.`,
    `This is one step of the task "${task.name}" (${task.id}).${task.detail ? ` ${task.detail}` : ''}`,
    step.files.length ? `Files: ${step.files.join(', ')}.` : '',
  ].filter(Boolean).join('\n');
}

// The text a coding agent receives for one step: its prompt, any changes the
// owner asked for that are not folded in yet, the checks, and how to report
// back to the board.
// Lines the board adds to every prompt, so no prompt has to spend words on
// them and none can leave them out. They hold for any kind of work.
// First thing in every prompt. Most prompt faults in the result log were existing code the prompt had
// missed or misdescribed, found only while doing the work; this makes finding it the first action.
const LOOK_FIRST = 'Before you change anything: open the files this step names and check what the prompt below says about them (what a function already does, what a list or a test already contains, any count or line number). It was true when this was written. Where the files differ, go by the files and say so in your report.';
const STANDING = [
  'If something outside this step blocks its check, find the cause, make the smallest fix that unblocks it, and report it apart from the step\'s own work.',
  'When you finish, report in three lines: each "done when" item, met or not met; what you did beyond this prompt, and why; what in this prompt was wrong or missing.',
].join('\n');

// What the steps this one builds on wrote back.
function earlier(list, step) {
  const i = list.findIndex(s => s.id === step.id);
  const ids = new Set([...(step.waitsOn || []), ...(i >= 0 ? preds(list, i) : [])]);
  return list.filter(s => ids.has(s.id) && s.result && s.result.text);
}
const resultLine = s => `- ${s.id} ${s.name}: ${s.result.text}${s.result.met === false ? ' (its "done when" was NOT met)' : ''}`;

// Steps that must be finished before this one and are not.
function notDone(list, step) {
  const i = list.findIndex(s => s.id === step.id);
  if (i < 0) return [];
  const ids = new Set([...preds(list, i), ...(step.waitsOn || [])]);
  return list.filter(s => ids.has(s.id) && s.status !== 'done').map(s => s.id);
}

// Free checks on a written prompt, no model: the step-prompter skill asks for 120 to 400 words and for
// line numbers to stay out of the prose (they go in the code places). Both were ignored in the first
// paid comparison, so the board counts them itself.
const WORD_LIMIT = 400;
function promptFlags(step) {
  const text = String((step && step.prompt) || '');
  const words = text.trim().split(/\s+/).filter(Boolean).length;
  const lineNumbers = (text.match(/\blines?\s+\d+/gi) || []).length;
  return { words, long: !(step && step.held) && words > WORD_LIMIT, lineNumbers };
}
// A check command that proves little: none at all, a command that always passes, or the same whole-suite
// command on most steps of the task (it proves the task, not the step). Free, no model.
const ALWAYS_PASS = /^\s*(true|exit 0|echo\b.*|:)\s*$/i;
function weakChecks(task) {
  const list = (task.subtasks || []).filter(s => s.status !== 'done' && !s.held);
  const none = list.filter(s => !s.verify).map(s => ref(task, s));
  const always = list.filter(s => s.verify && ALWAYS_PASS.test(s.verify)).map(s => ref(task, s));
  const byCmd = {};
  for (const s of list) if (s.verify) (byCmd[s.verify.trim()] ||= []).push(ref(task, s));
  const same = Object.entries(byCmd).filter(([, ids]) => ids.length >= 3 && ids.length >= list.length / 2).map(([cmd, ids]) => ({ cmd, ids }));
  return { none, always, same };
}
function flagLines(task) {
  const list = (task.subtasks || []).filter(s => s.status !== 'done' && !s.held);
  const w = weakChecks(task);
  const long = list.filter(s => promptFlags(s).long).map(s => `${ref(task, s)} (${promptFlags(s).words} words)`);
  const nums = list.filter(s => promptFlags(s).lineNumbers).map(s => ref(task, s));
  return [
    long.length ? `Over ${WORD_LIMIT} words: ${long.join(', ')}. Cut what the agent can read in the repo for itself.` : '',
    nums.length ? `Line numbers quoted in the prompt text: ${nums.join(', ')}. Name the function or heading there; line numbers belong in the code places.` : '',
    w.none.length && w.none.length < list.length ? `No check command: ${w.none.join(', ')}. Without one, "met" is only the agent's word.` : '',
    w.always.length ? `A check command that always passes: ${w.always.join(', ')}.` : '',
    ...w.same.map(x => `${x.ids.join(', ')} share the check command "${x.cmd}": it proves the task, not each step. Point each at its own test or file.`),
  ].filter(Boolean);
}

function promptFor(plan, task, step, { footer = true } = {}) {
  const list = task.subtasks || [];
  const i = list.findIndex(s => s.id === step.id);
  const pending = step.requests.filter(r => !r.applied);
  const parts = [];
  if (step.held) {
    parts.push([
      `THE PROMPT FOR THIS STEP IS NOT WRITTEN YET. What it does depends on the result of ${step.waitsOn.join(', ')}.`,
      'Do not start the work from the one line below. First write the full prompt from that result and the files as they are now',
      '(on the board: "Write it from the result"; with the Throughline tools: throughline_set_step with prompt), then carry it out.',
    ].join('\n'));
  }
  else parts.push(LOOK_FIRST);
  parts.push(basePrompt(task, step));
  const before = earlier(list, step);
  if (before.length) parts.push(`What the steps before this one reported:\n${before.map(resultLine).join('\n')}`);
  if (pending.length) parts.push(`Also do what the owner asked for this step:\n${pending.map(r => `- ${r.text}`).join('\n')}`);
  if (step.checks.length) parts.push(`Done when:\n${step.checks.map(c => `- ${c}`).join('\n')}`);
  if (step.verify) parts.push(`Check command (the board runs this itself; exit 0 means met):\n${step.verify}`);
  // the last step closes the task: its finish line is checked, not assumed
  if (task.doneWhen && i >= 0 && !successors(list, step.id).length && i === list.length - 1) {
    parts.push(`This is the last step of the task. The task's finish line is: ${task.doneWhen}\nCheck it and say plainly whether it is met. If it is not, say what is left and who has to decide.`);
  }
  parts.push(STANDING);
  if (footer) {
    parts.push([
      `(Step ${i + 1} of ${list.length} of ${task.id} "${task.name}" on the ${plan.title} board. Reference ${ref(task, step)}.)`,
      'When it is finished, if the Throughline tools are connected: log the change with throughline_log_change',
      `(tasks: ["${task.id}"], steps: ["${ref(task, step)}"]) and mark the step done with throughline_set_step`,
      '(status: "done", result: your three-line report in short, met: true or false, fault: what was wrong with this prompt: none, stale, missed or wrong).',
    ].join('\n'));
  }
  return parts.join('\n\n');
}

// Every step of a task in order, as one prompt.
function promptForAll(plan, task) {
  const list = task.subtasks || [];
  const lv = levels(list);
  const order = list.map((s, i) => ({ s, i })).sort((a, b) => lv[a.s.id] - lv[b.s.id] || a.i - b.i).map(x => x.s);
  return [
    `Work through the task "${task.name}" (${task.id}) on the ${plan.title} board, one step at a time, in this order. Check each step before starting the next.`,
    task.doneWhen ? `The task is done when: ${task.doneWhen}` : '',
    ...order.map((s, n) => `## Step ${n + 1}: ${s.name}${s.status === 'done' ? ' (already done, skip)' : ''}\n\n${promptFor(plan, task, s, { footer: false })}`),
    `When a step is finished, if the Throughline tools are connected: log it with throughline_log_change (steps: ["${task.id}.S…"]) and mark it done with throughline_set_step.`,
  ].filter(Boolean).join('\n\n');
}

// ------------------------------------------------------------------ edits
const now = () => new Date().toISOString();

function keepHistory(step, by) {
  if (!step.prompt) return;
  step.history = [...(step.history || []), { prompt: step.prompt, at: now(), by: step.promptBy || by || '' }].slice(-MAX_HISTORY);
}

// Add or change one step. Returns its id.
function upsert(task, input, by = 'owner') {
  const list = task.subtasks ? [...task.subtasks] : [];
  const i = input.id ? list.findIndex(s => s.id === input.id) : -1;
  if (i < 0) {
    if (list.length >= MAX_STEPS) throw new Error(`A task can have at most ${MAX_STEPS} steps.`);
    const s = normStep({ ...input, status: input.status || 'todo', promptBy: input.prompt ? by : undefined, promptAt: input.prompt ? now() : undefined }, nextId(list));
    list.push(s);
    task.subtasks = normalize(list);
    return s.id;
  }
  const old = list[i];
  // requests and earlier prompts have their own calls; an edit cannot drop them
  const { requests, history, promptBy, promptAt, status, ...fields } = input;
  const next = { ...old, ...fields, id: old.id, status: old.status };
  if (fields.prompt !== undefined && str(fields.prompt) !== old.prompt) {
    next.prompt = old.prompt;
    keepHistory(next, by);
    next.prompt = str(fields.prompt);
    next.promptBy = by; next.promptAt = now();
    if (next.prompt.trim()) delete next.held; // written now
  }
  if (status && status !== old.status) setStatus(next, status, by);
  list[i] = next;
  task.subtasks = normalize(list);
  return old.id;
}

function setStatus(step, status, by) {
  if (!STATUSES.includes(status)) throw new Error('Unknown step status.');
  if (status === 'active' && !step.startedAt) step.startedAt = now();
  if (status === 'done' && step.status !== 'done') { step.doneAt = now(); if (by) step.doneBy = by; }
  if (status !== 'done') { delete step.doneAt; delete step.doneBy; }
  step.status = status;
}

// What came of a step: a line or two, and whether its done-when was met.
function setResult(step, { text, met, fault, check } = {}, by = 'owner') {
  const r = normResult({ text: text === undefined ? (step.result || {}).text : text, met: met === undefined ? (step.result || {}).met : met, fault: fault === undefined ? (step.result || {}).fault : fault, check: check === undefined ? (step.result || {}).check : check, by, at: now() });
  if (r) step.result = r; else delete step.result;
}

function remove(task, id) {
  const list = (task.subtasks || []).filter(s => s.id !== id);
  // a step that waited only on the removed one now follows what that one followed
  const gone = (task.subtasks || []).find(s => s.id === id);
  for (const s of list) if (s.after && s.after.includes(id)) s.after = [...new Set([...s.after.filter(a => a !== id), ...((gone && gone.after) || [])])];
  task.subtasks = normalize(list);
}

// Replace the steps that are not done with a new list (from Claude or an MCP
// call). Done steps stay. `after` in the new list may use 1-based numbers
// (positions in the new list) or ids of steps that stay.
function replacePlanned(task, fresh, by) {
  const kept = (task.subtasks || []).filter(s => s.status === 'done');
  const list = [...kept];
  const ids = [];
  for (const raw of fresh.slice(0, MAX_STEPS - kept.length)) {
    const id = nextId(list);
    ids.push(id);
    list.push({ ...raw, id, status: 'todo', promptBy: raw.prompt ? by : undefined, promptAt: raw.prompt ? now() : undefined });
  }
  fresh.slice(0, ids.length).forEach((raw, n) => {
    const step = list[kept.length + n];
    const toId = a => {
      if (typeof a === 'number' || /^\d+$/.test(str(a))) { const k = Math.round(+a) - 1; return k >= 0 && k < n ? ids[k] : null; }
      return kept.some(s => s.id === str(a)) ? str(a) : null;
    };
    // held until the steps it waits on have a result; one already done has it
    const waits = (Array.isArray(raw.waitsOn) ? raw.waitsOn : []).map(toId).filter(Boolean);
    step.waitsOn = waits.length ? waits : undefined;
    step.held = waits.some(id => ids.includes(id)) || undefined;
    if (!Array.isArray(raw.after)) {
      step.after = n === 0 ? (kept.length ? [kept[kept.length - 1].id] : []) : undefined;
    } else step.after = raw.after.map(toId).filter(Boolean);
    // it cannot start before what it waits on
    if (waits.length && Array.isArray(step.after)) step.after = [...new Set([...step.after, ...waits])];
  });
  task.subtasks = normalize(list);
  return ids;
}

function addRequest(step, text, by = 'owner') {
  const t = str(text).trim();
  if (!t) throw new Error('Write the change you want first.');
  step.requests = [...(step.requests || []), { text: t.slice(0, 2000), at: now(), by, applied: false }].slice(-MAX_REQUESTS);
}

// Fold the pending requests into the prompt word for word (no Claude).
function appendRequests(step) {
  const pending = step.requests.filter(r => !r.applied);
  if (!pending.length) return false;
  keepHistory(step, 'owner');
  step.prompt = `${(step.prompt || '').trim()}\n\nOwner's changes:\n${pending.map(r => `- ${r.text}`).join('\n')}`.trim();
  step.promptBy = 'owner'; step.promptAt = now();
  for (const r of pending) { r.applied = true; r.appliedAt = now(); }
  return true;
}

// Claude's rewrite of a step, with the requests it folded in.
function applyRewrite(step, r, handled) {
  keepHistory(step, 'claude');
  if (r.name) step.name = cut(r.name, 140);
  if (Array.isArray(r.files)) step.files = r.files.map(f => cut(f, 260)).filter(Boolean).slice(0, 24);
  if (r.lang !== undefined) step.lang = cut(r.lang, 40);
  if (r.agent !== undefined) step.agent = cut(r.agent, 80);
  if (r.skill !== undefined) step.skill = cut(r.skill, 80);
  if (r.added !== undefined || r.removed !== undefined) step.est = { added: lines(r.added) || 0, removed: lines(r.removed) || 0 };
  if (r.prompt) step.prompt = cut(r.prompt, MAX_PROMPT);
  if (Array.isArray(r.anchors)) step.anchors = normAnchors(r.anchors);
  if (Array.isArray(r.checks)) step.checks = r.checks.map(c => cut(c, 300)).filter(Boolean).slice(0, 10);
  if (r.verify !== undefined) step.verify = cut(r.verify, 300).trim() || undefined;
  if (r.note) step.note = cut(r.note, 400);
  if (r.prompt) delete step.held; // written from the result
  step.promptBy = 'claude'; step.promptAt = now();
  const shown = handled ? new Set(handled.map(q => `${q.at}\u0000${q.text}`)) : null;
  for (const q of step.requests) if (!q.applied && (!shown || shown.has(`${q.at}\u0000${q.text}`))) { q.applied = true; q.appliedAt = now(); }
}

function undo(step) {
  const h = step.history || [];
  if (!h.length) throw new Error('There is no earlier prompt to go back to.');
  const last = h[h.length - 1];
  step.history = h.slice(0, -1);
  step.prompt = last.prompt;
  step.promptBy = last.by || 'owner';
  step.promptAt = last.at;
}

// ------------------------------------------------------------------ agents and skills
// Agents and skills a step may name. Found in the project's .claude folder
// and in the two folders above it (never the home folder or above), plus the
// ones Claude Code always has.
const BUILTIN = {
  agents: [
    { name: 'general-purpose', about: 'Multi-step research and code changes', where: 'built in' },
    { name: 'Explore', about: 'Read-only search across many files', where: 'built in' },
    { name: 'Plan', about: 'Designs an implementation plan before coding', where: 'built in' },
  ],
  skills: [
    { name: 'code-review', about: 'Review the current diff for bugs', where: 'built in' },
    { name: 'simplify', about: 'Clean up and simplify changed code', where: 'built in' },
    { name: 'security-review', about: 'Security review of the pending changes', where: 'built in' },
    { name: 'run', about: "Launch the project's app to see a change working", where: 'built in' },
  ],
};

function frontmatter(file) {
  let text = '';
  try { const fd = fs.openSync(file, 'r'); const b = Buffer.alloc(3000); const n = fs.readSync(fd, b, 0, 3000, 0); fs.closeSync(fd); text = b.slice(0, n).toString('utf8'); } catch { return null; }
  const m = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text.replace(/^\uFEFF/, ''));
  if (!m) return null;
  const get = k => { const r = new RegExp(`^${k}:\\s*(.*)$`, 'm').exec(m[1]); return r ? r[1].trim().replace(/^["']|["']$/g, '') : ''; };
  return { name: get('name'), about: get('description') };
}

function findHelpers(dirs, { home = os.homedir() } = {}) {
  const norm = p => path.resolve(p).toLowerCase();
  const H = norm(home);
  const out = { agents: [], skills: [] };
  const seen = new Set();
  const add = (kind, item, where) => {
    if (!item || !item.name || seen.has(`${kind}:${item.name}`)) return;
    seen.add(`${kind}:${item.name}`);
    out[kind].push({ name: cut(item.name, 80), about: cut(item.about, 200), where });
  };
  for (const start of dirs.filter(Boolean)) {
    let d = path.resolve(start);
    for (let up = 0; up <= 2; up++) {
      const nd = norm(d);
      if (nd === H || H.startsWith(nd + path.sep)) break; // never the home folder or above it
      const base = path.join(d, '.claude');
      try {
        for (const f of fs.readdirSync(path.join(base, 'agents'))) if (f.endsWith('.md')) add('agents', frontmatter(path.join(base, 'agents', f)) || { name: f.slice(0, -3) }, path.basename(d));
      } catch { /* none */ }
      try {
        for (const f of fs.readdirSync(path.join(base, 'skills'))) add('skills', frontmatter(path.join(base, 'skills', f, 'SKILL.md')), path.basename(d));
      } catch { /* none */ }
      const up1 = path.dirname(d);
      if (up1 === d) break;
      d = up1;
    }
  }
  for (const a of BUILTIN.agents) add('agents', a, a.where);
  for (const s of BUILTIN.skills) add('skills', s, s.where);
  return out;
}

module.exports = { weakChecks,
  STATUSES, FAULTS, MAX_STEPS, normalize, normAnchors, anchorsOf, levels, preds, successors, ready, numbers, langOf,
  ref, parseRef, promptFor, promptForAll, upsert, setStatus, setResult, notDone, earlier, STANDING, LOOK_FIRST, WORD_LIMIT, promptFlags, flagLines, remove, replacePlanned,
  addRequest, appendRequests, applyRewrite, undo, findHelpers, BUILTIN,
};

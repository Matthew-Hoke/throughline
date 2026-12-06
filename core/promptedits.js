'use strict';
// Prompt edits: what the owner changed in a prompt the board (or Claude) wrote.
//   .throughline/prompt-edits.jsonl  (one line per edit, appended, never rewritten)
// It only runs when the owner saves a different prompt over an existing one. It never calls a model:
// the comparison is plain text, so it is free and the same every time. tools/prompt-tuner.js reads the
// log, finds what the owner keeps changing, and writes candidate notes for the lab. Nothing here edits a skill.

const fs = require('fs');
const path = require('path');

const FILE = 'prompt-edits.jsonl';
function logPath(root) { return path.join(root, '.throughline', FILE); }

const lines = t => String(t || '').replace(/\r\n/g, '\n').split('\n').map(l => l.trim()).filter(Boolean);
const norm = l => l.toLowerCase().replace(/[`*_#>-]/g, '').replace(/\s+/g, ' ').trim();

// Lines gained and lost, as a multiset (a moved line counts as neither).
function diff(before, after) {
  const count = new Map();
  for (const l of lines(before)) count.set(norm(l), (count.get(norm(l)) || 0) + 1);
  const added = [];
  for (const l of lines(after)) {
    const k = norm(l);
    if (count.get(k) > 0) count.set(k, count.get(k) - 1); else added.push(l);
  }
  const left = new Map();
  for (const l of lines(after)) left.set(norm(l), (left.get(norm(l)) || 0) + 1);
  const removed = [];
  for (const l of lines(before)) {
    const k = norm(l);
    if (left.get(k) > 0) left.set(k, left.get(k) - 1); else removed.push(l);
  }
  return { added, removed };
}

// What kind of change it was. A tag says what the owner added or took out, in words that fit any project.
const TAGS = [
  ['added-limit', 'added', /\b(do not|don't|never|must not|only (edit|change|touch)|leave .* (alone|as it is))\b/i],
  ['added-check', 'added', /\b(check|run|test|verify|prove|evidence|confirm|see that|must be seen)\b/i],
  ['added-fact', 'added', /(`[^`]+`|\b[\w.-]+\.(js|ts|css|html|json|md|py|cs|cmd)\b|\bline \d+|\b\d{2,}\b)/i],
  ['added-reason', 'added', /\b(because|so that|so it|the reason|in order to)\b/i],
  ['removed-limit', 'removed', /\b(do not|don't|never|must not|only (edit|change|touch))\b/i],
  ['removed-check', 'removed', /\b(check|run|test|verify|evidence)\b/i],
];

function classify(before, after) {
  const d = diff(before, after);
  const tags = new Set();
  for (const [tag, side, re] of TAGS) if (d[side].some(l => re.test(l))) tags.add(tag);
  const b = String(before || '').length, a = String(after || '').length;
  if (b && a < b * 0.85) tags.add('shortened');
  if (b && a > b * 1.15) tags.add('lengthened');
  if (d.added.length && d.removed.length && !tags.size) tags.add('reworded');
  if (!d.added.length && !d.removed.length) tags.add('moved-or-spacing');
  return { ...d, tags: [...tags] };
}

// before/after: the old and new prompt. fromGenerated: the old prompt was written by Claude or the board,
// not by the owner (only those edits say how a generated prompt falls short).
// via: 'edit' (the owner typed over the prompt), 'request' (Claude folded in what the owner asked for under
// "Changes you want"), 'append' (the owner's request added word for word). requests: the owner's own words.
function record(root, { task, step, before, after, fromGenerated = true, skill, skillVersion, model, via = 'edit', requests = [] }) {
  if (!String(before || '').trim() || String(before) === String(after)) return null;
  const c = classify(before, after);
  const line = { at: new Date().toISOString(), task, step, via, requests: (requests || []).map(r => String(r).slice(0, 2000)), fromGenerated: !!fromGenerated, skill: skill || null, skillVersion: skillVersion || null,
    model: model || null, charsBefore: String(before).length, charsAfter: String(after || '').length,
    tags: c.tags, added: c.added, removed: c.removed, before: String(before), after: String(after || '') };
  fs.mkdirSync(path.dirname(logPath(root)), { recursive: true });
  fs.appendFileSync(logPath(root), JSON.stringify(line) + '\n');
  return line;
}

function read(root) {
  if (!fs.existsSync(logPath(root))) return [];
  return fs.readFileSync(logPath(root), 'utf8').split('\n').filter(Boolean).map(l => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
}

// What repeats. Needs a few edits before it says anything: one edit is an accident, three is a habit.
// trend: the share of edits with a tag in the older half of the log against the newer half.
function patterns(root, { min = 3, edits } = {}) {
  const all = (edits || read(root)).filter(e => e.fromGenerated);
  const out = { edits: all.length, enough: all.length >= min, tags: [], addedLines: [], removedLines: [], bySkill: [] };
  if (!all.length) return out;
  const half = Math.floor(all.length / 2);
  const old = all.slice(0, half), recent = all.slice(half);
  const share = (set, tag) => set.length ? set.filter(e => e.tags.includes(tag)).length / set.length : 0;
  const tags = {};
  for (const e of all) for (const t of e.tags) tags[t] = (tags[t] || 0) + 1;
  out.tags = Object.entries(tags).map(([tag, n]) => ({
    tag, n, share: n / all.length,
    trend: all.length >= 2 * min ? (share(recent, tag) > share(old, tag) + 0.1 ? 'rising' : share(recent, tag) < share(old, tag) - 0.1 ? 'falling' : 'steady') : 'too few',
  })).sort((a, b) => b.n - a.n);
  const rep = side => {
    const m = new Map();
    for (const e of all) for (const l of new Set(e[side].map(norm))) m.set(l, { n: (m.get(l)?.n || 0) + 1, sample: e[side].find(x => norm(x) === l) });
    return [...m.values()].filter(x => x.n >= 2).sort((a, b) => b.n - a.n).slice(0, 10);
  };
  out.addedLines = rep('added'); out.removedLines = rep('removed');
  const sk = {};
  for (const e of all) { const k = `${e.skill || '?'}@${e.skillVersion || '?'}`; (sk[k] ||= { skill: k, edits: 0 }).edits++; }
  out.bySkill = Object.values(sk);
  return out;
}

// ---------------------------------------------------------------- the owner's requests (added 2026-12-03)
// "Changes you want" is where the owner says in words what a prompt should have had. A request that comes
// back on two or more different steps is a standing preference: it goes into every new prompt for this
// project, in the owner's own words, until the owner switches it off. Grouping is plain text (a few kinds
// of request recognised by their words, otherwise shared words), so it is free and the same every time.

const PREFS_FILE = 'prompt-preferences.json'; // { off: [key, ...] }: preferences the owner switched off
const prefsPath = root => path.join(root, '.throughline', PREFS_FILE);
const MAX_PREFS = 8;

// Kinds of request, recognised by their words. Anything else is grouped by the words it shares.
const REQ_KINDS = [
  ['shorter', /\b(shorter|too long|cut (it |this )?down|trim|concise|fewer words|less (text|words|detail))\b/i],
  ['plainer', /\b(plain(er)? (words|english|language)|simpler words|no jargon|easier to read)\b/i],
  ['add-check', /\b(add|include|needs?|with) (a |an |the )?(check|test|screenshot|proof|evidence)\b|\bhow (do|will|would) (i|we) know\b/i],
  ['add-limit', /\b(don'?t|do not|never) (touch|change|edit|delete|modify|remove)\b|\bleave .{1,40} alone\b/i],
  ['add-reason', /\b(explain why|say why|give (the )?reasons?|why it matters)\b/i],
  ['add-fact', /\b(name|list|say) (the )?(exact )?(files?|functions?|lines?|paths?)\b/i],
];
const STOP = new Set('the a an and or for to of in on at it its this that these those with make please step prompt be is are was use add also into from by so as can could should would will just then than there here you your we our'.split(' '));
const words = t => new Set(String(t || '').toLowerCase().replace(/[^a-z0-9' ]+/g, ' ').split(/\s+/)
  .filter(w => w.length > 2 && !STOP.has(w)).map(w => w.replace(/(ing|ed|es|s)$/, '')).filter(w => w.length > 2));
const jaccard = (a, b) => { let n = 0; for (const w of a) if (b.has(w)) n++; return a.size || b.size ? n / (a.size + b.size - n) : 0; };
function requestKind(text) { for (const [k, re] of REQ_KINDS) if (re.test(text)) return k; return null; }

// Every request the owner made through "Changes you want", oldest first: { text, task, step, at }.
function requests(root, edits) {
  const out = [];
  for (const e of edits || read(root)) for (const t of e.requests || []) if (String(t).trim()) out.push({ text: String(t).trim(), task: e.task, step: e.step, at: e.at });
  return out;
}

function prefsState(root) { try { return JSON.parse(fs.readFileSync(prefsPath(root), 'utf8')); } catch { return { off: [] }; } }

// The groups of requests, most asked first: { key, kind, text (latest wording), count, steps, on, standing }.
// standing: asked on `min` or more different steps (one step asked twice is that step's business).
function preferences(root, { min = 2, edits } = {}) {
  const groups = [];
  for (const r of requests(root, edits)) {
    const kind = requestKind(r.text), w = words(r.text);
    let g = kind ? groups.find(x => x.kind === kind) : groups.find(x => !x.kind && jaccard(x.words, w) >= 0.5);
    if (!g) groups.push(g = { kind, words: w, items: [] });
    g.items.push(r);
  }
  const off = new Set(prefsState(root).off || []);
  return groups.map(g => {
    const last = g.items[g.items.length - 1];
    const key = g.kind ? `kind:${g.kind}` : `words:${[...g.words].sort().slice(0, 6).join('-')}`;
    const steps = new Set(g.items.map(i => `${i.task}.${i.step}`)).size;
    return { key, kind: g.kind, text: last.text.replace(/\s+/g, ' ').slice(0, 220), count: g.items.length, steps, lastAt: last.at, on: !off.has(key), standing: steps >= min };
  }).sort((a, b) => b.steps - a.steps || b.count - a.count || String(b.lastAt).localeCompare(String(a.lastAt)));
}

// The lines the board adds to every new prompt for this project: standing preferences that are on.
function preferenceLines(root) { return preferences(root).filter(p => p.standing && p.on).slice(0, MAX_PREFS).map(p => p.text); }

function setPreference(root, key, on) {
  const s = prefsState(root), off = new Set(s.off || []);
  if (on) off.delete(key); else off.add(key);
  fs.mkdirSync(path.dirname(prefsPath(root)), { recursive: true });
  fs.writeFileSync(prefsPath(root), JSON.stringify({ ...s, off: [...off] }, null, 2) + '\n');
}

// Is it getting better? The share of prompts the board wrote that the owner then changed, overall, for the
// older and newer half of those prompts, and with or without standing preferences in force when written.
function changeRate(root, { results, edits } = {}) {
  let R;
  if (!results) { R = require('./results'); results = R.read(root); }
  const made = new Map(); // task.step -> { at, prefs, skill }
  for (const e of results) {
    if (e.kind !== 'prompt' || !['claude', 'board'].includes(e.by)) continue;
    const k = `${e.task}.${e.step}`;
    if (!made.has(k)) made.set(k, { at: e.at, prefs: e.prefs || 0, skill: `${e.skill || '?'}@${e.skillVersion || '?'}` });
  }
  const changed = new Set((edits || read(root)).filter(e => e.fromGenerated).map(e => `${e.task}.${e.step}`));
  const rows = [...made.entries()].sort((a, b) => String(a[1].at).localeCompare(String(b[1].at)));
  const rate = list => (list.length ? list.filter(([k]) => changed.has(k)).length / list.length : null);
  const half = Math.floor(rows.length / 2);
  const bySkill = {};
  for (const r of rows) (bySkill[r[1].skill] ||= []).push(r);
  return {
    prompts: rows.length, changed: rows.filter(([k]) => changed.has(k)).length, rate: rate(rows),
    older: rate(rows.slice(0, half)), newer: rate(rows.slice(half)),
    withPrefs: rate(rows.filter(r => r[1].prefs > 0)), withoutPrefs: rate(rows.filter(r => !r[1].prefs)),
    bySkill: Object.entries(bySkill).map(([skill, list]) => ({ skill, prompts: list.length, rate: rate(list) })),
  };
}

// ---------------------------------------------------------------- do the edits pay off? (added 2026-12-04)
// An edit says the owner disagreed with the prompt. It does not say the owner was right. Before an edit
// pattern becomes a proposed rule, the steps it touched have to have done at least as well as the steps the
// owner left alone, on results nobody wrote by model (by: check or owner). Claude's own say-so is ignored.
function outcomeSupport(root, groupEdits, { allEdits, steps, minResults = 2 } = {}) {
  const R = require('./results');
  const rows = steps || R.steps(root).filter(r => r.prompt);
  const indep = r => r.results && (r.resultBy === 'check' || r.resultBy === 'owner') && (r.met === true || r.met === false);
  const touched = new Set(groupEdits.map(e => `${e.task}.${e.step}`));
  const anyEdit = new Set((allEdits || read(root)).filter(e => e.fromGenerated).map(e => `${e.task}.${e.step}`));
  const inG = rows.filter(r => touched.has(`${r.task}.${r.step}`) && indep(r));
  const rest = rows.filter(r => !anyEdit.has(`${r.task}.${r.step}`) && indep(r));
  const rate = l => (l.length ? l.filter(r => r.met === true).length / l.length : null);
  const edited = rate(inG), untouched = rate(rest);
  const enough = inG.length >= minResults;
  const supported = enough && (untouched === null || edited >= untouched);
  return { editedResults: inG.length, editedMet: edited, untouchedResults: rest.length, untouchedMet: untouched, enough, supported,
    why: !enough ? `only ${inG.length} of the edited steps have an independent result (needs ${minResults})`
      : supported ? `edited steps met ${Math.round(edited * 100)}% on independent results${untouched === null ? '' : `, untouched steps ${Math.round(untouched * 100)}%`}`
        : `edited steps met ${Math.round(edited * 100)}% but untouched steps met ${Math.round(untouched * 100)}%: the edits did not help` };
}

// Words in an added line that belong to one project: file paths, backticked names, CamelCase or snake_case
// identifiers. A rule made from such a line is about the kind of thing, never the thing.
function projectWords(line) {
  const m = String(line || '').match(/`[^`]+`|\b[\w./-]+\.(?:js|ts|tsx|jsx|css|html|json|md|py|cs|cmd|sh|yml|yaml)\b|\b[a-z]+[A-Z]\w+\b|\b\w+_\w+\b/g) || [];
  return [...new Set(m.map(x => x.replace(/`/g, '')))].slice(0, 6);
}

module.exports = { outcomeSupport, projectWords, FILE, logPath, diff, classify, record, read, patterns, PREFS_FILE, requestKind, requests, preferences, preferenceLines, setPreference, changeRate };

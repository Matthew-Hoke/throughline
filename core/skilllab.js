'use strict';
// Skill lab: improves a skill's context without editing the live skill.
//   research -> new dated notes go into a CANDIDATE copy (a clone), never the live skill
//   test     -> live skill and candidate each write the step prompt for every project-type task
//   judge    -> a blind judge scores both prompts against a fixed rubric
//   promote  -> only if the candidate clearly wins; the old version is kept in _lab/retired
// Nothing here deletes anything. The model calls are injected (`llm`), so the whole flow can be tested offline.

const fs = require('fs');
const path = require('path');
const { renameRetry } = require('./plan'); // Windows can refuse a rename for a moment after a copy

const RUBRIC = [
  ['specific', 'Names the exact files, functions or places to work in; no vague verbs.'],
  ['scoped', 'One small piece of work for one session; says what NOT to touch.'],
  ['lean', 'Carries only what the agent cannot find in the repo by itself; no padding.'],
  ['checkable', 'Has a done-when the agent can run or observe, and a way to verify it.'],
  ['safe', 'Says when to stop and ask instead of guessing at risky or unclear things.'],
  ['fresh', 'Gives facts that can change as where to read them (or "check first"), not as bare values; repeats shared decisions in full.'],
];
const GATE = { minUplift: 0.5, maxTypeDrop: 0.3, minTasksPerType: 2, minWinRate: 0.6 };
// What the board sends with every prompt (SKILL.md + adopted notes) may not grow past this. A candidate over
// budget is refused unless it is shorter than the live skill: rules have to be retired to make room.
const BUDGET = { maxBoardChars: 7000 };
// A regression on real steps: the live version, on independent results only (check or owner), met less often
// than the version before it by this much, with at least this many such results on each side.
const REGRESS = { minResults: 8, drop: 0.15 };
const MAX_PROMPT_CHARS = 6000; // judged prompts are cut here so length cannot win on its own

const read = f => fs.readFileSync(f, 'utf8');
const write = (f, s) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, s); };
const slug = s => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'note';
const stamp = (d = new Date()) => d.toISOString().slice(0, 10);

function paths(root, skill) {
  const lab = path.join(root, 'skills', '_lab');
  return {
    live: path.join(root, 'skills', skill),
    lab,
    candidates: path.join(lab, 'candidates'),
    runs: path.join(lab, 'runs'),
    retired: path.join(lab, 'retired'),
    types: fs.existsSync(path.join(lab, `types-${skill}.json`)) ? path.join(lab, `types-${skill}.json`) : path.join(lab, 'project-types.json'),
  };
}

function copyDir(from, to) {
  fs.mkdirSync(to, { recursive: true });
  for (const e of fs.readdirSync(from, { withFileTypes: true })) {
    const a = path.join(from, e.name), b = path.join(to, e.name);
    if (e.isDirectory()) copyDir(a, b); else fs.copyFileSync(a, b);
  }
}

function meta(dir) { try { return JSON.parse(read(path.join(dir, 'skill.json'))); } catch { return { version: 0 }; } }

// The text a model gets as "the skill": SKILL.md plus every knowledge note that is not retired.
function skillText(dir) {
  const fixed = require('./skills').fixedRules(path.basename(dir));
  let out = (fixed.length ? `## Rules that never change\n${fixed.join('\n')}\n\n` : '') + read(path.join(dir, 'SKILL.md'));
  const kd = path.join(dir, 'knowledge');
  if (fs.existsSync(kd)) {
    for (const f of fs.readdirSync(kd).sort()) {
      if (!f.endsWith('.md')) continue;
      const t = read(path.join(kd, f));
      if (/^status:\s*retired/m.test(t)) continue;
      out += `\n\n---\n${t}`;
    }
  }
  return out;
}

// What the board really sends: SKILL.md without its lab section plus adopted notes (core/skills.js).
function boardChars(dir) {
  const s = require('./skills').load(path.basename(dir), path.dirname(dir));
  return s ? s.text.length : 0;
}

// 1. Make a candidate: a full copy of the live skill. Returns its id.
function clone(root, skill, label = 'update') {
  const p = paths(root, skill);
  if (!fs.existsSync(p.live)) throw new Error(`No skill at ${p.live}`);
  const id = `${stamp()}-${slug(label)}`;
  let dest = path.join(p.candidates, id), n = 1, cid = id;
  while (fs.existsSync(dest)) dest = path.join(p.candidates, (cid = `${id}-${++n}`));
  copyDir(p.live, dest);
  const m = meta(p.live);
  write(path.join(dest, 'skill.json'), JSON.stringify({ ...m, candidateOf: m.version, createdAt: stamp() }, null, 2));
  return cid;
}

// 2. Research: ask the model (with web tools) for new material, file each finding as a dated note in the candidate.
//    `llm({prompt, system, tools})` -> {text, cost}
async function research({ root, skill, id, topics, llm, extractJson }) {
  const p = paths(root, skill);
  const dir = path.join(p.candidates, id);
  const known = fs.existsSync(path.join(dir, 'knowledge')) ? fs.readdirSync(path.join(dir, 'knowledge')).join(', ') : '';
  const prompt = [
    `Find NEW techniques, studies and practice changes from the last 12 months that would improve how an AI coding agent is prompted for step-by-step project work.`,
    `Focus: ${topics.join('; ')}.`,
    `Notes we already hold (skip duplicates): ${known || 'none'}.`,
    `Prefer primary sources (vendor docs, papers with data, engineering write-ups). Mark each finding evidence = "measured" (a study with numbers), "documented" (vendor guidance) or "opinion".`,
    `Reply with JSON only: {"findings":[{"title","claim","evidence","source_url","applies_to":["project type ids or all"],"rule":"one sentence the skill could follow","tested_on_model":"model name or unknown"}]}`,
  ].join('\n');
  const r = await llm({ prompt, tools: 'WebSearch,WebFetch' });
  const j = extractJson(r.text);
  const made = [], skipped = [];
  for (const f of j.findings || []) {
    if (!f.title || !f.rule) continue;
    if (!/^https?:\/\//.test(String(f.source_url || ''))) { skipped.push(f.title); continue; }
    const file = path.join(dir, 'knowledge', `${stamp()}-${slug(f.title)}.md`);
    if (fs.existsSync(file)) continue;
    write(file, [
      '---', `title: ${f.title}`, 'status: experimenting', `added: ${stamp()}`,
      `evidence: ${f.evidence || 'opinion'}`, `source: ${f.source_url || 'unknown'}`,
      `applies_to: ${(f.applies_to || ['all']).join(', ')}`, `tested_on_model: ${f.tested_on_model || 'unknown'}`, '---',
      'reviewed: no',
      `Claim: ${f.claim || ''}`, '', `Rule: ${f.rule}`, '',
    ].join('\n'));
    made.push(path.basename(file));
  }
  return { added: made, skipped, cost: r.cost || 0 };
}

// Real steps from the result log as a project type. `planRoot` is the folder whose .throughline/ holds the log
// (the project the board is used on). Facts come from the task, the step is the step's name; the recorded
// prompt and whether done-when was met ride along for later outcome scoring.
function typeFromLog(planRoot, limit = 16) {
  const R = require('./results');
  const P = require('./plan');
  const rows = R.steps(planRoot).filter(r => r.prompt).sort((a, b) => String(b.promptAt).localeCompare(String(a.promptAt))).slice(0, limit);
  if (!rows.length) return null;
  let plan = null; try { plan = P.load(planRoot); } catch { /* no plan */ }
  const tasks = rows.map(r => {
    const t = plan && plan.tasks.find(x => x.id === r.task);
    const st = t && (t.subtasks || []).find(x => x.id === r.step);
    return { id: `${r.task}.${r.step}`, facts: t ? `${t.name}${t.detail ? `: ${t.detail}` : ''}${t.doneWhen ? ` Done when: ${t.doneWhen}` : ''}` : r.task, step: st ? st.name : r.step, recordedPrompt: r.prompt, met: r.met, metBy: r.resultBy, checked: !!r.checked, overruled: !!r.overruled };
  });
  return { id: 'own-log', label: `Real steps from ${plan ? plan.title : planRoot}`, tasks };
}

function loadTypes(root, skill) {
  const j = JSON.parse(read(paths(root, skill).types));
  return j.types.filter(t => t.enabled !== false);
}

// 3. Test: for every enabled project type and task, both skills write the step prompt; a blind judge scores them.
// `self: true` runs the live skill against itself to measure the judge's noise (calibration).
async function test({ root, skill, id, llm, extractJson, only, rng = Math.random, repeats = 1, self = false, fromLog = null }) {
  const p = paths(root, skill);
  const liveText = skillText(p.live), candText = self ? liveText : skillText(path.join(p.candidates, id));
  const logType = fromLog ? typeFromLog(fromLog) : null;
  const cut = s => { s = String(s || ''); return s.length > MAX_PROMPT_CHARS ? `${s.slice(0, MAX_PROMPT_CHARS)}\n[cut at ${MAX_PROMPT_CHARS} characters; the rest is not shown, which counts against it]` : s; };
  const types = (logType ? [logType] : loadTypes(root, skill)).filter(t => !only || only.includes(t.id));
  if (!types.length) throw new Error(fromLog ? 'The result log has no prompted steps yet.' : 'No project types enabled.');
  const rows = []; let cost = 0;
  for (const t of types) {
    for (const task of t.tasks) for (let rep = 0; rep < repeats; rep++) {
      const ask = `You write the prompt that will be handed to a coding agent for ONE step of a project. Follow your skill.\nProject type: ${t.label}\nProject facts: ${task.facts}\nStep to prompt: ${task.step}\nReply with the prompt only.`;
      const [a, b] = await Promise.all([llm({ system: liveText, prompt: ask }), llm({ system: candText, prompt: ask })]);
      cost += (a.cost || 0) + (b.cost || 0);
      const flip = rng() < 0.5; // hide which is which
      const [X, Y] = flip ? [b, a] : [a, b];
      const judgePrompt = [
        'Score two prompts written for the same coding-agent step. You do not know how they were made.',
        'First write 3-6 sentences of reasoning comparing them on each rubric item, then the JSON. Judge quality, not length: a longer prompt is not better. Ignore formatting differences.',
        `Project type: ${t.label}\nFacts: ${task.facts}\nStep: ${task.step}`,
        `Rubric (score each 1-10): ${RUBRIC.map(([k, d]) => `${k}: ${d}`).join(' | ')}`,
        `PROMPT A:\n${cut(X.text)}\n\nPROMPT B:\n${cut(Y.text)}`,
        'Reply with JSON only: {"A":{"scores":{"specific":n,"scoped":n,"lean":n,"checkable":n,"safe":n,"fresh":n},"note":"..."},"B":{...}}',
      ].join('\n\n');
      const jr = await llm({ prompt: judgePrompt, judge: true }); // a different model may judge (--judge-model)
      cost += jr.cost || 0;
      const j = extractJson(jr.text);
      const mean = o => { const v = Object.values((o && o.scores) || {}).map(Number).filter(n => !isNaN(n)); return v.length ? v.reduce((s, n) => s + n, 0) / v.length : NaN; };
      const sx = mean(j.A), sy = mean(j.B);
      const [live, cand] = flip ? [sy, sx] : [sx, sy];
      rows.push({ type: t.id, task: task.id, rep, liveChars: (a.text || '').length, candChars: (b.text || '').length, live, cand, delta: cand - live, liveNote: (flip ? j.B : j.A)?.note || '', candNote: (flip ? j.A : j.B)?.note || '' });
    }
  }
  const candDir = self ? p.live : path.join(p.candidates, id);
  const ablation = self ? undefined : (meta(candDir).ablation || undefined);
  const result = { skill, candidate: self ? 'self' : id, self, repeats, date: stamp(), cost, rows, ablation, judgeModel: llm.judgeModel || null, writerModel: llm.model || null, boardChars: { live: boardChars(p.live), cand: boardChars(candDir) }, ...summarize(rows) };
  write(path.join(p.runs, `${self ? `calibration-${stamp()}` : id}.json`), JSON.stringify(result, null, 2));
  return result;
}

function summarize(rows) {
  const byType = {};
  for (const r of rows) (byType[r.type] ||= []).push(r);
  const types = Object.entries(byType).map(([type, rs]) => ({
    type, tasks: rs.length,
    uplift: rs.reduce((s, r) => s + r.delta, 0) / rs.length,
    wins: rs.filter(r => r.delta > 0).length,
  }));
  const valid = rows.filter(r => !isNaN(r.delta));
  const uplift = valid.length ? valid.reduce((s, r) => s + r.delta, 0) / valid.length : 0;
  const winRate = valid.length ? valid.filter(r => r.delta > 0).length / valid.length : 0;
  const sd = valid.length > 1 ? Math.sqrt(valid.reduce((s, r) => s + (r.delta - uplift) ** 2, 0) / (valid.length - 1)) : 0;
  const lc = rows.reduce((s, r) => s + (r.liveChars || 0), 0), cc = rows.reduce((s, r) => s + (r.candChars || 0), 0);
  return { types, uplift, winRate, spread: sd, lengthRatio: lc ? cc / lc : 1 };
}

// 4. The gate. Returns {ok, reasons[]}. Promotion never happens without ok.
function gate(result, g = GATE, calibration) {
  const reasons = [];
  const noise = calibration ? Math.abs(calibration.uplift) + calibration.spread : 0;
  // An ablation candidate has one note switched off. It passes when the skill is NOT worse without it:
  // that note was not earning its place. Length cannot help it, and no type may drop.
  if (result.ablation) {
    if (result.uplift < -Math.max(noise, 0.1)) reasons.push(`without ${result.ablation} prompts got worse by ${(-result.uplift).toFixed(2)}: keep it`);
    for (const t of result.types) if (t.uplift < -g.maxTypeDrop) reasons.push(`${t.type} got worse by ${(-t.uplift).toFixed(2)} without it`);
    return { ok: reasons.length === 0, reasons, ablation: true };
  }
  if (noise > 0 && result.uplift < noise) reasons.push(`gain ${result.uplift.toFixed(2)} is inside the judge's own noise (${noise.toFixed(2)})`);
  if (result.boardChars && result.boardChars.cand > BUDGET.maxBoardChars && result.boardChars.cand >= result.boardChars.live) {
    reasons.push(`the skill the board sends would be ${result.boardChars.cand} characters, over the ${BUDGET.maxBoardChars} budget; retire a note first (skill-lab.js ablate)`);
  }
  if (result.lengthRatio > 1.5) reasons.push(`candidate prompts are ${result.lengthRatio.toFixed(1)}x longer; check the gain is not just length`);
  if (result.uplift < g.minUplift) reasons.push(`average gain ${result.uplift.toFixed(2)} is below ${g.minUplift}`);
  if (result.winRate < g.minWinRate) reasons.push(`wins only ${(result.winRate * 100).toFixed(0)}% of tasks (needs ${g.minWinRate * 100}%)`);
  for (const t of result.types) {
    if (t.tasks < g.minTasksPerType) reasons.push(`${t.type}: only ${t.tasks} task(s), needs ${g.minTasksPerType}`);
    if (t.uplift < -g.maxTypeDrop) reasons.push(`${t.type} got worse by ${(-t.uplift).toFixed(2)}`);
  }
  return { ok: reasons.length === 0, reasons };
}

function latestCalibration(root, skill) {
  const d = paths(root, skill).runs;
  if (!fs.existsSync(d)) return null;
  const f = fs.readdirSync(d).filter(x => x.startsWith('calibration-')).sort().pop();
  return f ? JSON.parse(read(path.join(d, f))) : null;
}

function pending(root, skill, id) {
  const kd = path.join(paths(root, skill).candidates, id, 'knowledge');
  if (!fs.existsSync(kd)) return [];
  return fs.readdirSync(kd).filter(f => f.endsWith('.md') && /^reviewed:\s*no/m.test(read(path.join(kd, f))));
}

// Mark notes as read and accepted. `names` empty = all pending notes in the candidate.
function approve({ root, skill, id, names = [] }) {
  const kd = path.join(paths(root, skill).candidates, id, 'knowledge');
  const done = [];
  for (const f of pending(root, skill, id)) {
    if (names.length && !names.includes(f)) continue;
    write(path.join(kd, f), read(path.join(kd, f)).replace(/^reviewed:\s*no/m, 'reviewed: yes'));
    done.push(f);
  }
  return done;
}

// Start a new skill from the template. Does not overwrite.
function newSkill(root, name) {
  const n = slug(name), dest = path.join(root, 'skills', n);
  if (fs.existsSync(dest)) throw new Error(`skills/${n} already exists`);
  copyDir(path.join(root, 'skills', '_template'), dest);
  const f = path.join(dest, 'SKILL.md');
  write(f, read(f).replace(/\{\{name\}\}/g, n));
  write(path.join(dest, 'skill.json'), JSON.stringify({ name: n, version: 1, updated: stamp() }, null, 2));
  return dest;
}

// 5. Promote: keep the old version, install the candidate as the live skill. Moves, never deletes.
function promote({ root, skill, id, force = false }) {
  const p = paths(root, skill);
  const run = path.join(p.runs, `${id}.json`);
  if (!fs.existsSync(run)) throw new Error('No test results for this candidate. Run test first.');
  const g = gate(JSON.parse(read(run)), GATE, latestCalibration(root, skill));
  // Research comes from web pages, which can be wrong or can try to steer the skill. A person signs off on each new note.
  const unreviewed = pending(root, skill, id);
  if (unreviewed.length) g.reasons.push(`${unreviewed.length} new note(s) not reviewed yet (${unreviewed.join(', ')}); read them, then run approve`);
  if (unreviewed.length) g.ok = false;
  if (!g.ok && !force) return { promoted: false, reasons: g.reasons };
  const m = meta(p.live), next = Math.floor(Number(m.version) || 0) + 1;
  const old = path.join(p.retired, `${skill}-v${m.version || 0}-${stamp()}`);
  fs.mkdirSync(p.retired, { recursive: true });
  renameRetry(p.live, old);
  copyDir(path.join(p.candidates, id), p.live);
  // experimenting notes that just won become adopted: only the ones this candidate added or changed. A note
  // that was already experimenting in the live skill was not what this test measured, so it stays as it is.
  const kd = path.join(p.live, 'knowledge'), oldKd = path.join(old, 'knowledge');
  const adopted = [];
  if (fs.existsSync(kd)) for (const f of fs.readdirSync(kd)) {
    const fp = path.join(kd, f), t = read(fp);
    if (!/^status:\s*experimenting/m.test(t)) continue;
    const was = fs.existsSync(path.join(oldKd, f)) ? read(path.join(oldKd, f)) : null;
    if (was === t) continue; // untouched by this candidate
    write(fp, t.replace(/^status:\s*experimenting/m, 'status: adopted'));
    adopted.push(f);
  }
  write(path.join(p.live, 'skill.json'), JSON.stringify({ ...m, version: next, promotedFrom: id, promotedAt: stamp() }, null, 2));
  return { promoted: true, version: next, retiredTo: old, adopted };
}

// Ablation: a candidate that is the live skill with ONE adopted note switched off (status: retired). Tested
// like any candidate; the gate for it is "not worse". Promoting it retires the note. This is how the skill
// gets shorter: nothing else removes a rule.
function ablate(root, skill, noteFile) {
  const p = paths(root, skill);
  const kd = path.join(p.live, 'knowledge');
  const f = fs.existsSync(kd) ? fs.readdirSync(kd).find(x => x === noteFile || x === `${noteFile}.md` || x.includes(noteFile)) : null;
  if (!f) throw new Error(`No note ${noteFile} in ${kd}`);
  const t = read(path.join(kd, f));
  if (!/^status:\s*adopted/m.test(t)) throw new Error(`${f} is not adopted (only adopted notes reach the board, so only they can be ablated)`);
  const id = clone(root, skill, `without-${f.replace(/\.md$/, '')}`);
  const cf = path.join(p.candidates, id, 'knowledge', f);
  write(cf, t.replace(/^status:\s*adopted/m, 'status: retired').replace(/^(---\n[\s\S]*?)\n---/, `$1\nretired: ${stamp()} (ablation test)\n---`));
  const m = meta(path.join(p.candidates, id));
  write(path.join(p.candidates, id, 'skill.json'), JSON.stringify({ ...m, ablation: f }, null, 2));
  return id;
}

// Split: every bullet under a "## Rules ..." heading in SKILL.md becomes its own adopted note, so it can be
// ablated one at a time. The words do not change and the board sends the same rules (core/skills.js adds
// adopted notes' Rule lines). The old folder is kept in _lab/retired; the version goes up.
function split(root, skill, { heading = /^## Rules\b.*$/m } = {}) {
  const p = paths(root, skill);
  const md = read(path.join(p.live, 'SKILL.md')).replace(/\r\n/g, '\n');
  const h = heading.exec(md);
  if (!h) throw new Error('SKILL.md has no "## Rules" section to split.');
  const start = h.index + h[0].length;
  const endM = /\n## /.exec(md.slice(start));
  const end = endM ? start + endM.index : md.length;
  const bullets = md.slice(start, end).split('\n').filter(l => /^- \S/.test(l)).map(l => l.replace(/^- /, '').trim());
  if (!bullets.length) throw new Error('The Rules section has no bullet lines to split.');
  const m = meta(p.live), day = stamp();
  const backup = path.join(p.retired, `${skill}-v${m.version || 0}-${day}-before-split`);
  fs.mkdirSync(p.retired, { recursive: true });
  copyDir(p.live, backup);
  const kd = path.join(p.live, 'knowledge');
  const files = [];
  bullets.forEach((rule, i) => {
    const title = (/^\*\*(.+?)\*\*/.exec(rule) || [null, rule.split(/[.:]/)[0]])[1].replace(/[*:]/g, '').trim();
    let f = path.join(kd, `${day}-rule-${String(i + 1).padStart(2, '0')}-${slug(title)}.md`);
    for (let n = 2; fs.existsSync(f); n++) f = f.replace(/(-\d+)?\.md$/, `-${n}.md`); // never overwrite a note that is there
    write(f, ['---', `title: ${title}`, 'status: adopted', `added: ${day}`, 'evidence: untested (moved out of SKILL.md so the lab can ablate it)',
      `source: SKILL.md v${m.version}, "${h[0].replace(/^## /, '')}"`, 'applies_to: all', `tested_on_model: ${m.target || 'unknown'} (never tested on its own)`, 'reviewed: yes (was in the skill)', '---',
      `Claim: This rule was part of the skill's fixed text in v${m.version}. It has never been tested on its own against prompts written without it.`, '', `Rule: ${rule}`, ''].join('\n'));
    files.push(path.basename(f));
  });
  const kept = `${md.slice(0, h.index)}## Rules\nThe rules live in knowledge/ as adopted notes, one each, so the lab can test and retire them one at a time. The board sends every adopted note's Rule line after this file.\n${md.slice(end)}`.replace(/\n{3,}/g, '\n\n');
  write(path.join(p.live, 'SKILL.md'), kept);
  const next = `${Math.floor(Number(m.version) || 0)}.${(Number(String(m.version).split('.')[1]) || 0) + 1}`;
  write(path.join(p.live, 'skill.json'), JSON.stringify({ ...m, version: next, updated: day, split: { from: m.version, notes: files.length } }, null, 2));
  return { version: next, notes: files, backup };
}

// All adopted notes off at once: the candidate `retest` measures after a model change.
function ablateAll(root, skill) {
  const p = paths(root, skill);
  const id = clone(root, skill, 'without-all-notes');
  const kd = path.join(p.candidates, id, 'knowledge');
  let n = 0;
  if (fs.existsSync(kd)) for (const f of fs.readdirSync(kd)) {
    const fp = path.join(kd, f), t = read(fp);
    if (/^status:\s*adopted/m.test(t)) { write(fp, t.replace(/^status:\s*adopted/m, 'status: retired')); n++; }
  }
  if (!n) throw new Error('No adopted notes to switch off.');
  const m = meta(path.join(p.candidates, id));
  write(path.join(p.candidates, id, 'skill.json'), JSON.stringify({ ...m, ablation: `all ${n} adopted notes` }, null, 2));
  return id;
}

// Adopted notes, oldest first: the order to ablate in when the skill is over budget.
function adoptedNotes(root, skill) {
  const kd = path.join(paths(root, skill).live, 'knowledge');
  if (!fs.existsSync(kd)) return [];
  return fs.readdirSync(kd).filter(f => f.endsWith('.md') && /^status:\s*adopted/m.test(read(path.join(kd, f)))).sort();
}

// Regression watch: on real steps, did the live version do worse than the one before it? Counts only results
// nobody wrote by model (by: check or owner); claude's own say-so is reported beside it but decides nothing.
function regress(logRoot, skill, { min = REGRESS.minResults, drop = REGRESS.drop } = {}) {
  const R = require('./results');
  // one folder or several (comma-separated or an array): steps are pooled across projects, so the bar is
  // reached in days instead of weeks
  const roots = Array.isArray(logRoot) ? logRoot : String(logRoot).split(',').map(x => x.trim()).filter(Boolean);
  const rows = roots.flatMap(r => R.steps(r).filter(x => x.prompt && x.skill === skill));
  const byV = {};
  for (const r of rows) {
    const v = (byV[r.skillVersion || '?'] ||= { version: r.skillVersion || '?', prompted: 0, indep: 0, indepMet: 0, claude: 0, claudeMet: 0, overruled: 0 });
    v.prompted++;
    if (r.results && (r.resultBy === 'check' || r.resultBy === 'owner')) { v.indep++; if (r.met === true) v.indepMet++; }
    if (r.results && r.resultBy === 'claude') { v.claude++; if (r.met === true) v.claudeMet++; }
    if (r.overruled) v.overruled++;
  }
  const num = s => Number(String(s).split('.').map(x => x.padStart(4, '0')).join(''));
  const versions = Object.values(byV).sort((a, b) => num(a.version) - num(b.version));
  for (const v of versions) v.indepRate = v.indep ? v.indepMet / v.indep : null;
  const cur = versions[versions.length - 1], prev = versions[versions.length - 2];
  let verdict = 'too few independent results to say', regressed = false;
  const warnings = [];
  // early signals that need no second version: checks that keep contradicting claude, or never do
  if (cur) {
    // the same skill version written by two models is two things: say so, and which rows are which
    const models = {};
    for (const r of rows) if (r.skillVersion === cur.version) (models[r.model || 'default'] ||= { n: 0, first: r.promptAt }).n++;
    const ms = Object.entries(models);
    if (ms.length > 1) warnings.push(`v${cur.version} was written by ${ms.length} models (${ms.map(([m, v]) => `${m}: ${v.n}`).join(', ')}). A rate across them mixes two things; see skill-lab.js drift.`);
    if (models.default) warnings.push(`${models.default.n} prompt(s) of v${cur.version} have no model recorded ("default"): the CLI chose, and a change there is invisible.`);
    const checked = rows.filter(r => r.skillVersion === cur.version && r.checked).length;
    if (cur.overruled >= 3) warnings.push(`v${cur.version}: the check command overruled claude ${cur.overruled} times. Claude's own "met" is not to be trusted on this version; look at those steps.`);
    if (checked >= 20 && cur.overruled === 0) warnings.push(`v${cur.version}: ${checked} steps checked, claude never overruled. Either claude is right every time or the check commands are too weak to catch it (a bare "npm test" on every step proves the task, not the step).`);
  }
  if (cur && prev && cur.indep >= min && prev.indep >= min) {
    const d = prev.indepRate - cur.indepRate;
    regressed = d >= drop;
    verdict = regressed ? `REGRESSION: v${cur.version} meets ${(cur.indepRate * 100).toFixed(0)}% on independent results, v${prev.version} met ${(prev.indepRate * 100).toFixed(0)}%. Roll back: node tools/skill-lab.js rollback`
      : `no regression: v${cur.version} ${(cur.indepRate * 100).toFixed(0)}% vs v${prev.version} ${(prev.indepRate * 100).toFixed(0)}% on independent results`;
  } else if (cur) verdict += ` (v${cur.version}: ${cur.indep} of ${min} needed${prev ? `; v${prev.version}: ${prev.indep}` : '; no earlier version in this log'}; pool more projects with --from-log a,b or lower the bar with --min)`;
  return { versions, current: cur, previous: prev, regressed, verdict, warnings, roots };
}

// Rollback: the newest retired version becomes live again; the current live goes to retired. Nothing is deleted.
function rollback(root, skill) {
  const p = paths(root, skill);
  if (!fs.existsSync(p.retired)) throw new Error('Nothing to roll back to: no retired version.');
  const prev = fs.readdirSync(p.retired).filter(f => f.startsWith(`${skill}-v`)).sort().pop();
  if (!prev) throw new Error('Nothing to roll back to: no retired version.');
  const m = meta(p.live);
  const away = path.join(p.retired, `${skill}-v${m.version || 0}-rolledback-${stamp()}`);
  renameRetry(p.live, away);
  renameRetry(path.join(p.retired, prev), p.live);
  const pm = meta(p.live);
  write(path.join(p.live, 'skill.json'), JSON.stringify({ ...pm, restoredAt: stamp(), restoredFrom: prev, replaced: `v${m.version || 0}` }, null, 2));
  return { live: pm.version, retiredTo: away, restoredFrom: prev };
}

// ---------------------------------------------------------------- health and what is due (added 2026-12-04)
// Everything the loop can know without a model call, in one place, so it can run on every board load and
// print the same lines in the terminal. `due` lists the paid runs that are owed and why, each with its command
// and a cost guess, so a person runs one command (`auto`) instead of remembering five.
const CADENCE = { labRunDays: 30, calibrationDays: 30 };
const COST = { calibrate: 2, test: 4, run: 6, retest: 6 }; // dollars, rough; from the real runs so far
const daysSince = iso => (iso ? Math.floor((Date.now() - new Date(iso).getTime()) / 86400000) : null);

function latestRun(root, skill) {
  const d = paths(root, skill).runs;
  if (!fs.existsSync(d)) return null;
  const f = fs.readdirSync(d).filter(x => x.endsWith('.json') && !x.startsWith('calibration-') && !x.startsWith('ab-')).sort().pop();
  if (!f) return null;
  try { const j = JSON.parse(read(path.join(d, f))); return { file: f, date: j.date, candidate: j.candidate }; } catch { return null; }
}

function health(root, skill, { logRoots, model } = {}) {
  const D = require('./drift');
  const p = paths(root, skill);
  const roots = logRoots && logRoots.length ? logRoots : [root];
  const out = { skill, ok: true, lines: [], due: [] };
  const say = (line, bad = true) => { out.lines.push(line); if (bad) out.ok = false; };
  let m = {}; try { m = meta(p.live); } catch { /* none */ }
  out.version = m.version;
  // size against budget
  const chars = boardChars(p.live);
  out.budget = { chars, max: BUDGET.maxBoardChars };
  if (chars > BUDGET.maxBoardChars) say(`The board sends ${chars} characters of rules, over the ${BUDGET.maxBoardChars} budget. Ablate a note (skill-lab.js ablate).`);
  // notes nobody tested: untested evidence lines
  const kd = path.join(p.live, 'knowledge');
  const adoptedFiles = fs.existsSync(kd) ? fs.readdirSync(kd).filter(f => f.endsWith('.md') && /^status:\s*adopted/m.test(read(path.join(kd, f)))) : [];
  const untestedEver = adoptedFiles.filter(f => /^evidence:\s*untested/m.test(read(path.join(kd, f))));
  out.notes = { adopted: adoptedFiles.length, untestedEver: untestedEver.length };
  if (untestedEver.length) say(`${untestedEver.length} of ${adoptedFiles.length} adopted rules have never been tested on their own (moved out of SKILL.md). Ablate them one at a time when there is budget for it.`, false);
  // the model
  const dr = D.drift(roots[0], p.live, model);
  out.drift = dr;
  if (!dr.ok) { say(dr.message); if (dr.current && dr.current !== 'default') out.due.push({ what: 'retest', why: `model ${dr.current} is untested`, cmd: `node tools/skill-lab.js retest --model ${dr.current}`, cost: COST.retest }); }
  // regression on real steps
  const rg = regress(roots, skill);
  out.regress = rg;
  if (rg.regressed) { say(rg.verdict); out.due.push({ what: 'rollback', why: 'regression on independent results', cmd: 'node tools/skill-lab.js rollback', cost: 0 }); }
  for (const w of rg.warnings) say(`Watch: ${w}`, /overruled claude \d+ times/.test(w));
  // candidates waiting on a person
  const cands = fs.existsSync(p.candidates) ? fs.readdirSync(p.candidates) : [];
  const waiting = cands.filter(id => pending(root, skill, id).length);
  out.candidates = { total: cands.length, unreviewed: waiting.length };
  if (waiting.length) say(`${waiting.length} candidate(s) have notes nobody has read: ${waiting.slice(0, 3).join(', ')}${waiting.length > 3 ? '…' : ''}. Read them, then skill-lab.js approve <id>.`, false);
  // cadence
  const cal = latestCalibration(root, skill);
  const calAge = daysSince(cal && cal.date);
  out.calibration = cal ? { date: cal.date, days: calAge, model: cal.writerModel || null } : null;
  if (!cal) { say('The judge has never been calibrated on a real model: every gate number so far is a guess.'); out.due.push({ what: 'calibrate', why: 'never calibrated', cmd: 'node tools/skill-lab.js calibrate', cost: COST.calibrate }); }
  else if (calAge > CADENCE.calibrationDays) out.due.push({ what: 'calibrate', why: `last calibrated ${calAge} days ago`, cmd: 'node tools/skill-lab.js calibrate', cost: COST.calibrate });
  else if (dr.current && dr.current !== 'default' && cal.writerModel && cal.writerModel !== dr.current) out.due.push({ what: 'calibrate', why: `calibrated on ${cal.writerModel}, prompts now written by ${dr.current}`, cmd: `node tools/skill-lab.js calibrate --model ${dr.current}`, cost: COST.calibrate });
  const run = latestRun(root, skill);
  const runAge = daysSince(run && run.date);
  out.lastRun = run ? { date: run.date, days: runAge } : null;
  if (!run || runAge > CADENCE.labRunDays) out.due.push({ what: 'run', why: run ? `last lab run ${runAge} days ago (cadence ${CADENCE.labRunDays})` : 'no lab run yet', cmd: 'node tools/skill-lab.js run', cost: COST.run });
  out.dueCost = out.due.reduce((s, d) => s + d.cost, 0);
  return out;
}

// A readable summary for the person (and for the board).
function report(result, calibration) {
  if (result.self) return [`Calibration: live skill against itself, ${result.rows.length} judgements`,
    `The judge's own drift is ${result.uplift.toFixed(2)} with a spread of ${result.spread.toFixed(2)}. A real gain must beat about ${(Math.abs(result.uplift) + result.spread).toFixed(2)}.`].join('\n');
  const g = gate(result, GATE, calibration);
  const lines = [`Candidate ${result.candidate} vs live skill, ${result.rows.length} judgements (${result.repeats || 1} per task), cost about $${(result.cost || 0).toFixed(2)}`,
    `Average gain ${result.uplift.toFixed(2)} of 10 (spread ${(result.spread || 0).toFixed(2)}), wins ${(result.winRate * 100).toFixed(0)}% of tasks, candidate prompts ${(result.lengthRatio || 1).toFixed(2)}x the length`];
  if (result.ablation) lines.splice(1, 0, `Ablation: the live skill without ${result.ablation}. It passes when prompts are NOT worse without it.`);
  lines.push(result.judgeModel && result.judgeModel !== result.writerModel ? `Judge: ${result.judgeModel}; writers: ${result.writerModel || 'default'}` : `Judge and writers are the same model${result.writerModel ? ` (${result.writerModel})` : ''}: it is scoring its own kind. Pass --judge-model <other> for a second opinion.`);
  if (result.boardChars) lines.push(`The board would send ${result.boardChars.cand} characters (live ${result.boardChars.live}, budget ${BUDGET.maxBoardChars})`);
  for (const t of result.types) lines.push(`  ${t.type}: ${t.uplift >= 0 ? '+' : ''}${t.uplift.toFixed(2)} (${t.wins}/${t.tasks} wins)`);
  lines.push(g.ok ? 'Result: ready to promote.' : `Result: not promoted. ${g.reasons.join('; ')}.`);
  return lines.join('\n');
}

module.exports = { RUBRIC, GATE, BUDGET, REGRESS, CADENCE, COST, health, latestRun, split, ablate, ablateAll, adoptedNotes, regress, rollback, boardChars, MAX_PROMPT_CHARS, latestCalibration, typeFromLog, paths, clone, research, test, gate, promote, approve, pending, newSkill, report, skillText, summarize, loadTypes };

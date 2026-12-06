'use strict';
// Model drift: the rules were tested on one model, and the board may now be writing prompts with another.
// Nothing here calls a model. It reads which model really wrote each prompt (results.jsonl, from the
// `modelUsage` claude -p reports; "default" when the CLI did not say) and which models each adopted note has
// been tested on (`tested_models:` in the note, a machine list beside the human `tested_on_model:` line).
//   drift(root, skillDir)  -> what is untested on the model now in use
//   stamp(skillDir, model) -> after a passing lab run on that model, mark every adopted note as tested on it

const fs = require('fs');
const path = require('path');

const norm = m => String(m || '').trim().toLowerCase();

// Models that wrote prompts for this project, latest first: { model, prompts, first, last }.
function modelsSeen(root) {
  const R = require('./results');
  const by = {};
  for (const e of R.read(root)) {
    if (e.kind !== 'prompt' || !['claude', 'board'].includes(e.by)) continue;
    const m = e.model || 'default';
    const v = (by[m] ||= { model: m, prompts: 0, first: e.at, last: e.at });
    v.prompts++; if (e.at > v.last) v.last = e.at; if (e.at < v.first) v.first = e.at;
  }
  return Object.values(by).sort((a, b) => String(b.last).localeCompare(String(a.last)));
}

function readNote(f) {
  const t = fs.readFileSync(f, 'utf8');
  const fm = /^---\n([\s\S]*?)\n---/.exec(t.replace(/\r\n/g, '\n'));
  const field = k => { const m = fm && new RegExp(`^${k}:\\s*(.*)$`, 'm').exec(fm[1]); return m ? m[1].trim() : ''; };
  const list = field('tested_models').split(',').map(norm).filter(Boolean);
  return { file: path.basename(f), status: field('status'), human: field('tested_on_model'), models: list, text: t };
}

// Adopted notes of a skill folder with what they were tested on.
function notes(skillDir) {
  const kd = path.join(skillDir, 'knowledge');
  if (!fs.existsSync(kd)) return [];
  return fs.readdirSync(kd).filter(f => f.endsWith('.md')).map(f => readNote(path.join(kd, f))).filter(n => n.status === 'adopted');
}

function skillModels(skillDir) {
  try { const m = JSON.parse(fs.readFileSync(path.join(skillDir, 'skill.json'), 'utf8')); return (m.tested_models || []).map(norm); } catch { return []; }
}

// A model counts as tested when its id is in the note's tested_models list. The human line is a hint only:
// "Claude Code, current models" tests nothing. "default" never counts as tested: nobody knows which model it was.
function tested(list, model) { const m = norm(model); return !!m && m !== 'default' && list.includes(m); }

// What the model now in use has not been tested against. `model` defaults to the latest model in the log.
function drift(root, skillDir, model) {
  const seen = modelsSeen(root);
  const current = model || (seen[0] && seen[0].model) || null;
  const all = notes(skillDir);
  const sm = skillModels(skillDir);
  const unknown = !current || norm(current) === 'default';
  const untested = unknown ? all : all.filter(n => !tested(n.models, current));
  const skillUntested = unknown || !tested(sm, current);
  const changed = seen.length > 1 ? seen[0] : null; // more than one model in this log: it changed at some point
  let message = '';
  if (unknown) message = `The board does not know which model is writing prompts ("default"): set one in settings, or the rules can never be marked tested on it.`;
  else if (untested.length || skillUntested) message = `Model ${current} has written prompts here${changed ? ` (before it: ${seen[1].model}, last on ${String(seen[1].last).slice(0, 10)})` : ''}, but ${untested.length === all.length ? `none of the ${all.length} adopted rules` : `${untested.length} of ${all.length} adopted rules`} ${untested.length === 1 ? 'has' : 'have'} been tested on it. Re-test: node tools/skill-lab.js retest --model ${current}`;
  return { current, seen, notes: all.length, untested: untested.map(n => n.file), skillUntested, changed: !!changed, ok: !message, message };
}

// Mark every adopted note (or the named ones) and skill.json as tested on `model`. Called after a lab run on
// that model passed its gate. Appends to tested_models; the human line is left alone.
function stamp(skillDir, model, files) {
  const m = norm(model);
  if (!m || m === 'default') throw new Error('Cannot stamp "default": name the model.');
  const kd = path.join(skillDir, 'knowledge');
  const done = [];
  for (const n of notes(skillDir)) {
    if (files && !files.includes(n.file)) continue;
    if (n.models.includes(m)) continue;
    const list = [...n.models, m].join(', ');
    let t = n.text.replace(/\r\n/g, '\n');
    t = /^tested_models:.*$/m.test(t) ? t.replace(/^tested_models:.*$/m, `tested_models: ${list}`)
      : t.replace(/^(tested_on_model:.*)$/m, `$1\ntested_models: ${list}`);
    if (!/^tested_models:/m.test(t)) t = t.replace(/^---\n([\s\S]*?)\n---/, `---\n$1\ntested_models: ${list}\n---`);
    fs.writeFileSync(path.join(kd, n.file), t);
    done.push(n.file);
  }
  const sj = path.join(skillDir, 'skill.json');
  try {
    const meta = JSON.parse(fs.readFileSync(sj, 'utf8'));
    const list = [...new Set([...(meta.tested_models || []).map(norm), m])];
    fs.writeFileSync(sj, JSON.stringify({ ...meta, tested_models: list, lastTested: { model: m, at: new Date().toISOString().slice(0, 10) } }, null, 2));
  } catch { /* no skill.json */ }
  return { model: m, notes: done };
}

module.exports = { modelsSeen, notes, drift, stamp, tested, norm };

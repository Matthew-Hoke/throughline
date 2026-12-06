'use strict';
// Scores saved breakdowns (the files tools/ab-breakdown.js writes) without a model, so two copies of the
// step-prompter skill can be compared by count. Free: it only reads files.
//
//   node tools/ab-score.js <project folder> <breakdown.json> [<breakdown.json> ...]
//
// Per file: steps, words, prompts over the word limit, prompts that quote line numbers, code places,
// and how many code places and files check out against the project as it is now.

const fs = require('fs');
const path = require('path');
const P = require('../core/plan');
const SUB = require('../core/subtasks');

function score(repo, run) {
  const steps = Array.isArray(run.steps) ? run.steps : [];
  const written = steps.filter(s => !(s.waitsOn && s.waitsOn.length));
  const flags = written.map(s => SUB.promptFlags(s));
  const lines = {};
  const lineCount = f => {
    if (f in lines) return lines[f];
    const full = path.resolve(repo, f);
    // never leave the project folder
    if (path.relative(repo, full).startsWith('..') || path.isAbsolute(path.relative(repo, full))) return (lines[f] = -1);
    try { return (lines[f] = fs.readFileSync(full, 'utf8').split('\n').length); } catch { return (lines[f] = -1); }
  };
  let places = 0, placesOk = 0, files = 0, filesThere = 0;
  for (const s of written) {
    for (const a of s.anchors || []) {
      places++;
      const n = lineCount(String(a.file || ''));
      if (n > 0 && a.line >= 1 && (a.end || a.line) >= a.line && (a.end || a.line) <= n) placesOk++;
    }
    for (const f of s.files || []) { files++; if (lineCount(f) > 0) filesThere++; }
  }
  const words = flags.map(f => f.words).sort((a, b) => a - b);
  return {
    skill: `${run.skill || '?'} ${run.skillVersion || ''}`.trim(),
    cost: +run.cost || 0,
    steps: steps.length, held: steps.length - written.length,
    medianWords: words.length ? words[Math.floor(words.length / 2)] : 0,
    overLimit: flags.filter(f => f.long).length,
    withLineNumbers: flags.filter(f => f.lineNumbers).length,
    written: written.length,
    noPlaces: written.filter(s => (s.files || []).length && !(s.anchors || []).length).length,
    places, placesOk, files, filesThere,
  };
}

function table(rows) {
  const cols = [
    ['file', r => r.file], ['skill', r => r.skill], ['cost', r => `$${r.cost.toFixed(2)}`], ['steps', r => `${r.steps}${r.held ? ` (${r.held} held)` : ''}`],
    ['median words', r => r.medianWords], [`over ${SUB.WORD_LIMIT}`, r => `${r.overLimit} of ${r.written}`],
    ['quote line numbers', r => `${r.withLineNumbers} of ${r.written}`], ['no code places', r => `${r.noPlaces} of ${r.written}`],
    ['code places in range', r => `${r.placesOk} of ${r.places}`], ['files that exist', r => `${r.filesThere} of ${r.files}`],
  ];
  const cells = [cols.map(c => c[0]), ...rows.map(r => cols.map(c => String(c[1](r))))];
  const w = cols.map((_, i) => Math.max(...cells.map(row => row[i].length)));
  return cells.map(row => row.map((c, i) => c.padEnd(w[i])).join('  ')).join('\n');
}

if (require.main === module) {
  const [, , projectArg, ...files] = process.argv;
  if (!projectArg || !files.length) { console.error('usage: ab-score.js <project folder> <breakdown.json> [...]'); process.exit(2); }
  const root = path.resolve(projectArg);
  const plan = P.load(root);
  const repo = plan.repo ? path.resolve(root, plan.repo) : root;
  const rows = files.map(f => ({ file: path.basename(f).replace(/\.json$/, ''), ...score(repo, JSON.parse(fs.readFileSync(f, 'utf8'))) }));
  console.log(table(rows));
  console.log('\n"files that exist" counts new files as missing, so read it next to the step names. Nothing here says whether a step would work: only a run of the step does.');
}

module.exports = { score, table };

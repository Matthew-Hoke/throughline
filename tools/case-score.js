'use strict';
// Scores saved breakdowns against the fault cases in skills/_lab/cases, without a model: does a breakdown
// of a task say what the prompts that failed on that task did not? Free: it only reads files.
//
//   node tools/case-score.js [--project <folder>] [--cases <folder>] <breakdown.json> [<breakdown.json> ...]
//   node tools/case-score.js --plan <project folder> <TASK-ID>
//
// A breakdown file is what tools/ab-breakdown.js writes. Only the cases for the run's project and task
// are scored; the project comes from --project, a "project" field in the file, or the case project whose
// plan title is the file's "plan". --plan scores the steps a plan holds for a task (for a finished task:
// the prompts that were run), the baseline a new breakdown should beat.

const fs = require('fs');
const path = require('path');
const K = require('../core/cases');

function table(rows) {
  const cols = [
    ['file', r => r.file], ['skill', r => r.skill], ['project', r => r.project || '?'], ['task', r => r.task || '?'],
    ['cases', r => r.matched], ['passed', r => r.passed.length], ['failed', r => r.failed.length],
  ];
  const cells = [cols.map(c => c[0]), ...rows.map(r => cols.map(c => String(c[1](r))))];
  const w = cols.map((_, i) => Math.max(...cells.map(row => row[i].length)));
  return cells.map(row => row.map((c, i) => c.padEnd(w[i])).join('  ')).join('\n');
}

function details(r) {
  const out = [`${r.file}:`];
  if (r.note) out.push(`  ${r.note}`);
  for (const s of [...r.failed, ...r.passed].sort((a, b) => a.id.localeCompare(b.id))) {
    out.push(`  ${s.pass ? 'PASS' : 'FAIL'} ${s.id} (${s.task}.${s.step}, ${s.fault})`);
    for (const why of s.reasons) out.push(`       ${why}`);
  }
  return out.join('\n');
}

function main(argv) {
  const opt = name => { const i = argv.indexOf(`--${name}`); return i >= 0 ? argv[i + 1] : undefined; };
  const valued = new Set(['--project', '--cases', '--plan']);
  const words = argv.filter((a, i) => !a.startsWith('--') && !valued.has(argv[i - 1]));
  const { cases, problems, dir } = K.load(opt('cases') ? path.resolve(opt('cases')) : K.DIR);
  for (const p of problems) console.error(`case file ${p.file} is skipped: ${p.errors.join('; ')}`);
  if (!cases.length) { console.error(`No valid case in ${dir}.`); return 1; }
  const runs = [];
  if (opt('plan') !== undefined) {
    if (!words[0]) { console.error('usage: case-score.js --plan <project folder> <TASK-ID>'); return 2; }
    const project = K.projectArg(opt('plan'));
    runs.push({ file: `plan ${project} ${words[0]}`, run: K.runFromPlan(project, words[0]) });
  } else {
    if (!words.length) { console.error('usage: case-score.js [--project <folder>] [--cases <folder>] <breakdown.json> [...]\n       case-score.js --plan <project folder> <TASK-ID>'); return 2; }
    for (const f of words) runs.push({ file: path.basename(f).replace(/\.json$/, ''), run: JSON.parse(fs.readFileSync(f, 'utf8').replace(/^\uFEFF/, '')) });
  }
  const project = opt('project') !== undefined ? K.projectArg(opt('project')) : undefined;
  const rows = runs.map(({ file, run }) => ({ file, skill: `${run.skill || '?'} ${run.skillVersion || ''}`.trim(), ...K.scoreAll(cases, run, { project }) }));
  console.log(table(rows));
  console.log('');
  console.log(rows.map(details).join('\n\n'));
  console.log('\nA case passes when the breakdown says what the failed prompt did not. Text only: a pass does not prove the steps would work.');
  return 0;
}

if (require.main === module) process.exitCode = main(process.argv.slice(2));

module.exports = { table, details, main };

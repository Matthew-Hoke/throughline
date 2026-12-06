#!/usr/bin/env node
'use strict';
// The brain's two chores:
//   node tools/brain.js log [projectFolder]     write today's note in brain/logs/: health, results, prompt edits
//   node tools/brain.js search <words...>       find notes in brain/ (rules, references, research, logs) by words
// No model calls. The log is what the loop did and saw, kept readable; the search is what an agent on the
// board can ask for (an MCP tool later).
const fs = require('fs');
const path = require('path');
const APP = path.join(__dirname, '..');
const BRAIN = path.join(APP, 'brain');

function log(root) {
  const L = require('../core/skilllab');
  const R = require('../core/results');
  const PE = require('../core/promptedits');
  const SK = require('../core/skills');
  const skill = SK.active('step-prompter');
  const h = L.health(APP, skill, { logRoots: [root] });
  const sum = R.summary(root);
  const pe = PE.patterns(root);
  const cr = PE.changeRate(root);
  const day = new Date().toISOString().slice(0, 10);
  const pct = r => (r === null || r === undefined ? '-' : `${Math.round(r * 100)}%`);
  const lines = [
    '---', `title: Loop log ${day}`, `date: ${day}`, `project: ${path.basename(root)}`, `skill: ${skill} v${h.version}`, `ok: ${h.ok}`, `due: ${h.due.length}`, `rules_chars: ${h.budget.chars}`, '---',
    `# Loop log ${day}: ${path.basename(root)}`, '',
    `## Health`, h.ok ? 'Nothing wrong that the free checks can see.' : '', ...h.lines.map(l => `- ${l}`), '',
    h.due.length ? `## Due (about $${h.dueCost})\n${h.due.map(d => `- **${d.what}**: ${d.why}\n  \`${d.cmd}\``).join('\n')}` : '## Due\nNothing.', '',
    `## Results by skill version`,
    sum.length ? sum.map(x => `- ${x.skill}: ${x.prompted} prompted, ${x.finished} finished, ${x.met} met, ${x.notMet} not met; by check ${x.byCheck} (${x.checkMet} met), by owner ${x.byOwner}, by claude ${x.byClaude}; overruled ${x.overruled}; faulted ${x.faulted}/${x.faultSaid}`).join('\n') : 'No results yet.', '',
    `## Prompt edits`,
    `- ${pe.edits} edits to generated prompts; change rate ${pct(cr.rate)} (older ${pct(cr.older)}, newer ${pct(cr.newer)}; with preferences ${pct(cr.withPrefs)}, without ${pct(cr.withoutPrefs)})`,
    ...pe.tags.map(t => `- ${t.tag}: ${t.n} (${t.trend})`), '',
    `## Model`,
    h.drift.seen.length ? h.drift.seen.map(m => `- ${m.model}: ${m.prompts} prompts, last ${String(m.last).slice(0, 10)}`).join('\n') : '- no prompts logged', '',
  ].filter(l => l !== undefined);
  fs.mkdirSync(path.join(BRAIN, 'logs'), { recursive: true });
  const f = path.join(BRAIN, 'logs', `${day}-${path.basename(root).toLowerCase().replace(/[^a-z0-9]+/g, '-')}.md`);
  fs.writeFileSync(f, lines.join('\n'));
  console.log(`wrote ${path.relative(APP, f)}`);
}

function walk(d) { return fs.existsSync(d) ? fs.readdirSync(d, { withFileTypes: true }).flatMap(e => (e.isDirectory() ? (e.name.startsWith('.') ? [] : walk(path.join(d, e.name))) : e.name.endsWith('.md') ? [path.join(d, e.name)] : [])) : []; }

function search(words) {
  const ws = words.map(w => w.toLowerCase()).filter(Boolean);
  if (!ws.length) return console.log('Give words to search for.');
  const hits = [];
  for (const f of walk(BRAIN)) {
    const t = fs.readFileSync(f, 'utf8'), low = t.toLowerCase();
    const n = ws.reduce((s, w) => s + (low.split(w).length - 1), 0);
    if (!n || !ws.every(w => low.includes(w))) continue;
    const title = (/^title:\s*(.+)$/m.exec(t) || [null, path.basename(f)])[1];
    const line = t.split('\n').find(l => ws.some(w => l.toLowerCase().includes(w)) && !/^(title|---)/.test(l)) || '';
    hits.push({ f: path.relative(APP, f), title, n, line: line.trim().slice(0, 160) });
  }
  hits.sort((a, b) => b.n - a.n);
  console.log(hits.length ? hits.slice(0, 20).map(h => `${h.f}\n  ${h.title}: ${h.line}`).join('\n') : 'Nothing in brain/ matches all of those words.');
}

const [cmd, ...rest] = process.argv.slice(2);
if (cmd === 'log') log(path.resolve(rest[0] || APP));
else if (cmd === 'search') search(rest);
else console.log('Usage: node tools/brain.js log [projectFolder] | search <words...>');

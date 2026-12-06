#!/usr/bin/env node
'use strict';
// The prompt tuner: reads what the owner changed in generated prompts and proposes notes for the lab.
//   node tools/prompt-tuner.js report  [projectFolder]
//   node tools/prompt-tuner.js propose [projectFolder]   (writes experimenting notes; never edits SKILL.md)
//   node tools/prompt-tuner.js prefs [projectFolder]     (your standing preferences, numbered)
//   node tools/prompt-tuner.js prefs off|on <n> [projectFolder]
// projectFolder is the folder that holds .throughline/ (default: this one).
const fs = require('fs');
const path = require('path');
const PE = require('../core/promptedits');

const MIN = 3; // edits of one kind before it is a habit (see skills/prompt-tuner/SKILL.md, rule 2)
const KNOW = path.join(__dirname, '..', 'skills', 'step-prompter', 'knowledge');

// Kinds of edit that are about the WORK, and the one-line rule each suggests. Wording edits (shortened,
// lengthened, reworded) are the owner's taste: they live on as standing preferences in the owner's own words
// (see prefs) and never become step-prompter rules.
const RULES = {
  'added-limit': 'Make the do-not-change list name every neighbouring file, setting or behaviour the step could plausibly disturb, not only the obvious ones.',
  'added-check': 'Give every step a check the owner can run and say exactly what must be seen when it passes.',
  'added-fact': 'Name the exact file, function, line range or value the step touches, read from the project now, not recalled.',
  'added-reason': 'Give the reason for each limit and each choice in one short clause, so the agent can serve the goal when the instructions do not fit.',
};
const MIN_LINE = 3; // the same line added by hand on this many different steps is a rule the skill is missing

function stepsOf(edits) { return new Set(edits.map(e => `${e.task}.${e.step}`)).size; }

function report(root) {
  const all = PE.read(root);
  const p = PE.patterns(root);
  const own = all.length - p.edits;
  console.log(`Prompt edits in ${path.join(root, '.throughline', PE.FILE)}`);
  console.log(`  ${p.edits} edits to generated prompts` + (own ? `, ${own} to prompts the owner wrote (left out)` : ''));
  if (!p.edits) return console.log('  Nothing yet. Edits are recorded when you save a changed prompt on the board.');
  if (!p.enough) console.log(`  Fewer than ${MIN} edits: too early to call anything a pattern.`);
  console.log('\nWhat changed (share of edits, trend):');
  for (const t of p.tags) console.log(`  ${t.tag.padEnd(16)} ${String(t.n).padStart(3)}  ${Math.round(t.share * 100)}%  ${t.trend}`);
  if (p.addedLines.length) { console.log('\nLines added in more than one edit:'); for (const l of p.addedLines) console.log(`  x${l.n}  ${l.sample}`); }
  if (p.removedLines.length) { console.log('\nLines removed in more than one edit:'); for (const l of p.removedLines) console.log(`  x${l.n}  ${l.sample}`); }
  console.log('\nBy skill version that wrote the prompt:'); for (const s of p.bySkill) console.log(`  ${s.skill}  ${s.edits} edits`);
}

// A proposal is written only when three things hold: the owner made the same kind of change on MIN or more
// different steps; the steps they changed did at least as well as the ones they left alone, on results that
// no model wrote (check or owner); and the kind is about the work, not the wording. Anything else is reported
// and left where it is. Lines the owner typed in again and again are proposed too, quoting the line: the lab
// tests the rule on nine project types, so a line about one project loses there and never reaches the board.
function propose(root) {
  const edits = PE.read(root).filter(e => e.fromGenerated);
  const p = PE.patterns(root, { edits });
  const day = new Date().toISOString().slice(0, 10);
  const steps = require('../core/results').steps(root).filter(r => r.prompt);
  let wrote = 0;
  const note = (file, head, claim, rule) => {
    if (fs.existsSync(file)) { console.log(`skip ${path.basename(file)}: already written today`); return; }
    fs.mkdirSync(KNOW, { recursive: true });
    fs.writeFileSync(file, ['---', ...head, 'status: experimenting', `added: ${day}`, 'evidence: measured (own data)', 'applies_to: all', 'reviewed: no', '---', `Claim: ${claim}`, '', `Rule: ${rule}`, ''].join('\n'));
    console.log(`wrote ${path.relative(path.join(__dirname, '..'), file)}`); wrote++;
  };
  const meta = group => ({
    skills: [...new Set(group.map(e => `${e.skill || '?'}@${e.skillVersion || '?'}`))].join(', '),
    models: [...new Set(group.map(e => e.model).filter(Boolean))].join(', ') || 'unknown',
  });
  // 1. kinds of change
  for (const t of p.tags) {
    const rule = RULES[t.tag];
    if (!rule) continue; // wording: a preference, not a rule
    const group = edits.filter(e => e.tags.includes(t.tag));
    if (t.n < MIN || stepsOf(group) < MIN) { console.log(`${t.tag}: ${t.n} edits on ${stepsOf(group)} steps, needs ${MIN} of each`); continue; }
    if (t.trend === 'falling') { console.log(`skip ${t.tag}: falling, the skill already learned it`); continue; }
    const o = PE.outcomeSupport(root, group, { allEdits: edits, steps });
    if (!o.supported) { console.log(`hold ${t.tag}: ${o.why}`); continue; }
    const m = meta(group);
    note(path.join(KNOW, `${day}-owner-edits-${t.tag}.md`),
      [`title: The owner keeps making this change to generated prompts: ${t.tag}`, `source: prompt-edit log, ${group.length} edits across ${stepsOf(group)} steps; ${o.editedResults} independent results`, `tested_on_model: ${m.models}`],
      `${group.length} of ${p.edits} owner edits to generated prompts were of kind "${t.tag}" (${Math.round(t.share * 100)}%, trend ${t.trend}), across ${stepsOf(group)} different steps, written by ${m.skills}. Outcome: ${o.why}. Still a correlation on one owner's projects, not a controlled test.`,
      rule);
  }
  // 2. lines the owner keeps typing in by hand
  for (const l of p.addedLines) {
    const group = edits.filter(e => e.added.some(x => x.toLowerCase().replace(/[`*_#>-]/g, '').replace(/\s+/g, ' ').trim() === l.sample.toLowerCase().replace(/[`*_#>-]/g, '').replace(/\s+/g, ' ').trim()));
    if (stepsOf(group) < MIN_LINE) continue;
    const o = PE.outcomeSupport(root, group, { allEdits: edits, steps });
    if (!o.supported) { console.log(`hold line "${l.sample.slice(0, 60)}": ${o.why}`); continue; }
    const pw = PE.projectWords(l.sample);
    const m = meta(group);
    const slug = l.sample.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40);
    note(path.join(KNOW, `${day}-owner-line-${slug}.md`),
      [`title: A line the owner adds to prompts by hand`, `source: prompt-edit log, ${group.length} edits across ${stepsOf(group)} steps; ${o.editedResults} independent results`, `tested_on_model: ${m.models}`, ...(pw.length ? [`project_words: ${pw.join(', ')} (names one project: make the rule about the kind of thing before approving)`] : [])],
      `The owner added this line, or one like it, to ${stepsOf(group)} different generated prompts: "${l.sample}". Outcome: ${o.why}.${pw.length ? ` It names ${pw.join(', ')}, which belong to this project; the rule below is a draft that a person must generalise.` : ''}`,
      pw.length ? `Every prompt carries a line of this kind (generalised from: "${l.sample}").` : `Every prompt carries this line where it applies: "${l.sample}".`);
  }
  console.log(wrote ? 'Next: node tools/skill-lab.js test, then approve and promote if it wins.' : 'No pattern has both the count and the outcome behind it yet. Nothing written.');
}

const pct = r => (r === null || r === undefined ? '-' : `${Math.round(r * 100)}%`);

// Is it getting better: the share of generated prompts the owner still changed.
function rateReport(root) {
  const c = PE.changeRate(root);
  console.log('\nPrompts you changed after the board wrote them (lower is better):');
  if (!c.prompts) return console.log('  No prompts written by the board here yet.');
  console.log(`  ${c.changed} of ${c.prompts} (${pct(c.rate)}). Older half ${pct(c.older)}, newer half ${pct(c.newer)}.`);
  console.log(`  Written with your standing preferences: ${pct(c.withPrefs)}; without: ${pct(c.withoutPrefs)}.`);
  for (const s of c.bySkill) console.log(`  ${s.skill}: ${pct(s.rate)} of ${s.prompts}`);
}

// Your requests under "Changes you want", grouped. Standing ones (asked on 2+ different steps) go into
// every new prompt for this project until you switch them off.
function prefs(root, args) {
  const list = PE.preferences(root);
  const [act, n] = args;
  if (act === 'off' || act === 'on') {
    const p = list[Number(n) - 1];
    if (!p) return console.log(`No preference number ${n}. Run: node tools/prompt-tuner.js prefs`);
    PE.setPreference(root, p.key, act === 'on');
    return console.log(`${act === 'on' ? 'On' : 'Off'}: "${p.text}"`);
  }
  console.log(`Your requests under "Changes you want" (${PE.requests(root).length} so far), grouped:`);
  if (!list.length) return console.log('  None yet. They are recorded when Claude rewrites a prompt with your changes, or you add them word for word.');
  list.forEach((p, i) => console.log(`  ${String(i + 1).padStart(2)}. ${p.standing ? (p.on ? '[sent]' : '[off] ') : '[1 step]'} x${p.count} on ${p.steps} step${p.steps === 1 ? '' : 's'}  "${p.text}"`));
  console.log('\n[sent] goes into every new prompt for this project. [1 step] needs asking on a second step first.');
  console.log('Switch one off: node tools/prompt-tuner.js prefs off <n>');
}

const [cmd, ...rest] = process.argv.slice(2);
const folder = cmd === 'prefs' && ['off', 'on'].includes(rest[0]) ? rest[2] : rest[0];
const root = path.resolve(folder || path.join(__dirname, '..'));
if (cmd === 'report') { report(root); rateReport(root); }
else if (cmd === 'propose') propose(root);
else if (cmd === 'prefs') prefs(root, ['off', 'on'].includes(rest[0]) ? rest : []);
else console.log('Usage: node tools/prompt-tuner.js report|propose|prefs [off|on <n>] [projectFolder]');

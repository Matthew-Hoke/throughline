#!/usr/bin/env node
'use strict';
// Skill lab command line. Run from the Throughline folder.
//   node tools/skill-lab.js run  [--skill step-prompter] [--topics "a;b"]   research + clone + test + report (one go)
//   node tools/skill-lab.js clone | research <id> | test <id> | report <id> | promote <id> [--force]
// The live skill is never edited by research or tests. Promotion keeps the old version in skills/_lab/retired.

const path = require('path');
const { spawn } = require('child_process');
const L = require('../core/skilllab');
const D = require('../core/drift');
const C = require('../core/claude');

const root = path.join(__dirname, '..');
const args = process.argv.slice(2);
const cmd = args[0];
const flag = (n, d) => { const i = args.indexOf(`--${n}`); return i < 0 ? d : (args[i + 1] && !args[i + 1].startsWith('--') ? args[i + 1] : true); };
const skill = flag('skill', 'step-prompter');
const DEFAULT_TOPICS = [
  'prompting and context practices for AI coding agents (Claude Code first)',
  'how to break a large goal into small checkable steps for agents',
  'verification, hooks and done-when checks for unattended agent runs',
  'new failure modes and fixes reported for agent coding in the past year',
];

// Model call through Claude Code headless mode. Tests and research are separate from core/claude.js
// because they need a custom system prompt and (for research) web tools.
function llm({ prompt, system, tools, judge = false }) {
  const cli = C.findCli();
  if (!cli) return Promise.reject(new Error('Claude Code (claude) was not found on PATH.'));
  const a = ['-p', '--output-format', 'json', '--no-session-persistence', '--permission-mode', 'dontAsk',
    '--strict-mcp-config', '--disable-slash-commands', '--tools', tools || ''];
  if (system) a.push('--system-prompt', system);
  // the judge may run on another model than the writers, so it is not scoring its own kind (--judge-model)
  const model = judge && flag('judge-model') && flag('judge-model') !== true ? flag('judge-model') : flag('model');
  if (model && model !== true) a.push('--model', model);
  return new Promise((resolve, reject) => {
    const ch = spawn(cli, a, { cwd: root, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    let out = '', err = '';
    const timer = setTimeout(() => { ch.kill(); reject(new Error('Model call timed out.')); }, 300000);
    ch.stdout.on('data', d => { out += d; }); ch.stderr.on('data', d => { err += d; });
    ch.on('error', e => { clearTimeout(timer); reject(e); });
    ch.on('close', code => {
      clearTimeout(timer);
      try { const j = JSON.parse(out); if (j.is_error) throw new Error(String(j.result || 'error')); const used = Object.keys(j.modelUsage || {})[0]; if (used && !judge) llm.seen = used; resolve({ text: String(j.result || ''), cost: j.total_cost_usd || 0, model: used }); }
      catch (e) { reject(new Error((err || e.message || `exit ${code}`).slice(0, 500))); }
    });
    ch.stdin.end(prompt);
  });
}

llm.model = flag('model') && flag('model') !== true ? flag('model') : null;
llm.judgeModel = flag('judge-model') && flag('judge-model') !== true ? flag('judge-model') : llm.model;

(async () => {
  const log = console.log;
  const repeats = Number(flag('repeats', 1)) || 1;
  const only = flag('types') ? String(flag('types')).split(',') : undefined;
  const fromLog = flag('from-log') ? (flag('from-log') === true ? root : String(flag('from-log')).split(',').map(x => path.resolve(x.trim())).join(',')) : null;

  const topics = String(flag('topics', '')).split(';').map(s => s.trim()).filter(s => s && s !== 'true');
  const useTopics = topics.length ? topics : DEFAULT_TOPICS;
  if (cmd === 'log') { const R = require('../core/results'); const sum = R.summary(fromLog || root); return log(sum.length ? sum.map(x => `${x.skill}: ${x.prompted} prompted, ${x.finished} finished, ${x.met} met, ${x.notMet} not met, ${x.redone} redone by owner, ${x.rewritten} rewritten; prompt at fault in ${x.faulted} of ${x.faultSaid} results that say (${x.stale} stale fact, ${x.missed} missed existing code, ${x.wrong} wrong instruction); ${x.markedDone} marked done, ${x.noResult} of them with no result; results said by the owner ${x.byOwner}, by claude ${x.byClaude}, by the check command ${x.byCheck} (${x.checkMet} met, ${x.checkNotMet} not; ${x.overruled} overruled claude); ${x.firstTry} met at the first try; ${x.withOutside} committed files outside their list; ${x.rework} reworked a file an earlier step touched`).join('\n') : 'No results logged yet.'); }
  if (cmd === 'new') { const d = L.newSkill(root, args[1] || ''); return log(`Created ${d}\nEdit SKILL.md there, then add notes to its knowledge/ folder.`); }
  if (cmd === 'approve') { const d = L.approve({ root, skill, id: args[1], names: args.slice(2).filter(a => !a.startsWith('--')) }); return log(`Approved ${d.length} note(s).${d.length ? '\n' + d.join('\n') : ''}`); }
  if (cmd === 'clone') return log(L.clone(root, skill, flag('label', 'update')));
  if (cmd === 'research') { const r = await L.research({ root, skill, id: args[1], topics: useTopics, llm, extractJson: C.extractJson }); return log(`Added ${r.added.length} notes to the candidate (not the live skill):\n${r.added.join('\n')}`); }
  if (cmd === 'calibrate') { const r = await L.test({ root, skill, id: null, llm, extractJson: C.extractJson, only, repeats, self: true, fromLog }); return log(L.report(r)); }
  if (cmd === 'test') { const r = await L.test({ root, skill, id: args[1], llm, extractJson: C.extractJson, only, repeats, fromLog }); return log(L.report(r, L.latestCalibration(root, skill))); }
  if (cmd === 'report') return log(L.report(require(path.join(L.paths(root, skill).runs, `${args[1]}.json`)), L.latestCalibration(root, skill)));
  if (cmd === 'ablate') {
    if (!args[1]) { const n = L.adoptedNotes(root, skill); return log(n.length ? `Adopted notes, oldest first (ablate one with: ablate <file>):\n${n.map(x => `  ${x}`).join('\n')}` : 'No adopted notes to ablate.'); }
    const id = L.ablate(root, skill, args[1]);
    log(`Candidate ${id}: the live skill without ${args[1]}. Testing…`);
    const r = await L.test({ root, skill, id, llm, extractJson: C.extractJson, only, repeats, fromLog });
    log(L.report(r, L.latestCalibration(root, skill)));
    return log(L.gate(r, L.GATE, L.latestCalibration(root, skill)).ok ? `The note is not earning its place. To retire it: node tools/skill-lab.js promote ${id}` : 'The note helps. Nothing changes.');
  }
  if (cmd === 'regress') {
    const min = flag('min') && flag('min') !== true ? Number(flag('min')) : undefined;
    const r = L.regress(fromLog || root, skill, min ? { min } : {});
    log(r.versions.map(v => `v${v.version}: ${v.prompted} prompted; independent results ${v.indep} (${v.indepMet} met); claude-said ${v.claude} (${v.claudeMet} met); overruled ${v.overruled}`).join('\n') || 'No prompted steps for this skill in the log.');
    for (const w of r.warnings) log(`Watch: ${w}`);
    return log(r.verdict);
  }
  if (cmd === 'health' || cmd === 'due') {
    const h = L.health(root, skill, { logRoots: fromLog ? fromLog.split(',') : undefined, model: llm.model || undefined });
    log(`${skill} v${h.version}: ${h.ok ? 'nothing wrong that the free checks can see' : 'needs attention'}. Rules sent: ${h.budget.chars}/${h.budget.max} chars; adopted notes ${h.notes.adopted} (${h.notes.untestedEver} never tested alone); candidates ${h.candidates.total} (${h.candidates.unreviewed} unreviewed); judge calibrated ${h.calibration ? `${h.calibration.days} days ago` : 'never'}; last lab run ${h.lastRun ? `${h.lastRun.days} days ago` : 'never'}.`);
    for (const l of h.lines) log(`- ${l}`);
    if (h.due.length) { log(`\nDue (about $${h.dueCost} in model calls):`); for (const d of h.due) log(`  ${d.what.padEnd(10)} ${d.why}\n             ${d.cmd}${d.cost ? `  (~$${d.cost})` : ''}`); log('Run them all under a cap: node tools/skill-lab.js auto --max-cost 10 --model <m>'); }
    else log('Nothing is due.');
    return;
  }
  if (cmd === 'auto') {
    // the one command: do what is due, in order, until the cap. Nothing promotes or rolls back by itself.
    const cap = flag('max-cost') && flag('max-cost') !== true ? Number(flag('max-cost')) : 10;
    const h = L.health(root, skill, { logRoots: fromLog ? fromLog.split(',') : undefined, model: llm.model || undefined });
    if (!h.due.length) return log('Nothing is due.');
    let spent = 0;
    for (const d of h.due) {
      if (d.what === 'rollback') { log(`Not done by itself: ${d.why}. Look at skill-lab.js regress, then run ${d.cmd} if you agree.`); continue; }
      if (spent + d.cost > cap) { log(`Skipped ${d.what} (~$${d.cost}): would pass the $${cap} cap (spent ~$${spent}).`); continue; }
      log(`\n== ${d.what}: ${d.why}`);
      if (d.what === 'calibrate') log(L.report(await L.test({ root, skill, id: null, llm, extractJson: C.extractJson, only, repeats, self: true, fromLog })));
      else if (d.what === 'retest') { if (!llm.model) { log('retest needs --model <m>; skipped.'); continue; } log('Run: node tools/skill-lab.js retest --model ' + llm.model + ' (not chained here: it decides whether to stamp, and you should read that).'); continue; }
      else if (d.what === 'run') {
        const id = L.clone(root, skill, 'auto');
        const r1 = await L.research({ root, skill, id, topics: flag('topics') && flag('topics') !== true ? String(flag('topics')).split(';') : DEFAULT_TOPICS, llm, extractJson: C.extractJson });
        log(`Research: ${r1.added.length} new note(s) in candidate ${id}.`);
        const r = await L.test({ root, skill, id, llm, extractJson: C.extractJson, only, repeats, fromLog });
        log(L.report(r, L.latestCalibration(root, skill)));
        log(L.gate(r, L.GATE, L.latestCalibration(root, skill)).ok ? `Ready: read the notes, then skill-lab.js approve ${id} and promote ${id}.` : 'Not promoted.');
      }
      spent += d.cost;
    }
    log(`\nDone. About $${spent} spent. Nothing was promoted, stamped or rolled back by itself.`);
    return;
  }
  if (cmd === 'drift') { const d = D.drift(fromLog ? fromLog.split(',')[0] : root, path.join(root, 'skills', skill), flag('model') && flag('model') !== true ? flag('model') : undefined); log(d.seen.length ? `Models that wrote prompts here: ${d.seen.map(m => `${m.model} (${m.prompts}, last ${String(m.last).slice(0, 10)})`).join('; ')}` : 'No prompts in the log yet.'); return log(d.ok ? `All ${d.notes} adopted rules are marked tested on ${d.current}.` : d.message + (d.untested.length ? `\nUntested on it: ${d.untested.join(', ')}` : '')); }
  if (cmd === 'stamp') { const m = args[1] || llm.model; if (!m) throw new Error('Say which model: stamp <model>'); const r = D.stamp(path.join(root, 'skills', skill), m); return log(`Marked ${r.notes.length} adopted note(s) and skill.json as tested on ${r.model}.`); }
  if (cmd === 'retest') {
    // the model changed: measure the judge's noise on it, then test the skill with ALL adopted notes off against
    // the skill with them on. Notes that earn their place as a block get stamped; if they do not, ablate one by one.
    const m = llm.model; if (!m) throw new Error('retest needs --model <the model now in use>, so the result can be stamped on the notes.');
    log(`Calibrating the judge on ${m}…`); log(L.report(await L.test({ root, skill, id: null, llm, extractJson: C.extractJson, only, repeats, self: true, fromLog })));
    const id = L.ablateAll(root, skill);
    log(`Testing ${skill} without any of its adopted notes (candidate ${id})…`);
    const r = await L.test({ root, skill, id, llm, extractJson: C.extractJson, only, repeats, fromLog });
    log(L.report(r, L.latestCalibration(root, skill)));
    const g = L.gate(r, L.GATE, L.latestCalibration(root, skill));
    if (g.ok) return log(`On ${m}, the adopted notes as a block do not make prompts better. Do not stamp. Ablate them one at a time (skill-lab.js ablate <note> --model ${m}) and promote the ones that lose.`);
    const st = D.stamp(path.join(root, 'skills', skill), m);
    return log(`On ${m}, prompts are worse without the adopted notes: they earn their place. Stamped ${st.notes.length} note(s) as tested on ${m}.`);
  }
  if (cmd === 'split') { const r = L.split(root, skill); return log(`Moved ${r.notes.length} rules out of SKILL.md into knowledge/ as adopted notes. ${skill} is now v${r.version}; the old folder is at ${r.backup}. Ablate any of them with: node tools/skill-lab.js ablate <note>`); }
  if (cmd === 'rollback') { const r = L.rollback(root, skill); return log(`Live again: version ${r.live} (from ${r.restoredFrom}). The replaced version is kept at ${r.retiredTo}.`); }
  if (cmd === 'promote') { const r = L.promote({ root, skill, id: args[1], force: args.includes('--force') }); return log(r.promoted ? `Promoted to version ${r.version}. Old version kept at ${r.retiredTo}` : `Not promoted: ${r.reasons.join('; ')}`); }
  if (cmd === 'run') {
    const id = L.clone(root, skill, flag('label', 'research')); log(`Candidate ${id} created (copy of the live skill).`);
    const r = await L.research({ root, skill, id, topics: useTopics, llm, extractJson: C.extractJson }); log(`Research added ${r.added.length} notes${r.skipped.length ? `, skipped ${r.skipped.length} with no source link` : ''}.`);
    if (!L.latestCalibration(root, skill)) { log('No calibration yet: measuring the judge\'s noise first.'); log(L.report(await L.test({ root, skill, id: null, llm, extractJson: C.extractJson, repeats, self: true }))); }
    const t = await L.test({ root, skill, id, llm, extractJson: C.extractJson, repeats }); log(L.report(t, L.latestCalibration(root, skill)));
    return log(`To install it: node tools/skill-lab.js promote ${id}`);
  }
  log('Commands: log | new <name> | run | calibrate | clone | research <id> | test <id> | report <id> | approve <id> | promote <id> [--force] | ablate [note] | split | regress [--min n] | rollback | drift | retest --model <m> | stamp <m> | health | auto [--max-cost n]\nFlags: --skill <name> --repeats <n> --types a,b --from-log [folder[,folder]] --topics "a;b" --model <m> --judge-model <m>');
})().catch(e => { console.error(`Skill lab stopped: ${e.message}`); process.exit(1); });

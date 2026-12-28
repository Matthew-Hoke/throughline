'use strict';
// Talks to Claude through Claude Code's headless mode (`claude -p`), using the
// login Claude Code already has. No API key is read or stored here.
//
// Every call is read-only and slim:
//   --tools Read,Grep,Glob      Claude may look at the project, never change it
//   --permission-mode dontAsk   anything not allowed is refused, not prompted
//   --strict-mcp-config         no MCP servers or connectors are loaded
//   --disable-slash-commands    no skills list
//   --system-prompt ...         a short prompt instead of the full coding one
//   --no-session-persistence    nothing is saved as a resumable session
// Hooks stay on (no --safe-mode / --bare). Measured 2026-11-29: about 4.4K
// tokens of setup per call, against 223K with the defaults.

const { spawn, execFileSync } = require('child_process');
const SK = require('./skills');
const fs = require('fs');

const SYSTEM_BASE = [
  'You help keep a project tracker board accurate. The board maps kinds of work to tasks to releases,',
  'and logs every code change with what changed and why.',
  'Write in plain, concrete words a non-programmer can follow. Name files and line numbers when they help.',
  'Never use personal names: say "owner" or "collaborator".',
];
const SYSTEM = [...SYSTEM_BASE, 'You can read files in the project with Read, Grep and Glob. You cannot change anything.'].join(' ');
// A replay (core/replay.js) gets no tools: the files it may need are quoted in the request.
const SYSTEM_NO_TOOLS = [...SYSTEM_BASE, 'You cannot open or change files: the project files you may need are quoted in the request.'].join(' ');
const READ_TOOLS = 'Read,Grep,Glob';

let cachedPath;
function findCli(custom) {
  if (custom && fs.existsSync(custom)) return custom;
  if (cachedPath !== undefined) return cachedPath;
  try {
    const cmd = process.platform === 'win32' ? 'where' : 'which';
    const out = execFileSync(cmd, ['claude'], { encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] });
    const lines = out.split(/\r?\n/).map(s => s.trim()).filter(Boolean);
    // prefer a real executable over a .cmd shim on Windows
    cachedPath = lines.find(l => /\.exe$/i.test(l)) || lines[0] || null;
  } catch { cachedPath = null; }
  return cachedPath;
}

// ------------------------------------------------------------------ the other engine: Codex
// settings.engine 'codex' sends every call through OpenAI's Codex CLI (`codex exec`) instead of
// `claude -p`, with the login Codex already has. Each call is read-only, like Claude's:
//   --sandbox read-only        Codex may look at the project, never change it
//   --ephemeral                nothing is saved as a resumable session
//   --skip-git-repo-check      a project folder need not be a git repo
//   --json                     events on stdout (token counts, errors)
//   -o <file>                  the answer itself, as plain text
// Codex has no flag for a system prompt, so the short one goes at the top of the request.
// It reports tokens, not dollars: `cost` is undefined for a Codex call.
const engineOf = settings => (settings && settings.engine === 'codex' ? 'codex' : 'claude');

let cachedCodex;
function findCodex(custom) {
  if (custom && fs.existsSync(custom)) return custom;
  if (cachedCodex !== undefined) return cachedCodex;
  const path = require('path');
  try {
    const cmd = process.platform === 'win32' ? 'where' : 'which';
    const out = execFileSync(cmd, ['codex'], { encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] });
    const lines = out.split(/\r?\n/).map(s => s.trim()).filter(Boolean);
    cachedCodex = lines.find(l => /\.exe$/i.test(l)) || null;
    if (!cachedCodex && process.platform === 'win32') {
      // npm puts a .cmd shim on PATH, which Node will not start without a shell: use the program behind it
      const triple = process.arch === 'arm64' ? 'aarch64-pc-windows-msvc' : 'x86_64-pc-windows-msvc';
      const pkg = process.arch === 'arm64' ? 'codex-win32-arm64' : 'codex-win32-x64';
      for (const l of lines) {
        const base = path.join(path.dirname(l), 'node_modules', '@openai', 'codex');
        const exe = [path.join(base, 'node_modules', '@openai', pkg), path.join(base, '..', pkg), base]
          .map(d => path.join(d, 'vendor', triple, 'bin', 'codex.exe')).find(f => fs.existsSync(f));
        if (exe) { cachedCodex = exe; break; }
      }
    } else if (!cachedCodex) cachedCodex = lines[0] || null;
  } catch { cachedCodex = null; }
  return cachedCodex;
}

function codexArgs({ settings = {}, cwd, outFile } = {}) {
  const args = ['exec', '--sandbox', 'read-only', '--ephemeral', '--skip-git-repo-check', '--json'];
  if (cwd) args.push('-C', cwd);
  if (outFile) args.push('-o', outFile);
  if (settings.codexModel) args.push('-m', settings.codexModel);
  return args;
}

// What `codex exec --json` printed: one JSON event per line. Read loosely, since the event names have
// changed between Codex versions: any agent message is a candidate answer, any error is kept.
function readCodexEvents(out) {
  const r = { text: '', error: '', usage: undefined, model: '' };
  for (const line of String(out).split(/\r?\n/)) {
    if (!line.trim().startsWith('{')) continue;
    let e;
    try { e = JSON.parse(line); } catch { continue; }
    const item = e.item || e.msg || {};
    const type = String(e.type || item.type || '');
    if (/agent_message/.test(String(item.type || '')) && /completed|^agent_message$/.test(type)) r.text = String(item.text || item.message || r.text);
    if (e.usage || item.usage) r.usage = e.usage || item.usage;
    if (e.model || item.model) r.model = String(e.model || item.model);
    if (/error|failed/.test(type)) r.error = String((e.error && (e.error.message || e.error)) || e.message || item.message || r.error || 'Codex returned an error');
  }
  return r;
}

function runCodex({ cwd, prompt, settings = {}, timeoutMs = 240000, tools, system = SYSTEM }) {
  const st = status(settings);
  if (!st.available) return Promise.reject(new Error(st.reason));
  const os = require('os'), path = require('path');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'throughline-codex-'));
  const outFile = path.join(dir, 'answer.txt');
  const tidy = () => { try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* temp folder */ } };
  // Codex words its own tools differently, so the Claude tool names come out of the short prompt
  const sys = String(tools === '' ? SYSTEM_NO_TOOLS : system).replace('with Read, Grep and Glob', 'with your read-only tools');
  const t0 = Date.now();
  return new Promise((resolve, reject) => {
    let child;
    try { child = spawn(st.cli, codexArgs({ settings, cwd, outFile }), { cwd, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] }); } catch (e) { tidy(); return reject(e); }
    let out = '', err = '';
    const timer = setTimeout(() => { child.kill(); tidy(); reject(new Error('Codex took too long and was stopped.')); }, timeoutMs);
    child.stdout.on('data', d => { out += d; });
    child.stderr.on('data', d => { err += d; });
    child.on('error', e => { clearTimeout(timer); tidy(); reject(e); });
    child.on('close', code => {
      clearTimeout(timer);
      const ev = readCodexEvents(out);
      let text = '';
      try { text = fs.readFileSync(outFile, 'utf8'); } catch { /* no answer file: use the events */ }
      tidy();
      text = (text.trim() ? text : ev.text) || '';
      if (code !== 0 || !text.trim()) return reject(new Error((ev.error || err || out || `codex exited with ${code}`).trim().slice(0, 800)));
      resolve({ text, cost: undefined, ms: Date.now() - t0, usage: ev.usage, model: ev.model || settings.codexModel || 'codex-default' });
    });
    child.stdin.on('error', () => {});
    child.stdin.end(`${sys}\n\n${prompt}`);
  });
}

function status(settings = {}) {
  if (settings.mode === 'off') return { available: false, mode: 'off', reason: 'Turned off in settings.' };
  if (engineOf(settings) === 'codex') {
    const cx = findCodex(settings.codexPath);
    return cx
      ? { available: true, mode: 'cli', engine: 'codex', cli: cx }
      : { available: false, mode: 'cli', engine: 'codex', reason: 'Codex (codex) was not found on PATH.' };
  }
  const cli = findCli(settings.cliPath);
  return cli
    ? { available: true, mode: 'cli', engine: 'claude', cli }
    : { available: false, mode: 'cli', engine: 'claude', reason: 'Claude Code (claude) was not found on PATH.' };
}

// The arguments every call gets. `tools: ''` turns tools off (a replay); `system` replaces the short prompt.
function cliArgs({ settings = {}, effort, tools = READ_TOOLS, system = SYSTEM } = {}) {
  const args = [
    '-p', '--output-format', 'json', '--no-session-persistence',
    '--tools', tools, '--permission-mode', 'dontAsk',
    '--strict-mcp-config', '--disable-slash-commands',
    '--system-prompt', system,
  ];
  if (settings.model) args.push('--model', settings.model);
  if (effort) args.push('--effort', effort);
  return args;
}

function run({ cwd, prompt, settings = {}, timeoutMs = 240000, effort, tools, system }) {
  if (engineOf(settings) === 'codex' && settings.mode !== 'off') return runCodex({ cwd, prompt, settings, timeoutMs, tools, system });
  const st = status(settings);
  if (!st.available) return Promise.reject(new Error(st.reason));
  const args = cliArgs({ settings, effort, tools, system });
  return new Promise((resolve, reject) => {
    const child = spawn(st.cli, args, { cwd, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    let out = '', err = '';
    const timer = setTimeout(() => { child.kill(); reject(new Error('Claude took too long and was stopped.')); }, timeoutMs);
    child.stdout.on('data', d => { out += d; });
    child.stderr.on('data', d => { err += d; });
    child.on('error', e => { clearTimeout(timer); reject(e); });
    child.on('close', code => {
      clearTimeout(timer);
      let j;
      try { j = JSON.parse(out); } catch {
        return reject(new Error((err || out || `claude exited with ${code}`).trim().slice(0, 800)));
      }
      if (j.is_error) return reject(new Error(String(j.result || j.subtype || 'Claude returned an error').slice(0, 800)));
      // which model really answered: claude -p reports it under modelUsage (newer CLIs); else what settings asked for
      const models = Object.keys(j.modelUsage || {});
      resolve({ text: String(j.result || ''), cost: j.total_cost_usd, ms: j.duration_ms, usage: j.usage, model: models[0] || settings.model || 'default' });
    });
    child.stdin.end(prompt);
  });
}

// Pull the first JSON object out of a reply that may have prose around it.
function extractJson(text) {
  const fence = /```(?:json)?\s*([\s\S]*?)```/.exec(text);
  const body = fence ? fence[1] : text;
  const start = body.indexOf('{');
  if (start < 0) throw new Error('Claude did not return JSON.');
  let depth = 0, inStr = false, esc = false;
  for (let i = start; i < body.length; i++) {
    const c = body[i];
    if (inStr) { if (esc) esc = false; else if (c === '\\') esc = true; else if (c === '"') inStr = false; continue; }
    if (c === '"') inStr = true;
    else if (c === '{') depth++;
    else if (c === '}' && --depth === 0) return JSON.parse(body.slice(start, i + 1));
  }
  throw new Error('Claude returned incomplete JSON.');
}

const clip = (s, n) => (s.length > n ? `${s.slice(0, n)}\n[... ${s.length - n} more characters cut for length ...]` : s);

function planContext(plan) {
  const cats = Object.fromEntries(plan.categories.map(c => [c.id, c.name]));
  const P = require('./plan');
  const tasks = plan.tasks.map(t => `${t.id} [${t.status}] (${cats[t.cat] || t.cat}, ${P.span(plan, t)}, feeds ${t.feeds}) ${t.name}${t.detail ? ` — ${t.detail}` : ''}`).join('\n');
  const recent = plan.changes.slice(0, 6).map(c => `${c.id} ${c.date}: ${c.title}`).join('\n');
  const steps = plan.steps.length ? `
${plan.unit.toUpperCase()}S (start/end numbers): ${plan.steps.map((s, i) => `${i + 1} = ${s.short} ${s.name}`).join('; ')}` : '';
  return `PLAN: ${plan.title} — ${P.where(plan)} (${plan.dayState}).${steps}\nLatest: ${plan.latest}\n\nTASKS:\n${tasks || '(none yet)'}\n\nRECENT CHANGES:\n${recent || '(none yet)'}`;
}

async function draftChange({ cwd, plan, patch, settings, hint = '' }) {
  const prompt = `${planContext(plan)}

Write a change note for the tracker from the diff below.
Reply with only a JSON object, no other text:
{"title": "...", "summary": "...", "what": "...", "why": "...", "tasks": ["TASK-ID", ...]}
- title: under 70 characters, plain words, says what was done.
- summary: one sentence.
- what: what changed, concretely: behaviour, files, numbers. 2-6 sentences.
- why: the reason, tied to the plan's tasks or goal. If you have to infer it, start with "Likely:".
- tasks: ids of the tasks this change moves forward (may be empty).
${hint ? `Owner's note about this change: ${hint}\n` : ''}
DIFF:
${clip(patch, 120000)}`;
  const r = await run({ cwd, prompt, settings });
  const j = extractJson(r.text);
  const ids = new Set(plan.tasks.map(t => t.id));
  return {
    title: String(j.title || '').slice(0, 120), summary: String(j.summary || ''),
    what: String(j.what || ''), why: String(j.why || ''),
    tasks: (Array.isArray(j.tasks) ? j.tasks : []).map(String).filter(id => ids.has(id)),
    cost: r.cost,
  };
}

async function ask({ cwd, plan, question, change, patch, task, settings, history = [] }) {
  let focus = '';
  // earlier questions in this session about the same thing, so a follow-up makes sense
  if (history.length) focus += `\nEARLIER IN THIS CHAT:\n${history.map(h => `Q: ${clip(String(h.q), 400)}\nA: ${clip(String(h.a), 900)}`).join('\n')}`;
  if (task) focus += `\nTASK IN QUESTION: ${task.id} ${task.name} [${task.status}] — ${task.detail} Done when: ${task.doneWhen}`;
  if (change) focus += `\nCHANGE IN QUESTION: ${change.id} ${change.date} — ${change.title}\nWhat: ${change.what}\nWhy: ${change.why}\nFiles: ${change.files.map(f => `${f.path} (+${f.added} -${f.removed}${f.ranges ? `, ${f.ranges}` : ''})`).join('; ')}`;
  if (patch) focus += `\nDIFF:\n${clip(patch, 80000)}`;
  const prompt = `${planContext(plan)}\n${focus}\n\nQUESTION: ${question}\n\nAnswer in plain words, briefly. You may read project files to check.`;
  const r = await run({ cwd, prompt, settings });
  return { answer: r.text.trim(), cost: r.cost };
}

async function proposeTasks({ cwd, plan, goal, settings }) {
  const cats = plan.categories.map(c => `${c.id} = ${c.name} (${c.blurb})`).join('\n');
  const ms = plan.milestones.map(m => `${m.id} = ${m.name} (${m.when})`).join('\n');
  const prompt = `${planContext(plan)}

KINDS OF WORK:
${cats}

RELEASES:
${ms || '(none)'}

The owner wants to plan this: ${goal}

Propose tasks that get there, fitting the existing plan and ${plan.steps.length ? `${plan.unit.toLowerCase()}s` : 'days'} 1-${plan.days} (start/end are those numbers). Look at the project files if it helps.
Reply with only a JSON object, no other text:
{"tasks": [{"cat": "<kind id>", "name": "...", "short": "<1-2 words for the timeline>", "start": <day>, "end": <day>, "feeds": "<release id>", "detail": "...", "doneWhen": "..."}], "note": "<one sentence on the approach>"}`;
  const r = await run({ cwd, prompt, settings });
  const j = extractJson(r.text);
  const catIds = new Set(plan.categories.map(c => c.id));
  const msIds = new Set(plan.milestones.map(m => m.id));
  const tasks = (Array.isArray(j.tasks) ? j.tasks : []).slice(0, 30).map(t => ({
    cat: catIds.has(t.cat) ? t.cat : plan.categories[0].id,
    name: String(t.name || '').slice(0, 120), short: String(t.short || '').slice(0, 24),
    start: Math.max(1, Math.min(plan.days, Math.round(+t.start) || plan.today)),
    end: Math.max(1, Math.min(plan.days, Math.round(+t.end) || Math.round(+t.start) || plan.today)),
    feeds: msIds.has(t.feeds) ? t.feeds : (plan.milestones[0] ? plan.milestones[0].id : ''),
    detail: String(t.detail || ''), doneWhen: String(t.doneWhen || ''), status: 'todo',
  })).filter(t => t.name);
  for (const t of tasks) if (t.end < t.start) t.end = t.start;
  return { tasks, note: String(j.note || ''), cost: r.cost };
}

async function estimateTasks({ cwd, plan, tasks, settings }) {
  const P = require('./plan');
  const cats = Object.fromEntries(plan.categories.map(c => [c.id, c.name]));
  const list = tasks.map(t => [
    `${t.id} [${t.status}] (${cats[t.cat] || t.cat}, ${P.span(plan, t)}) ${t.name}`,
    t.detail ? ` — ${t.detail}` : '',
    t.doneWhen ? ` Done when: ${t.doneWhen}` : '',
  ].join('')).join('\n');
  const prompt = [
    planContext(plan), '',
    'Estimate the size of each task below, so the board can draw it to scale and say how much work is left.',
    'For each task give:',
    '- lines: lines of code or content it adds, changes or deletes in the project (for a finished task: about how many it changed)',
    '- hours: focused working time to do it, including checking it works (for a finished task: about how long it took)',
    '- note: under 12 words on what drives the size',
    'You may look at the project files (Glob, Grep, Read) to judge sizes, but read only what you need.',
    '', 'TASKS:', list, '',
    'Reply with only a JSON object, no other text:',
    '{"estimates": [{"id": "TASK-ID", "lines": <integer>, "hours": <number>, "note": "..."}]}',
  ].join('\n');
  const r = await run({ cwd, prompt, settings, timeoutMs: 480000 });
  const j = extractJson(r.text);
  const ids = new Set(tasks.map(t => t.id));
  const estimates = (Array.isArray(j.estimates) ? j.estimates : [])
    .filter(e => e && ids.has(String(e.id)))
    .map(e => ({ id: String(e.id), lines: Math.max(0, Math.round(+e.lines || 0)), hours: Math.max(0, Math.round((+e.hours || 0) * 10) / 10), note: String(e.note || '').slice(0, 200) }));
  return { estimates, cost: r.cost };
}

// ------------------------------------------------------------------ steps inside a task
// What a good step prompt holds. Shared by the breakdown and the rewrite so
// every prompt on the board is built the same way.
const PROMPT_RULES = [
  'Write each prompt to a coding agent that has not seen this conversation or the board. It must stand on its own:',
  '1. The goal of the step in one sentence, with the reason: how it serves the parent task. If the listed changes turn out to be wrong for the goal, the agent serves the goal.',
  '2. The context it needs: what earlier steps leave behind, the exact place to work, and the project rules you found (for example in CLAUDE.md, HANDOFF.md or README). Point to a place by name (a function, a heading or a quoted line of text). No line numbers in the prompt: other work moves them; they go in the anchors.',
  '3. The changes to make, as a short numbered list of concrete actions. Say what to do; where something must be avoided, say what to do in its place.',
  '4. The limits: what must not change, and anything about this project (its tools, versions or conventions) that rules out an approach the agent would otherwise reach for. Give the reason for each limit in a few words, so the agent can apply it to a case you did not foresee.',
  '5. A check that proves the result, not only that nothing broke. Name what to run or open and what must be seen. Showing that it still builds, loads or opens is not enough on its own. If nothing exists yet that can prove it, the prompt says to make that check, or names the step that makes it. The check measures the thing the owner cares about, so the right fix can pass it; if it uses a stand-in number, say what the number stands for. If it runs something another task owns, say who fixes that when it fails.',
  '6. Every decision it shares with other steps, written out in full: any name, format, value or limit that more than one step uses is decided once, here in the breakdown, and repeated word for word in each prompt that uses it. The agent must never need to read another step.',
  '7. What could go wrong in the place it works, from what you read there: cases the plain description of the step would miss. Give each one with what to do about it. If you found none, leave this out; do not invent any.',
  '8. Facts by their source, not their value. Anything that can change before the step runs (a count, a size, a list, a claim that nothing has changed) is given as where to read it when the step runs. Where a value must be quoted, add "as of writing; check it first".',
  '9. What to do when the answer is no. Where the step depends on an approval, a result or something being there, say what the agent does if it is not: usually change nothing and report.',
  '10. A step that sets a limit or a pass mark first measures something known to be good, reports what it sees, and only then sets the limit, close enough to that value to catch a real slip.',
  '11. A step that produces values for a person to approve tries them first, in a copy if the real files are off limits, and brings measured before-and-after numbers. Where one change alters how the others score, it applies one group, measures, then the next.',
  'Leave out what the board adds to every prompt by itself: what to do when something outside the step blocks its check, and the closing report.',
  'Be specific: a name, a number or a place instead of a general word wherever you know it. Plain words, 120-380 words. No greetings, no "you are an expert".',
].join('\n');

// How these rules came about: reviews written by the agents that received the
// prompts (Throughline/reviews), plus Anthropic's guidance for prompting
// Claude: give the reason behind an instruction, say what to do instead of
// what not to do, and give the agent a way to verify its own work. Keep them
// general. A rule belongs here only if it holds for any kind of task (code,
// art, sound, writing); nothing about one project or one subject goes in.

// A plan is two kinds of step: those whose content is known now, and those
// that fix, tune or apply what an earlier step finds. The second kind is held
// back and written when its result exists (the largest loss in the reviews
// was fix steps written on a guess that a measuring step then disproved).
// Finished work is not planned again: not as a task, not as a step.
// The rules every step prompt follows. The step-prompter skill (skills/step-prompter: SKILL.md plus
// its adopted notes, improved through tools/skill-lab.js) when it is there; PROMPT_RULES above only if
// it is missing or broken. The board adds the fact check, what to do when blocked and the closing
// report to every prompt itself (subtasks.js STANDING), so the prompt leaves those out.
const BOARD_NOTE = 'The board adds to every prompt by itself: an opening line telling the agent to check what the prompt says about the files before changing anything, what to do when something outside the step blocks its check, and the closing report (done-when met or not, what was done beyond the prompt, what in the prompt was wrong). Leave those out of the prompt.';
function promptSource() {
  // skills/active.json may point at a copy (step-prompter-experimental); a broken copy falls back to the skill.
  const s = SK.load(SK.active('step-prompter')) || SK.load('step-prompter');
  if (s) return { skill: s.name, skillVersion: s.version, wired: true, text: s.text };
  let v = '0';
  try { v = require('../package.json').version; } catch { /* unknown */ }
  return { skill: 'prompt-rules', skillVersion: v, wired: false, text: PROMPT_RULES };
}
// The same, for one named skill folder (a replay or the tuning loop compares copies). null when it is
// missing or broken: a replay must not quietly fall back to other rules.
function sourceFor(dir) {
  const s = SK.load(require('path').basename(dir), require('path').dirname(dir));
  return s ? { skill: s.name, skillVersion: s.version, wired: true, text: s.text } : null;
}
// The owner's standing preferences for this project (core/promptedits.js preferenceLines): requests they
// made under "Changes you want" on two or more different steps, in their own words.
function prefsBlock(prefs) {
  const list = (prefs || []).map(p => String(p).trim()).filter(Boolean).slice(0, 8);
  return list.length ? `\nTHE OWNER'S STANDING PREFERENCES FOR THIS PROJECT (each asked for again and again under "Changes you want"; build them into every prompt from the start, unless one cannot apply to a step):\n${list.map(p => `- ${p}`).join('\n')}` : '';
}
function promptRules(s = promptSource()) {
  return s.wired ? `HOW TO WRITE EACH STEP'S PROMPT (Throughline skill ${s.skill} v${s.skillVersion}):\n${s.text}\n\n${BOARD_NOTE}` : s.text;
}

const DONE_RULE = 'Plan only what is left. Before you write a step, check the files: where part of this work already exists and works, do not make a step for it and do not ask for it to be redone; say in the note what you found already done. A step may only touch finished work when the owner asked for exactly that.';
const HOLD_RULE = '- waitsOn: the 1-based numbers of steps in your list whose RESULT decides what this step does: it fixes, tunes or applies what they measure, find, or get approved. Do not guess that result to fill the step in. For such a step, prompt is one sentence saying what it will do once the result is in, with checks [] and anchors []; the board holds it back and its full prompt is written when the result exists. [] for every step whose content is known now, which should be most of them';

function helpersText(helpers) {
  if (!helpers) return '(none listed)';
  const row = (k, x) => `${k} ${x.name}${x.about ? ` — ${x.about.slice(0, 140)}` : ''}`;
  return [...helpers.agents.map(a => row('agent', a)), ...helpers.skills.map(x => row('skill', x))].join('\n') || '(none listed)';
}

function taskText(plan, task, changes) {
  const P = require('./plan');
  const cat = (plan.categories.find(c => c.id === task.cat) || {}).name || task.cat;
  const notes = changes.filter(c => c.tasks.includes(task.id)).slice(0, 8)
    .map(c => `- ${c.id} ${c.date}: ${c.title}${c.files.length ? ` (files: ${c.files.slice(0, 8).map(f => f.path).join(', ')})` : ''}`).join('\n');
  return [
    `TASK: ${task.id} [${task.status}] (${cat}, ${P.span(plan, task)}) ${task.name}`,
    task.detail ? `Detail: ${task.detail}` : '',
    task.doneWhen ? `Done when: ${task.doneWhen}` : '',
    task.estimate && task.estimate.lines !== undefined ? `Estimate: about ${task.estimate.lines} lines${task.estimate.hours !== undefined ? `, ${task.estimate.hours} h` : ''}` : '',
    notes ? `Change notes already logged for it:\n${notes}` : '',
  ].filter(Boolean).join('\n');
}

const stepLine = (s, i) => `${s.id} [${s.status}] step ${i + 1}: ${s.name}${s.files.length ? ` (files: ${s.files.join(', ')})` : ''}`;

function cleanStep(j) {
  const num = v => (v !== null && v !== '' && Number.isFinite(+v) ? Math.max(0, Math.round(+v)) : undefined);
  return {
    name: String(j.name || '').slice(0, 140),
    after: Array.isArray(j.after) ? j.after.map(a => (typeof a === 'number' ? a : String(a))) : undefined,
    files: (Array.isArray(j.files) ? j.files : []).map(String).filter(f => f && !/^[a-z]:|^[\\/]|\.\./i.test(f)).slice(0, 24),
    lang: String(j.lang || '').slice(0, 40),
    added: num(j.added), removed: num(j.removed),
    agent: String(j.agent || '').slice(0, 80), skill: String(j.skill || '').slice(0, 80),
    prompt: String(j.prompt || ''),
    checks: (Array.isArray(j.checks) ? j.checks : []).map(String).filter(Boolean).slice(0, 10),
    verify: j.verify ? String(j.verify).slice(0, 300).trim() : undefined,
    anchors: (Array.isArray(j.anchors) ? j.anchors : []).filter(a => a && typeof a === 'object').map(a => ({ file: String(a.file || ''), line: +a.line, end: +a.end || +a.line, why: String(a.why || '') })),
    waitsOn: Array.isArray(j.waitsOn) ? j.waitsOn.filter(a => Number.isFinite(+a) && +a >= 1).map(a => Math.round(+a)).slice(0, 6) : [],
  };
}

// Only names that were offered may be kept.
function onlyKnown(step, helpers) {
  if (!helpers) return step;
  const a = new Set(helpers.agents.map(x => x.name)), k = new Set(helpers.skills.map(x => x.name));
  if (step.agent && !a.has(step.agent)) step.agent = '';
  if (step.skill && !k.has(step.skill)) step.skill = '';
  return step;
}

// What earlier prompts on this project got wrong, from the result log (core/results.js lessons()).
function lessonsBlock(lessons) {
  const list = (lessons || []).map(l => String(l).trim()).filter(Boolean).slice(0, 5);
  return list.length ? `\nWHAT EARLIER PROMPTS ON THIS PROJECT GOT WRONG (from the result log, newest first). Before you write each step, look for the same kind of thing in the files it touches:\n${list.map(l => `- ${l}`).join('\n')}` : '';
}

// How the writer finds the code: with tools on the board, from quoted files in a replay (core/replay.js).
const LOOK_TOOLS = 'First look at the project files (Glob, Grep, Read) to find where the work goes. Read only what you need: at most about 15 files, and only the parts that matter (Grep for names, then Read a range of lines, not whole files). For a big task, plan from what you found rather than reading everything.';
const LOOK_QUOTED = 'You cannot open files here. The project files this task\'s steps named are quoted under PROJECT FILES above (a long file is cut in the middle, and the cut is marked). Find where the work goes from them. Where a step depends on a file that is not quoted, or on a part that was cut, its prompt names that file and says what the agent must check there before changing anything; do not guess what it holds.';

// The request a breakdown sends. `files`: a PROJECT FILES block put in place of repo access (a replay);
// without it the writer reads the repo with tools. `source`: which rules to send (default: the board's).
function breakdownRequest({ plan, task, goal = '', helpers, improve = false, prefs = [], lessons = [], source, files }) {
  const kept = (task.subtasks || []).filter(s => s.status === 'done');
  return [
    ...(files ? [files, ''] : []),
    planContext(plan), '',
    taskText(plan, task, plan.changes),
    kept.length ? `\nSTEPS ALREADY DONE (they stay; plan only what is left):\n${kept.map(stepLine).join('\n')}` : '',
    improve ? `\nTHIS TASK IS FINISHED. The owner asks for it to be improved.${goal ? '' : ' Nothing specific was named: find what is weakest against its "done when" and the code as it is now.'}` : '',
    goal ? `\n${improve ? 'WHAT THE OWNER WANTS IMPROVED' : 'WHAT THE OWNER WANTS FROM THIS TASK'}:\n${goal}` : '',
    '', 'AGENTS AND SKILLS A STEP MAY NAME:', helpersText(helpers), '',
    improve
      ? 'Plan only the improvement: 2-8 small steps, in the order they should be done, so each one can be handed to a coding agent as one prompt and checked on its own. Do not re-plan or repeat the work that is finished. One step is one focused change: about 10-80 lines in one or two files, or one check or one decision. Steps that do not depend on each other can run side by side (after: the same earlier step).'
      : 'Break this task into 6-12 small steps, in the order they should be done, so each one can be handed to a coding agent as one prompt and checked on its own. One step is one focused change: about 10-80 lines in one or two files, or one check or one decision. Split anything bigger. Small steps with sharp prompts give a better result than one big prompt. Steps that do not depend on each other can run side by side (after: the same earlier step).',
    'Do not make separate steps that each re-read the same file to add one more small thing: make one step with a check for each item. The last step closes the task: it restates the task\'s "done when", checks it, and says what happens to anything left over.',
    DONE_RULE,
    files ? LOOK_QUOTED : LOOK_TOOLS,
    '', 'For each step give:',
    '- name: under 60 characters, starting with a verb',
    '- after: the steps that must be finished first, as 1-based numbers in your list' + (kept.length ? ` or ids of steps already done (${kept.map(s => s.id).join(', ')})` : '') + '; [] if it can start at once',
    '- files: repo-relative paths it creates or changes (real paths you checked, or new ones)',
    '- lang: its main language, for example "C#", "JavaScript", "Python", "Markdown"',
    '- added, removed: about how many lines it adds and deletes. Count everything it writes: handling of inputs, failure messages and wiring into reports, not only the feature itself',
    '- agent: one agent name from the list when one fits better than the main session, else ""',
    '- skill: one skill name from the list when one helps, else ""',
    '- prompt: the full prompt that executes this step, 120 to 400 words. Name functions, headings and ids in it; do not write line numbers in it (they go in anchors, where the board keeps them current)',
    '- checks: 1-4 short, testable statements that say the step is done. At least one names what to run or open and the result to expect; "it still builds" alone is not a check',
    '- verify: one shell command, run from the repo root, that exits 0 only when the done-when is met (one test file, a build, a grep for the new line). The board runs it itself and records the result; it is the one result nobody writes by hand. "" when no command can tell (a visual change, a judgement call)',
    '- anchors: up to 4 exact places in the code where the change goes, from lines you read: {"file": "repo-relative path", "line": <first line>, "end": <last line>, "why": "under 12 words"}. For a new file, anchor the place that will call it.',
    HOLD_RULE,
    '', promptRules(source), prefsBlock(prefs), lessonsBlock(lessons), '',
    'Reply with only a JSON object, no other text:',
    '{"steps": [{"name": "...", "after": [1], "files": ["..."], "lang": "...", "added": 0, "removed": 0, "agent": "", "skill": "", "prompt": "...", "checks": ["..."], "verify": "", "anchors": [{"file": "...", "line": 1, "end": 1, "why": "..."}], "waitsOn": []}], "note": "<one sentence on the approach>"}',
  ].join('\n');
}

// A breakdown reply made into steps the board can trust.
function parseBreakdown(text, helpers) {
  const j = extractJson(text);
  const steps = (Array.isArray(j.steps) ? j.steps : []).map(cleanStep).map(s => onlyKnown(s, helpers)).filter(s => s.name);
  if (!steps.length) throw new Error('Claude did not return any steps.');
  return { steps, note: String(j.note || '').slice(0, 600) };
}

async function breakdownTask({ cwd, plan, task, goal = '', helpers, settings, improve = false, prefs = [], lessons = [] }) {
  const prompt = breakdownRequest({ plan, task, goal, helpers, improve, prefs, lessons });
  // big tasks read more: 15 minutes before giving up (10 cut off a network task)
  const r = await run({ cwd, prompt, settings, timeoutMs: 900000 });
  return { ...parseBreakdown(r.text, helpers), cost: r.cost, model: r.model };
}

async function refineStep({ cwd, plan, task, step, helpers, settings, prefs = [] }) {
  const list = task.subtasks || [];
  const pending = step.requests.filter(q => !q.applied);
  const told = list.filter(x => x.id !== step.id && x.result && x.result.text);
  const prompt = [
    planContext(plan), '',
    taskText(plan, task, plan.changes), '',
    'ALL STEPS OF THIS TASK, IN ORDER:', list.map(stepLine).join('\n'), '',
    told.length ? `WHAT THE STEPS ALREADY RUN REPORTED:\n${told.map(x => `- ${x.id} ${x.name}: ${x.result.text}${x.result.met === false ? ' (its "done when" was NOT met)' : ''}`).join('\n')}\n` : '',
    step.held ? `THIS STEP WAS HELD BACK: what it does depends on the result of ${(step.waitsOn || []).join(', ')}. The line under "Current prompt" only says what was expected. Write its full prompt, checks and anchors now, from what those steps reported and from the files as they are now. If the result shows the expected change is wrong or not needed, write the step the result calls for and say so in the note.\n` : '',
    `STEP TO REWRITE: ${step.id} ${step.name}`,
    `Files: ${step.files.join(', ') || '(none listed)'} · language: ${step.lang || '?'} · agent: ${step.agent || 'main session'} · skill: ${step.skill || 'none'}${step.est ? ` · about +${step.est.added} -${step.est.removed} lines` : ''}`,
    'Current prompt:', '"""', step.prompt || '(none yet)', '"""',
    step.checks.length ? `Current checks:\n${step.checks.map(c => `- ${c}`).join('\n')}` : '',
    '', 'THE OWNER WANTS THESE CHANGES MADE TO THIS STEP:', pending.map(q => `- ${q.text}`).join('\n') || (step.held ? '- (none: write the prompt from the result)' : '- (none: make the prompt sharper and check it against the code)'),
    '', 'AGENTS AND SKILLS A STEP MAY NAME:', helpersText(helpers), '',
    'Rewrite this step so it carries out what the owner asked. Keep everything in the current prompt that still holds and change what the request changes. Look at the project files when it helps you get details right. If the request changes the files, size, language, agent or skill, update those too.',
    '', promptRules(), prefsBlock(prefs), '',
    'Reply with only a JSON object, no other text:',
    '{"name": "...", "files": ["..."], "lang": "...", "added": 0, "removed": 0, "agent": "", "skill": "", "prompt": "...", "checks": ["..."], "verify": "", "anchors": [{"file": "repo-relative path", "line": 1, "end": 1, "why": "under 12 words"}], "note": "<one sentence: what you changed and why>"}',
  ].join('\n');
  const r = await run({ cwd, prompt, settings, timeoutMs: 480000 });
  const j = extractJson(r.text);
  const out = onlyKnown(cleanStep(j), helpers);
  if (!out.prompt) throw new Error('Claude did not return a prompt.');
  return { ...out, note: String(j.note || '').slice(0, 400), cost: r.cost, model: r.model };
}

// ------------------------------------------------------------------ a whole plan from the project
// When a folder has no plan: Claude reads the project and lays out the work
// from where it stands now to the owner's end goal, inside the timeframe.
const PLAN_COLORS = ['#7B61FF', '#1FE0C4', '#FF5C7A', '#FFB020', '#B6F23D', '#E66DFF', '#FF8F3D'];

async function makePlan({ cwd, goal, days, unit = 'Day', notes = '', facts = '', helpers, settings, today }) {
  const span = unit === 'Week' ? `${days} weeks (numbered 1-${days}; week 1 starts ${today})` : `${days} days (numbered 1-${days}; day 1 is ${today})`;
  const prompt = [
    'Set up a project plan board for the project in this folder.',
    '', `END GOAL: ${goal}`, `TIMEFRAME: ${span}`,
    notes ? `OWNER'S NOTES: ${notes}` : '',
    facts ? `\nWHAT THE BOARD ALREADY KNOWS ABOUT THE FOLDER:\n${facts}` : '',
    helpers ? `\nAGENTS AND SKILLS AVAILABLE:\n${helpersText(helpers)}` : '',
    '',
    'First analyse the project with Glob, Grep and Read: what it is, how it is built (languages, main folders, entry points), what already works, what is half done (TODOs, plans, handoff or readme files), and what stands between it and the end goal. Read only what you need.',
    'Then plan the work that is left, from today to the end goal, inside the timeframe:',
    '- categories: 3-6 kinds of work that fit this project (id: short lowercase, name, blurb under 12 words)',
    '- milestones: 1-4 releases or checkpoints; the last one is the end goal on the last ' + unit.toLowerCase() + ' (id, name, when in plain words with a date, day = its ' + unit.toLowerCase() + ' number, gate = true if work stops until it passes)',
    '- tasks: 10-36 tasks covering everything left, and only what is left: check the files first, and make no task for a part of the project that is already finished and working (name those parts in the note instead). Each: cat, name (starts with a verb, under 60 characters), short (1-2 words), start and end (' + unit.toLowerCase() + ' numbers, realistic for one person working with Claude Code, and in a sensible order), feeds (milestone id), detail (what and where in the code, 1-2 sentences naming real files), doneWhen (a check anyone can run), estimate {lines, hours}, after (1-based numbers of tasks in your list that must finish first, or [])',
    '- also 2-6 tasks with status "done" on ' + unit.toLowerCase() + ' 1 for important work that is clearly finished already, so the board shows where the project stands',
    '- latest: 2-3 sentences on where the project stands today',
    '- waiting: 0-4 questions or choices only the owner can settle',
    '- decisions: 2-5 assumptions the plan rests on {label, value, note}',
    '- analysis: a table of the project as it is: one row per main part {part, where (folders or files), state (works, half done, missing), note}',
    'Keep the load even: no more than about ' + (unit === 'Week' ? '25' : '6') + ' hours of estimated work per ' + unit.toLowerCase() + '.',
    '', 'Reply with only a JSON object, no other text:',
    '{"title": "...", "tag": "...", "lede": "<one sentence: the goal and how the plan gets there>", "categories": [{"id": "...", "name": "...", "blurb": "..."}], "milestones": [{"id": "...", "name": "...", "when": "...", "day": 1, "gate": false}], "tasks": [{"cat": "...", "name": "...", "short": "...", "start": 1, "end": 1, "feeds": "...", "detail": "...", "doneWhen": "...", "status": "todo", "estimate": {"lines": 0, "hours": 0}, "after": []}], "latest": "...", "waiting": ["..."], "decisions": [{"label": "...", "value": "...", "note": "..."}], "analysis": [{"part": "...", "where": "...", "state": "...", "note": "..."}]}',
  ].filter(x => x !== '').join('\n');
  const r = await run({ cwd, prompt, settings, timeoutMs: 900000 });
  const j = extractJson(r.text);
  return { plan: shapePlan(j, { goal, days, unit, today }), cost: r.cost };
}

// Claude's answer, made into a plan the board can trust.
function shapePlan(j, { goal, days, unit, today }) {
  const S = v => (v == null ? '' : String(v));
  const N = (v, lo, hi, d) => { const n = Math.round(+v); return Number.isFinite(n) ? Math.max(lo, Math.min(hi, n)) : d; };
  const slug = (v, d) => S(v).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 20) || d;
  const cats = [];
  for (const c of Array.isArray(j.categories) ? j.categories.slice(0, 7) : []) {
    const id = slug(c.id || c.name, `work${cats.length + 1}`);
    if (cats.some(x => x.id === id)) continue;
    cats.push({ id, name: S(c.name || id).slice(0, 40), blurb: S(c.blurb).slice(0, 120), color: PLAN_COLORS[cats.length % PLAN_COLORS.length] });
  }
  if (!cats.length) cats.push({ id: 'build', name: 'Build', blurb: 'The work to reach the goal', color: PLAN_COLORS[0] });
  const ms = [];
  for (const m of Array.isArray(j.milestones) ? j.milestones.slice(0, 5) : []) {
    const id = slug(m.id || m.name, `m${ms.length + 1}`);
    if (ms.some(x => x.id === id)) continue;
    ms.push({ id, name: S(m.name || id).slice(0, 60), when: S(m.when).slice(0, 80), day: N(m.day, 1, days, days), gate: !!m.gate });
  }
  if (!ms.length) ms.push({ id: 'goal', name: 'End goal', when: `${unit.toLowerCase()} ${days}`, day: days, gate: false });
  const catIds = new Set(cats.map(c => c.id)), msIds = new Set(ms.map(m => m.id));
  const raw = Array.isArray(j.tasks) ? j.tasks.slice(0, 48) : [];
  const counts = {};
  const tasks = raw.map(t => {
    const cat = catIds.has(slug(t.cat, '')) ? slug(t.cat, '') : cats[0].id;
    const prefix = cat.replace(/[^a-z0-9]/g, '').slice(0, 6).toUpperCase() || 'TASK';
    counts[prefix] = (counts[prefix] || 0) + 1;
    const start = N(t.start, 1, days, 1);
    const est = t.estimate && typeof t.estimate === 'object' ? { lines: N(t.estimate.lines, 0, 100000, undefined), hours: Number.isFinite(+t.estimate.hours) ? Math.max(0, Math.round(+t.estimate.hours * 10) / 10) : undefined, by: 'claude' } : undefined;
    return {
      id: `${prefix}-${counts[prefix]}`, cat, name: S(t.name).slice(0, 120), short: S(t.short).slice(0, 24),
      start, end: Math.max(start, N(t.end, 1, days, start)),
      feeds: msIds.has(slug(t.feeds, '')) ? slug(t.feeds, '') : ms[ms.length - 1].id,
      detail: S(t.detail).slice(0, 600), doneWhen: S(t.doneWhen).slice(0, 300),
      status: t.status === 'done' ? 'done' : 'todo', estimate: est, _after: Array.isArray(t.after) ? t.after : [],
    };
  }).filter(t => t.name);
  tasks.forEach((t, i) => {
    const after = t._after.map(a => Math.round(+a) - 1).filter(k => k >= 0 && k < tasks.length && k !== i).map(k => tasks[k].id);
    if (after.length) t.after = after;
    delete t._after;
  });
  const analysis = (Array.isArray(j.analysis) ? j.analysis : []).slice(0, 30).map(a => [S(a.part), S(a.where), S(a.state), S(a.note)]).filter(r => r[0]);
  const plan = {
    title: S(j.title).slice(0, 80) || 'Project plan', tag: S(j.tag).slice(0, 60), lede: S(j.lede).slice(0, 400),
    days, today: 1, dayState: 'active', unit,
    steps: unit === 'Week' ? Array.from({ length: days }, (_, i) => ({ short: `W${i + 1}`, name: `Week ${i + 1}` })) : [],
    latest: S(j.latest).slice(0, 800) || 'The plan was made from the project as it is today.',
    waiting: (Array.isArray(j.waiting) ? j.waiting : []).map(S).filter(Boolean).slice(0, 6),
    decisions: [{ label: 'End goal', value: goal.slice(0, 120), note: `${days} ${unit.toLowerCase()}${days === 1 ? '' : 's'} from ${today}` },
      ...(Array.isArray(j.decisions) ? j.decisions : []).slice(0, 5).map(d => ({ label: S(d.label).slice(0, 60), value: S(d.value).slice(0, 120), note: S(d.note).slice(0, 200) }))],
    categories: cats, milestones: ms, tasks, changes: [],
    notes: analysis.length ? [{ id: 'analysis', eyebrow: 'Project analysis', title: 'The project as it is today', text: 'What Claude found when it made this plan: each main part, where it lives and how far along it is.', caption: '', tableTitle: 'Parts of the project', table: { head: ['Part', 'Where', 'State', 'Note'], rows: analysis } }] : [],
    goal, startDate: today,
  };
  return plan;
}

module.exports = { status, run, cliArgs, engineOf, findCodex, codexArgs, readCodexEvents, draftChange, ask, proposeTasks, estimateTasks, breakdownTask, breakdownRequest, parseBreakdown, refineStep, makePlan, shapePlan, extractJson, findCli, SYSTEM, SYSTEM_NO_TOOLS, READ_TOOLS, LOOK_TOOLS, LOOK_QUOTED, lessonsBlock, PROMPT_RULES, HOLD_RULE, DONE_RULE, promptRules, promptSource, sourceFor, prefsBlock };


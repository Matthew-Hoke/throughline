#!/usr/bin/env node
'use strict';
// Throughline MCP server (stdio). Lets a Claude Code session read the plan,
// move tasks, and log each change with what changed and why, so the board
// stays current while Claude works. No dependencies: newline-delimited
// JSON-RPC 2.0 as the MCP stdio transport specifies.
//
//   claude mcp add throughline -- node "<this folder>/server.js" --root "<project>"

const fs = require('fs');
const path = require('path');
const { createService } = require('../core/service');
const P = require('../core/plan');
const SUB = require('../core/subtasks');
const R = require('../core/results');
const D = require('../core/drift');
const SK = require('../core/skills');
// One line when the model writing prompts here has not been tested against the board's adopted rules.
function driftLine(root) { try { const d = D.drift(root, path.join(SK.ROOT, SK.active('step-prompter'))); return d.ok ? '' : `\n${d.message}`; } catch { return ''; } }

function findRoot() {
  const i = process.argv.indexOf('--root');
  if (i > 0 && process.argv[i + 1]) return path.resolve(process.argv[i + 1]);
  if (process.env.THROUGHLINE_ROOT) return path.resolve(process.env.THROUGHLINE_ROOT);
  let d = process.cwd();
  for (;;) {
    if (fs.existsSync(path.join(d, P.DIR, 'plan.json'))) return d;
    const up = path.dirname(d);
    if (up === d) return process.cwd();
    d = up;
  }
}

const root = findRoot();
const svc = createService({ root });
const log = (...a) => process.stderr.write(`[throughline] ${a.join(' ')}\n`);

const STATUS = { type: 'string', enum: P.STATUSES, description: 'todo, active (in progress), paused or done' };
const TOOLS = [
  {
    name: 'throughline_read',
    description: 'Read the project plan on the Throughline board: where it stands, kinds of work, every task with its id and status, releases, and recent change notes. Call this before updating the board.',
    inputSchema: { type: 'object', properties: { changes: { type: 'integer', description: 'How many recent change notes to include (default 5).' } }, additionalProperties: false },
  },
  {
    name: 'throughline_working',
    description: 'List files that differ from the last commit, with lines added and removed, so you can choose what a change note covers.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'throughline_log_change',
    description: 'Log a finished change on the board. It snapshots the uncommitted diff (all files, or the ones listed) so the board can show exactly which lines changed, or links a commit instead. Write what changed and why in plain words. Use "owner" and "collaborator", never personal names.',
    inputSchema: {
      type: 'object',
      properties: {
        title: { type: 'string', description: 'Short headline, under 70 characters.' },
        summary: { type: 'string', description: 'One sentence.' },
        what: { type: 'string', description: 'What changed, concretely.' },
        why: { type: 'string', description: 'Why it changed: the goal or problem it serves.' },
        tasks: { type: 'array', items: { type: 'string' }, description: 'Ids of tasks this change moves forward.' },
        steps: { type: 'array', items: { type: 'string' }, description: 'Steps this change carries out, as TASK-ID.S<n> (for example "ART-6.S2"). Their lines are counted from this note.' },
        complete: { type: 'array', items: { type: 'string' }, description: 'Ids of tasks this change finishes; they are marked done.' },
        files: { type: 'array', items: { type: 'string' }, description: 'Repo-relative paths to include. Omit for every uncommitted file.' },
        commit: { type: 'string', description: 'A commit id to link instead of snapshotting uncommitted work.' },
        minutes: { type: 'integer', description: 'Working time this change took, in minutes, if known.' },
      },
      required: ['title', 'what', 'why'], additionalProperties: false,
    },
  },
  {
    name: 'throughline_set_task',
    description: 'Change a task: its status, or its words and days.',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string' }, status: STATUS, name: { type: 'string' }, short: { type: 'string' },
        detail: { type: 'string' }, doneWhen: { type: 'string' }, start: { type: 'integer' }, end: { type: 'integer' },
        estimate_lines: { type: 'integer', description: 'Estimated lines of code/content to add, change or delete.' },
        estimate_hours: { type: 'number', description: 'Estimated hours of focused work.' },
        after: { type: 'array', items: { type: 'string' }, description: 'Ids of tasks that must come first (draws the links on the board).' },
      },
      required: ['id'], additionalProperties: false,
    },
  },
  {
    name: 'throughline_add_task',
    description: 'Add a task to the plan under one kind of work. Returns its new id.',
    inputSchema: {
      type: 'object',
      properties: {
        cat: { type: 'string', description: 'Kind-of-work id (see throughline_read).' },
        name: { type: 'string' }, short: { type: 'string', description: '1-2 words for the timeline bar.' },
        start: { type: 'integer' }, end: { type: 'integer' },
        feeds: { type: 'string', description: 'Release id it feeds.' },
        detail: { type: 'string' }, doneWhen: { type: 'string' }, status: STATUS,
      },
      required: ['cat', 'name', 'start'], additionalProperties: false,
    },
  },
  {
    name: 'throughline_read_task',
    description: "Read one task with its steps: each step's order, files, language, agent or skill, lines, prompt, checks, and changes the owner asked for. Also lists the agents and skills a step may name.",
    inputSchema: { type: 'object', properties: { task: { type: 'string', description: 'Task id.' } }, required: ['task'], additionalProperties: false },
  },
  {
    name: 'throughline_plan_steps',
    description: 'Write the steps of a task: 6-12 small pieces of work in order (one focused change of about 10-80 lines each), each with its own prompt that a coding agent can run on its own. Steps already done are kept; the others are replaced by this list. Look at the code first so files and prompts are right.',
    inputSchema: {
      type: 'object',
      properties: {
        task: { type: 'string', description: 'Task id.' },
        steps: { type: 'array', items: {
      type: 'object',
      properties: {
        name: { type: 'string', description: 'Under 60 characters, starting with a verb.' },
        after: { type: 'array', items: { type: ['integer', 'string'] }, description: '1-based positions in this list (or ids of done steps) that must finish first. [] = can start at once. Omit to follow the step before it.' },
        files: { type: 'array', items: { type: 'string' }, description: 'Repo-relative paths it creates or changes.' },
        lang: { type: 'string', description: 'Main language, e.g. C#, JavaScript, Python, Markdown.' },
        added: { type: 'integer', description: 'About how many lines it adds.' },
        removed: { type: 'integer', description: 'About how many lines it deletes.' },
        agent: { type: 'string', description: 'Agent that should do it (see throughline_read_task for the list), or empty for the main session.' },
        skill: { type: 'string', description: 'Skill that helps, or empty.' },
        prompt: { type: 'string', description: 'The full, self-contained prompt that executes this step: goal, context (files, functions, lines), numbered changes, what must not change, how to check it.' },
        checks: { type: 'array', items: { type: 'string' }, description: '1-4 testable statements that say the step is done.' },
        verify: { type: 'string', description: 'One shell command, run from the repo root, that exits 0 only when the done-when is met (a test file, a build, a grep). The board runs it when the owner asks and records the result itself. Leave empty when no command can tell.' },
        waitsOn: { type: 'array', items: { type: 'integer' }, description: '1-based positions in this list of steps whose RESULT decides what this step does (it fixes, tunes or applies what they find). Such a step gets a one-sentence prompt; the board holds it and its full prompt is written when the result is in. Do not guess the result.' },
        anchors: { type: 'array', description: 'Up to 4 exact places in the code where the change goes, from lines you read.', items: { type: 'object', properties: { file: { type: 'string' }, line: { type: 'integer' }, end: { type: 'integer' }, why: { type: 'string' } }, required: ['file', 'line'], additionalProperties: false } },
      },
      required: ['name', 'prompt'], additionalProperties: false,
    } },
        note: { type: 'string', description: 'One sentence on the approach.' },
      },
      required: ['task', 'steps'], additionalProperties: false,
    },
  },
  {
    name: 'throughline_next_step',
    description: "Get the next step to work on and its full prompt, including changes the owner asked for. Give a task id, or omit it to take the next step of the task in progress. Set start to mark it in progress.",
    inputSchema: {
      type: 'object',
      properties: { task: { type: 'string' }, step: { type: 'string', description: 'A step id (S2) or reference (ART-6.S2) to read that step instead.' }, start: { type: 'boolean' } },
      additionalProperties: false,
    },
  },
  {
    name: 'throughline_set_step',
    description: "Update a step: its status, its result, the lines it really added and deleted, its prompt, or a note. Use the reference TASK-ID.S<n>. When a step is finished, give result (one or two lines: what came of it and what you did beyond the prompt), met (was its done-when met) and fault (what was wrong with the prompt, or none); later steps are written from it.",
    inputSchema: {
      type: 'object',
      properties: {
        step: { type: 'string', description: 'Reference, e.g. ART-6.S2.' },
        status: { type: 'string', enum: SUB.STATUSES },
        added: { type: 'integer', description: 'Lines it really added (when no change note covers it).' },
        removed: { type: 'integer', description: 'Lines it really deleted.' },
        prompt: { type: 'string', description: 'A new full prompt. For a held step (not written yet), this writes it from the result it waited on.' }, note: { type: 'string' },
        verify: { type: 'string', description: 'One shell command that exits 0 only when the done-when is met. The board runs it itself when the owner asks.' },
        result: { type: 'string', description: 'What came of the step, in one or two lines, and anything done beyond the prompt.' },
        met: { type: 'boolean', description: "Whether the step's done-when was met." },
        fault: { type: 'string', enum: SUB.FAULTS, description: 'Say this with every result. What was wrong with the PROMPT: none; stale (a fact it quoted was out of date); missed (it missed or misdescribed existing code); wrong (an instruction was wrong).' },
      },
      required: ['step'], additionalProperties: false,
    },
  },
  {
    name: 'throughline_run_milestone',
    description: "Run a milestone (or a stage, as day:<n>): every open task's steps become sub-agent drafts for MTOS, each editing draft in its own git worktree and branch so no two agents write the same file. Returns the drafts, the merge order and the Proctor brief. Nothing is sent: only the owner sends from MTOS.",
    inputSchema: { type: 'object', properties: { id: { type: 'string', description: 'A milestone id (m2) or a stage as day:3.' } }, required: ['id'], additionalProperties: false },
  },
  {
    name: 'throughline_merge_milestone',
    description: 'Merge the branches of a milestone run whose results passed, in the run order; stops at the first conflict and says which branch. Passed steps are marked done on the board.',
    inputSchema: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'], additionalProperties: false },
  },
  {
    name: 'throughline_task_history',
    description: "What happened on a task: the owner's own Claude Code thread for it (one session per task) and what each sub-agent said and changed, in time order.",
    inputSchema: { type: 'object', properties: { task: { type: 'string' } }, required: ['task'], additionalProperties: false },
  },
  {
    name: 'throughline_set_status',
    description: "Update the board's headline: today's day number and state, the latest-news paragraph, and the list of things waiting on the owner.",
    inputSchema: {
      type: 'object',
      properties: {
        today: { type: 'integer' }, dayState: { type: 'string', enum: P.DAY_STATES },
        latest: { type: 'string' }, waiting: { type: 'array', items: { type: 'string' } },
      },
      additionalProperties: false,
    },
  },
];

function stepText(plan, task, step, { full = true } = {}) {
  const n = SUB.numbers(task, plan.changes).byStep[step.id];
  const list = task.subtasks;
  const i = list.findIndex(x => x.id === step.id);
  const pre = SUB.preds(list, i);
  const head = [
    `${SUB.ref(task, step)} [${step.status}] step ${i + 1} of ${list.length}: ${step.name}`,
    `  after: ${pre.join(', ') || 'nothing'} · ${step.lang || 'language ?'} · ${step.agent ? `agent ${step.agent}` : 'main session'}${step.skill ? ` · skill ${step.skill}` : ''} · +${n.added} -${n.removed} lines (${n.from})`,
    step.files.length ? `  files: ${step.files.join(', ')}` : '',
    SUB.anchorsOf(step).length ? `  where: ${SUB.anchorsOf(step).map(x => `${x.file}:${x.line}${x.end > x.line ? `-${x.end}` : ''}${x.why ? ` (${x.why})` : ''}`).join('; ')}` : '',
    step.requests.some(r => !r.applied) ? `  owner asked (not yet in the prompt): ${step.requests.filter(r => !r.applied).map(r => r.text).join(' | ')}` : '',
  ].filter(Boolean);
  if (full) head.push('', SUB.promptFor(plan, task, step));
  return head.join('\n');
}

function planText(plan, nChanges = 5) {
  const st = P.stats(plan);
  const lines = [
    `# ${plan.title}${plan.tag ? ` · ${plan.tag}` : ''}`,
    `${P.where(plan)} · ${plan.dayState} · ${st.done}/${st.total} tasks done · updated ${plan.updated}`,
    '', `Latest: ${plan.latest}`,
  ];
  if (plan.waiting.length) lines.push('', 'Waiting on the owner:', ...plan.waiting.map((w, i) => `${i + 1}. ${w}`));
  if (plan.steps.length) lines.push('', `${plan.unit}s (number = position): ${plan.steps.map((s, i) => `${i + 1} ${s.short} ${s.name}`).join(' · ')}`);
  lines.push('', '## Releases', ...plan.milestones.map(m => `- ${m.id}: ${m.name} (${m.when})${m.gate ? ' [gate]' : ''}`));
  for (const c of plan.categories) {
    const ts = plan.tasks.filter(t => t.cat === c.id);
    lines.push('', `## ${c.name} (${c.id}) — ${st.byCat[c.id] ? st.byCat[c.id].done : 0}/${ts.length} done`);
    for (const t of ts) lines.push(`- ${t.id} [${t.status}] ${P.span(plan, t)} → ${t.feeds}: ${t.name}${t.doneWhen ? ` (done when: ${t.doneWhen})` : ''}${t.subtasks ? ` · steps ${t.subtasks.filter(x => x.status === 'done').length}/${t.subtasks.length}` : ''}`);
  }
  const recent = plan.changes.slice(0, nChanges);
  if (recent.length) {
    lines.push('', '## Recent changes');
    for (const ch of recent) lines.push(`- ${ch.id} ${ch.date}: ${ch.title}${ch.tasks.length ? ` [${ch.tasks.join(', ')}]` : ''} — ${ch.files.length} files`);
  }
  return lines.join('\n');
}

// This window, as one worker on the board: it stands at the task it last worked on.
const WORKER_ID = `win-${process.pid}-${Date.now().toString(36)}`;
async function showWorker(name, a) {
  try {
    if (!['throughline_next_step', 'throughline_set_step', 'throughline_set_task', 'throughline_log_change', 'throughline_plan_steps'].includes(name)) return;
    const r = a.step && SUB.parseRef(a.step);
    let id = (r && r.taskId) || a.task || a.id || (Array.isArray(a.tasks) && a.tasks[0]);
    if (!id && name === 'throughline_next_step') { const t = P.load(root).tasks.find(x => x.status === 'active'); id = t && t.id; }
    if (id) await svc.handle('worker.join', { id: WORKER_ID, taskId: String(id) });
  } catch { /* a finished or unknown task: nothing to show */ }
}

async function callTool(name, a = {}) {
  if (!P.exists(root) && name !== 'throughline_read') throw new Error(`No plan at ${P.planPath(root)}. Create one from the board first.`);
  switch (name) {
    case 'throughline_read': {
      if (!P.exists(root)) return `No Throughline plan in ${root} yet. The owner can create one from the board (Throughline: Create Plan).`;
      return planText(P.load(root), a.changes || 5);
    }
    case 'throughline_working': {
      const w = await svc.handle('git.working');
      if (!w.isRepo) return 'Not a git repository.';
      if (!w.files.length) return 'Nothing differs from the last commit.';
      return w.files.map(f => `${f.status.padEnd(8)} +${f.added} -${f.removed}  ${f.path}${f.binary ? ' (binary)' : ''}`).join('\n')
        + (w.untrackedHidden ? `\n(+${w.untrackedHidden} more new files not listed)` : '');
    }
    case 'throughline_log_change': {
      const base = { title: a.title, summary: a.summary || '', what: a.what, why: a.why, tasks: a.tasks || [], by: 'claude' };
      if (a.steps && a.steps.length) {
        const bad = a.steps.filter(r => !SUB.parseRef(r));
        if (bad.length) throw new Error(`Not a step reference: ${bad.join(', ')}. Use TASK-ID.S<n>.`);
        base.steps = a.steps;
      }
      if (a.minutes !== undefined) base.minutes = a.minutes;
      let id;
      if (a.commit) {
        ({ id } = await svc.handle('change.logCommit', { ...base, sha: a.commit }));
        if (a.complete && a.complete.length) for (const t of a.complete) await svc.handle('task.status', { id: t, status: 'done' });
      } else {
        ({ id } = await svc.handle('change.logWorking', { ...base, paths: a.files || [], complete: a.complete || [] }));
      }
      const ch = P.load(root).changes.find(c => c.id === id);
      return `Logged ${id}: ${ch.title}\n${ch.files.map(f => `  ${f.path} +${f.added} -${f.removed}${f.ranges ? ` (${f.ranges})` : ''}`).join('\n')}`;
    }
    case 'throughline_set_task': {
      const { id, status, estimate_lines: el, estimate_hours: eh, ...rest } = a;
      if (el !== undefined || eh !== undefined) rest.estimate = { lines: el, hours: eh, by: 'claude' };
      const plan = P.load(root);
      if (!plan.tasks.find(t => t.id === id)) throw new Error(`No task ${id}. Call throughline_read for the ids.`);
      if (Object.keys(rest).length) await svc.handle('task.upsert', { task: { id, ...rest, name: rest.name || plan.tasks.find(t => t.id === id).name } });
      if (status) await svc.handle('task.status', { id, status });
      return `Updated ${id}.`;
    }
    case 'throughline_add_task': {
      const { id } = await svc.handle('task.upsert', { task: { ...a, end: a.end || a.start } });
      return `Added ${id}.`;
    }
    case 'throughline_read_task': {
      const plan = P.load(root);
      const t = plan.tasks.find(x => x.id === a.task);
      if (!t) throw new Error(`No task ${a.task}. Call throughline_read for the ids.`);
      const h = await svc.handle('helpers.list');
      const out = [
        `# ${t.id} [${t.status}] ${t.name}`, t.detail, t.doneWhen ? `Done when: ${t.doneWhen}` : '',
        t.stepsGoal ? `Owner wants: ${t.stepsGoal}` : '',
        '', t.subtasks ? `## Steps (${t.subtasks.filter(x => x.status === 'done').length}/${t.subtasks.length} done)` : '## No steps yet. Write them with throughline_plan_steps.',
        ...(t.subtasks || []).map(s => `\n${stepText(plan, t, s)}`),
        '', '## Agents a step may name', ...h.agents.map(x => `- ${x.name}: ${x.about}`),
        '', '## Skills a step may name', ...h.skills.map(x => `- ${x.name}: ${x.about}`),
      ];
      return out.filter(x => x !== undefined).join('\n');
    }
    case 'throughline_plan_steps': {
      if (!Array.isArray(a.steps) || !a.steps.length) throw new Error('Give at least one step.');
      const plan = P.load(root);
      if (!plan.tasks.find(x => x.id === a.task)) throw new Error(`No task ${a.task}.`);
      if (plan.tasks.find(x => x.id === a.task).status === 'done') throw new Error(`${a.task} is finished, so no steps are written for it. If the owner asked for it to be improved, they reopen it on the board first ("Improve with Claude").`);
      const { plan: after, result } = P.mutate(root, p => {
        const t = p.tasks.find(x => x.id === a.task);
        const ids = SUB.replacePlanned(t, a.steps.map(x => ({ ...x, files: (x.files || []).filter(f => !/^[a-z]:|^[\\/]|\.\./i.test(f)) })), 'claude');
        if (a.note) t.stepsNote = String(a.note).slice(0, 600);
        return ids;
      });
      const t = after.tasks.find(x => x.id === a.task);
      // a step that names files but no code places leaves "where the change goes" empty on the board
      const bare = t.subtasks.filter(s => s.status !== 'done' && !s.held && (s.files || []).length && !SUB.anchorsOf(s).length).map(s => SUB.ref(t, s));
      return `Wrote ${result.length} steps for ${a.task}: ${result.join(', ')}.\n${t.subtasks.map(s => `- ${SUB.ref(t, s)} ${s.name}`).join('\n')}`
        + SUB.flagLines(t).map(l => `\n${l}`).join('')
        + driftLine(root)
        + (bare.length ? `\nNo code places on ${bare.join(', ')}: the board cannot show where the change goes. Send the steps again with anchors (file, line, why) from lines you read.` : '');
    }
    case 'throughline_next_step': {
      const plan = P.load(root);
      let task, step;
      const r = a.step && SUB.parseRef(a.step);
      if (r) a.task = r.taskId;
      if (a.task) {
        task = plan.tasks.find(x => x.id === a.task);
        if (!task) throw new Error(`No task ${a.task}.`);
        if (!task.subtasks) return `${task.id} has no steps yet. Write them with throughline_plan_steps (look at the code first).`;
        const sid = r ? r.stepId : a.step;
        step = sid ? task.subtasks.find(x => x.id === sid) : SUB.ready(task.subtasks);
        if (sid && !step) throw new Error(`${task.id} has no step ${sid}.`);
      } else {
        const order = [...plan.tasks.filter(x => x.status === 'active'), ...plan.tasks.filter(x => x.status === 'todo' || x.status === 'paused').sort((x, y) => x.start - y.start)];
        for (const t of order) {
          if (!t.subtasks) continue;
          const s = SUB.ready(t.subtasks);
          if (s && s.status !== 'done') { task = t; step = s; break; }
        }
        if (!step) return 'No task in progress has a step left. Pick a task and write its steps with throughline_plan_steps.';
      }
      if (!step || step.status === 'done') return `Every step of ${task.id} is done.`;
      if (a.start && step.status !== 'active') {
        await svc.handle('subtask.status', { taskId: task.id, stepId: step.id, status: 'active' });
        if (task.status === 'todo') await svc.handle('task.status', { id: task.id, status: 'active' });
        step.status = 'active';
      }
      // files committed to since the prompt was written: say so before the agent reads it
      let stale = '';
      try { stale = (await svc.handle('subtask.prompt', { taskId: task.id, stepId: step.id })).note || ''; } catch { /* the note is extra */ }
      return stale + stepText(plan, task, step);
    }
    case 'throughline_set_step': {
      const r = SUB.parseRef(a.step);
      if (!r) throw new Error('Use the step reference TASK-ID.S<n>, for example ART-6.S2.');
      const { taskId, stepId } = r;
      const plan = P.load(root);
      const t = plan.tasks.find(x => x.id === taskId);
      if (!t || !(t.subtasks || []).find(x => x.id === stepId)) throw new Error(`No step ${a.step}.`);
      const warn = [];
      let became = false;
      P.mutate(root, p => {
        const tk = p.tasks.find(x => x.id === taskId);
        if (a.prompt !== undefined) SUB.upsert(tk, { id: stepId, prompt: String(a.prompt) }, 'claude');
        const s = tk.subtasks.find(x => x.id === stepId);
        if (a.status && a.status !== 'todo') {
          const early = SUB.notDone(tk.subtasks, s);
          if (early.length) warn.push(`Warning: ${a.step} comes after ${early.join(', ')}, which ${early.length === 1 ? 'is' : 'are'} not done yet. Check with the owner that the order is meant.`);
          if (s.held) warn.push(`Warning: the prompt of ${a.step} was never written (it waits on the result of ${s.waitsOn.join(', ')}).`);
        }
        became = a.status === 'done' && s.status !== 'done';
        if (a.status) SUB.setStatus(s, a.status, 'claude');
        if (a.added !== undefined || a.removed !== undefined) s.actual = { added: a.added || 0, removed: a.removed || 0 };
        if (a.note !== undefined) s.note = String(a.note).slice(0, 400);
        if (a.verify !== undefined) s.verify = String(a.verify).slice(0, 300).trim() || undefined;
        const said = a.result !== undefined || a.met !== undefined || a.fault !== undefined;
        if (said) { const previous = s.result; SUB.setResult(s, { text: a.result, met: a.met, fault: a.fault }, 'claude'); R.recordResult(root, { task: taskId, step: s.id, text: (s.result || {}).text, met: (s.result || {}).met, fault: (s.result || {}).fault, by: 'claude', previous }); }
        if (a.prompt !== undefined) R.recordPrompt(root, { task: taskId, step: s.id, prompt: a.prompt, by: 'claude', skill: { skill: 'agent', skillVersion: '-', wired: false } }); // a connected agent wrote it, not the board's skill
        // a finished step is never refused, but what is still missing from its result is named in one line
        const r = s.result || {};
        if (a.status === 'done') {
          const need = [!r.text && 'result (one or two lines)', r.met === undefined && 'met (true or false)', !r.fault && 'fault (none, stale, missed or wrong)'].filter(Boolean);
          if (need.length) warn.push(`${a.step} is done, but no ${[r.met === undefined && 'met', !r.fault && 'fault', !r.text && 'result'].filter(Boolean).join(' or ')} came with it: send throughline_set_step again with step "${a.step}" and ${need.join(', ')}.`);
        } else if (said && !r.fault) warn.push('Say what was wrong with the prompt too: fault = none, stale, missed or wrong.');
      });
      // finished just now: the done row (files git saw committed while it was worked on) goes to the result log
      if (became) await svc.recordDone(taskId, stepId, 'claude');
      const left = P.load(root).tasks.find(x => x.id === taskId).subtasks.filter(x => x.status !== 'done').length;
      const after = P.load(root).tasks.find(x => x.id === taskId).subtasks;
      const freed = after.filter(x => x.held && x.status !== 'done' && !SUB.notDone(after, x).length).map(x => `${taskId}.${x.id}`);
      if (freed.length) warn.push(`${freed.join(', ')} can be written now: its result is in (throughline_next_step shows it).`);
      return `Updated ${a.step}.${warn.length ? ` ${warn.join(' ')}` : ''}${left ? ` ${left} step${left === 1 ? '' : 's'} of ${taskId} left.` : ` Every step of ${taskId} is done: check the task's "done when" and mark it done with throughline_set_task.`}`;
    }
    case 'throughline_set_status': {
      await svc.handle('status.update', a);
      return 'Board headline updated.';
    }
    case 'throughline_run_milestone': return JSON.stringify(await svc.handle('milestone.run', { id: a.id }), null, 1);
    case 'throughline_merge_milestone': return JSON.stringify(await svc.handle('milestone.merge', { id: a.id }), null, 1);
    case 'throughline_task_history': {
      const h = await svc.handle('work.history', { taskId: a.task });
      return [`Thread ${h.session || '(none)'} · ${h.runs} runs`, ...h.entries.map(e => `[${e.at || ''}] ${e.who} (${e.kind}): ${e.text}`)].join('\n');
    }
    default: throw new Error(`Unknown tool ${name}`);
  }
}

function send(msg) { process.stdout.write(JSON.stringify(msg) + '\n'); }

async function onMessage(msg) {
  const { id, method, params } = msg;
  const reply = result => id !== undefined && send({ jsonrpc: '2.0', id, result });
  const fail = (code, message) => id !== undefined && send({ jsonrpc: '2.0', id, error: { code, message } });
  try {
    switch (method) {
      case 'initialize':
        return reply({
          protocolVersion: (params && params.protocolVersion) || '2025-06-18',
          capabilities: { tools: {} },
          serverInfo: { name: 'throughline', version: require('../package.json').version },
          instructions: 'Throughline is the project board. Tasks break into steps, each with its own prompt: throughline_next_step gives the next one (with the changes the owner asked for). After finishing a step: log the change (what and why, with its step reference), mark the step done, set task statuses, and update the headline.',
        });
      case 'notifications/initialized': case 'notifications/cancelled': return undefined;
      case 'ping': return reply({});
      case 'tools/list': return reply({ tools: TOOLS });
      case 'tools/call': {
        try {
          const text = await callTool(params.name, params.arguments || {});
          await showWorker(params.name, params.arguments || {});
          return reply({ content: [{ type: 'text', text }] });
        } catch (e) {
          return reply({ content: [{ type: 'text', text: `Error: ${e.message}` }], isError: true });
        }
      }
      default:
        if (method && method.startsWith('notifications/')) return undefined;
        return fail(-32601, `Method not found: ${method}`);
    }
  } catch (e) {
    log('error', e.stack || e.message);
    return fail(-32603, e.message);
  }
}

// serve only when run as a program, so tests can import planText
if (require.main === module) {
  let buf = '';
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', chunk => {
    buf += chunk;
    let nl;
    while ((nl = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, nl).trim();
      buf = buf.slice(nl + 1);
      if (!line) continue;
      let msg;
      try { msg = JSON.parse(line); } catch { send({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }); continue; }
      onMessage(msg);
    }
  });
  process.stdin.on('end', () => process.exit(0));
  log(`serving plan in ${root}`);
}

module.exports = { TOOLS, planText };

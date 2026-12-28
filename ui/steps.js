'use strict';
// The task view: a modern reading of "Desktop 4" in the visual planning app
// design. Clicking a task in Flow grows it into the window; the left fifth
// keeps the tasks related to it.
//   header   the task's name (once), its status and tools, the red X
//   summary  progress ring, lines, time, tokens, and the types of coding in its
//            steps (click a colour to pick those steps out)
//   steps    a vertical timeline: a spine with a status node per turn, the
//            steps of that turn side by side, each card edged in its coding
//            type's colour; every card curves into the focus card
//   focus    the task (overview, code, plan the steps) or the expanded step
//            (why and prompt, code, changes you want)
// Nothing scrolls: the timeline and the text shrink to fit, and anything still
// too long opens whole in a dialog (prompts) or in VS Code (code).

window.TLSteps = function createSteps(api) {
  const { S, call, esc, md, trunc, mix, LABEL, MARK, days, toast, fail, reload, dialog, head, val, checked, catOf, fmt } = api;
  const saveUi = api.saveUi || (() => {});
  const I = window.TLIcons;

  const LANG = {
    'C#': '#9D7BFF', JavaScript: '#FFC53D', TypeScript: '#3DB2FF', Python: '#3DDC97', CSS: '#FF6B9A', HTML: '#FF8F3D',
    Markdown: '#6FD3FF', JSON: '#E8DB4F', USS: '#FF7AD9', UXML: '#FF7AD9', ShaderLab: '#3DF2E0', HLSL: '#3DF2E0',
    PowerShell: '#6C8CFF', Shell: '#A6E35A', 'C++': '#FF5C7A', Rust: '#FF9F6B', Go: '#3DF2E0', Lua: '#8C7BFF',
  };
  const SPARE = ['#FF7AD9', '#3DDC97', '#FF9F6B', '#6C8CFF', '#E8DB4F', '#3DF2E0'];
  // on the light theme the bright language colours are darkened so their labels and bars stay legible on cream
  const onLight = hex => {
    if (document.documentElement.dataset.theme !== 'light') return hex;
    const n = parseInt(hex.slice(1), 16);
    return '#' + [n >> 16, (n >> 8) & 255, n & 255].map(v => Math.round(v * 0.62).toString(16).padStart(2, '0')).join('').toUpperCase();
  };
  const langColor = l => {
    if (!l || l === 'Other') return onLight('#A1A2A5');
    if (LANG[l]) return onLight(LANG[l]);
    let h = 0;
    for (const c of l) h = (h * 31 + c.charCodeAt(0)) >>> 0;
    return onLight(SPARE[h % SPARE.length]);
  };
  const STATUS_C = { todo: '#A1A2A5', active: '#FFC53D', paused: '#FF8F3D', done: '#5BD68A' };
  const STEP_LABEL = { todo: 'to do', active: 'in progress', done: 'done' };
  const when = s => {
    const d = s ? new Date(s) : null;
    return d && !isNaN(d) ? d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) : '';
  };
  const fmtH = h => (h == null ? '?' : h <= 0 ? '0 h' : h < 1 ? `${Math.max(1, Math.round(h * 60))} min` : `${Math.round(h * 10) / 10} h`);
  const reduce = () => document.documentElement.classList.contains('no-motion') || (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  const EASE = 'cubic-bezier(.2,.8,.2,1)';

  const V = { id: null, sel: null, type: null, tab: { task: 'overview', step: 'why' }, view: null, chips: [], helpers: null, drafts: {}, goal: {}, code: {}, files: {}, improve: {}, ask: {} };
  // what was wrong with the prompt, in the owner's words (the result's `fault`)
  const FAULT_LABEL = { none: 'fine', stale: 'stale fact', missed: 'missed code', wrong: 'wrong instruction' };
  const view = () => document.querySelector('body > .st-view');
  const task = () => (V.id && S.st && S.st.plan ? S.st.plan.tasks.find(t => t.id === V.id) : null);
  // a task's steps: Claude's (saved), or drafted on the spot from what the board knows
  const isDraft = t => !!t && !(t.subtasks && t.subtasks.length);
  const stepsOf = t => (!t ? [] : isDraft(t) ? draftsOf(t) : t.subtasks);
  const nums = t => (isDraft(t) ? draftNums(t) : (S.st.metrics.byTask[t.id] || {}).steps || { byStep: {}, total: 0, done: 0 });

  // ---------------------------------------------------------------- draft steps
  // Until Claude breaks a task down (by hand or in the background queue), the
  // board drafts its steps from what it knows: a finished task's change notes
  // become its steps (real lines, files and why); any other task gets find the
  // place, make the change, check it, log it, built from its description, its
  // "done when", its estimate and the coding its kind of work usually uses.
  // Drafts are not saved; Claude's breakdown replaces them, "Keep these steps"
  // saves them.
  const EXT = { '.cs': 'C#', '.js': 'JavaScript', '.ts': 'TypeScript', '.py': 'Python', '.md': 'Markdown', '.json': 'JSON', '.css': 'CSS', '.html': 'HTML',
    '.uss': 'USS', '.uxml': 'UXML', '.ps1': 'PowerShell', '.shader': 'ShaderLab', '.hlsl': 'HLSL', '.cpp': 'C++', '.rs': 'Rust', '.go': 'Go', '.lua': 'Lua', '.sh': 'Shell' };
  const most = list => { const n = {}; for (const x of list) if (x) n[x] = (n[x] || 0) + 1; const b = Object.entries(n).sort((a, c) => c[1] - a[1])[0]; return b ? b[0] : ''; };
  const langOfFiles = files => most(files.map(f => EXT[(/\.[^./]+$/.exec(f) || [''])[0].toLowerCase()]));
  function guessLang(t) {
    const p = S.st.plan;
    const files = p.changes.filter(c => c.tasks.includes(t.id)).flatMap(c => c.files.map(f => f.path));
    // prefer code over notes: Markdown and JSON only when nothing else is known
    const code = list => list.filter(l => l && !/^(Markdown|JSON)$/.test(l));
    const kindLangs = p.tasks.filter(x => x.cat === t.cat && x.subtasks).flatMap(x => x.subtasks.map(s => s.lang));
    const allLangs = p.tasks.filter(x => x.subtasks).flatMap(x => x.subtasks.map(s => s.lang));
    return langOfFiles(files) || most(code(kindLangs)) || most(code(allLangs)) || most(kindLangs) || most(allLangs);
  }
  function draftPrompt(t, kind) {
    const ctx = [t.detail && `Context: ${t.detail}`, t.doneWhen && `The task is done when: ${t.doneWhen}`].filter(Boolean).join('\n');
    if (kind === 'find') return [`Goal: find where "${t.name}" (${t.id}) belongs in the code, so the change lands in the right place.`, ctx,
      'Do:\n1. Search the project for the screens, classes and functions this task touches.\n2. List each place as path:line, with one line on what it does there.\n3. Note anything that already does part of the job, and any project rules (CLAUDE.md, HANDOFF.md) that apply.',
      'Change nothing in this step.'].filter(Boolean).join('\n\n');
    if (kind === 'make') return [`Goal: ${t.name}.`, ctx,
      'Do:\n1. Start from the places the first step found.\n2. Make the smallest change that does the job, in small pieces, keeping the code\'s existing style.\n3. Add or update a test or check for it.',
      'Do not change files the task does not need, public names, or saved data formats unless the task asks for it.'].filter(Boolean).join('\n\n');
    if (kind === 'check') return [`Goal: check that "${t.name}" works${t.doneWhen ? `: ${t.doneWhen}` : ''}.`,
      'Do:\n1. Run the project\'s tests and its usual check run (see HANDOFF.md or README).\n2. Try the change by hand the way a player or user would.\n3. Fix anything that fails before moving on.'].join('\n\n');
    return [`Goal: log the work on "${t.name}" on the Throughline board.`,
      `Do: log the change with what changed and why (throughline_log_change, tasks: ["${t.id}"]), mark the task's status, and update the handoff if the project keeps one.`].join('\n\n');
  }
  function draftsOf(t) {
    const p = S.st.plan;
    const mk = (i, o) => ({ id: `D${i + 1}`, draft: true, files: [], lang: '', agent: '', skill: '', prompt: '', checks: [], requests: [], history: [], status: 'todo', ...o });
    const notes = p.changes.filter(c => c.tasks.includes(t.id)).slice().reverse(); // oldest first
    const lang = guessLang(t);
    const out = [];
    if (notes.length) {
      for (const c of notes) {
        const files = c.files.map(f => f.path);
        out.push(mk(out.length, {
          name: c.title, status: 'done', files, lang: langOfFiles(files) || lang, change: c.id,
          act: { added: c.files.reduce((n, f) => n + (f.added || 0), 0), removed: c.files.reduce((n, f) => n + (f.removed || 0), 0) },
          prompt: [c.summary, c.what && `What changed: ${c.what}`, c.why && `Why: ${c.why}`].filter(Boolean).join('\n\n'),
        }));
      }
      if (t.status !== 'done') out.push(mk(out.length, { name: t.doneWhen ? `Finish: ${t.doneWhen}` : `Finish ${t.name}`, status: t.status === 'active' ? 'active' : 'todo', lang, prompt: draftPrompt(t, 'make'), checks: t.doneWhen ? [t.doneWhen] : [] }));
      return out;
    }
    const m = S.st.metrics.byTask[t.id] || {};
    const size = (t.estimate && t.estimate.lines) || m.size || 0;
    const done = t.status === 'done', active = t.status === 'active' || t.status === 'paused';
    out.push(mk(0, { name: `Find the code for “${t.name}”`, agent: 'Explore', lang, status: done || active ? 'done' : 'todo', prompt: draftPrompt(t, 'find'), checks: ['Every file and function the task touches is listed with its lines'], est: { added: 0, removed: 0 } }));
    out.push(mk(1, { name: t.name, lang, status: done ? 'done' : active ? 'active' : 'todo', prompt: draftPrompt(t, 'make'), checks: t.doneWhen ? [t.doneWhen] : [], est: { added: Math.round(size * 0.8), removed: Math.round(size * 0.2) } }));
    out.push(mk(2, { name: t.doneWhen ? `Check: ${t.doneWhen}` : 'Check that it works', skill: 'run', lang, status: done ? 'done' : 'todo', prompt: draftPrompt(t, 'check'), checks: t.doneWhen ? [t.doneWhen] : [], est: { added: 0, removed: 0 } }));
    out.push(mk(3, { name: 'Log the change on the board', lang: 'Markdown', status: done ? 'done' : 'todo', prompt: draftPrompt(t, 'log'), est: { added: 0, removed: 0 } }));
    return out;
  }
  function draftNums(t) {
    const list = draftsOf(t);
    const byStep = {};
    for (const s of list) byStep[s.id] = s.act ? { ...s.act, from: 'actual' } : s.est ? { ...s.est, from: 'estimate' } : { added: 0, removed: 0, from: 'none' };
    return { byStep, total: list.length, done: list.filter(s => s.status === 'done').length };
  }
  const draftText = (t, s) => [s.prompt, s.checks.length ? `Done when:\n${s.checks.map(c => `- ${c}`).join('\n')}` : ''].filter(Boolean).join('\n\n');
  const refOf = (t, s) => `${t.id}.${s.id}`;

  // ---------------------------------------------------------------- order (same rules as core/subtasks.js)
  const preds = (list, i) => (Array.isArray(list[i].after) ? list[i].after : i > 0 ? [list[i - 1].id] : []);
  function levels(list) {
    const idx = Object.fromEntries(list.map((s, i) => [s.id, i]));
    const lv = {};
    const visit = (i, seen) => {
      const s = list[i];
      if (lv[s.id] !== undefined) return lv[s.id];
      if (seen.has(s.id)) return 0;
      seen.add(s.id);
      let l = 0;
      for (const p of preds(list, i)) if (idx[p] !== undefined) l = Math.max(l, visit(idx[p], seen) + 1);
      seen.delete(s.id);
      return (lv[s.id] = l);
    };
    list.forEach((_, i) => visit(i, new Set()));
    return lv;
  }
  // turns of work (steps of one turn can run side by side), labels 1, 2a, 2b…, and the step to do next
  function ordered(list) {
    const lv = levels(list);
    const order = list.map((s, i) => ({ s, i })).sort((a, b) => lv[a.s.id] - lv[b.s.id] || a.i - b.i).map(o => o.s);
    const turns = [];
    for (const s of order) (turns[lv[s.id]] = turns[lv[s.id]] || []).push(s);
    const label = {};
    turns.forEach((g, k) => g.forEach((s, j) => { label[s.id] = `${k + 1}${g.length > 1 ? String.fromCharCode(97 + j) : ''}`; }));
    const done = new Set(list.filter(s => s.status === 'done').map(s => s.id));
    const next = list.find(s => s.status === 'active') || order.find(s => s.status !== 'done' && preds(list, list.indexOf(s)).every(p => done.has(p)));
    return { order, turns: turns.filter(Boolean), label, next: next ? next.id : null };
  }

  // what a step sets out to do: the first sentence of its prompt
  function lead(prompt) {
    const first = String(prompt || '').trim().split(/\n\s*\n|\n(?=\s*(?:\d+\.|-|Context|Do:|Check))/)[0].replace(/\s+/g, ' ').replace(/^goal:\s*/i, '');
    const m = /^(.+?[.!?])(?=\s+[A-Z(]|$)/.exec(first);
    const out = m ? m[1] : first;
    return out.charAt(0).toUpperCase() + out.slice(1);
  }

  // ---------------------------------------------------------------- header and summary
  function headerHtml(t) {
    const cat = catOf(t);
    const list = stepsOf(t);
    const claude = S.st.claude.available;
    const tool = (icon, label, attrs, cls = '') => `<button class="tb${cls}" ${attrs} title="${esc(label)}">${I.svg(icon)}<span>${esc(label)}</span></button>`;
    return `<header class="tv-head">
      <div class="tv-title">
        <span class="tv-crumb" style="--c:${cat.color}"><i>${I.svg(I.kind(cat))}</i>${esc(cat.name)} <b>·</b> ${esc(days(t))} <b>·</b> ${esc(t.id)}</span>
        <h1>${esc(t.name)}</h1>
      </div>
      <div class="tv-tools">
        <label class="tv-status" style="--s:${STATUS_C[t.status]}">${I.status(t.status)}<select data-act="task-status" data-id="${esc(t.id)}" aria-label="Task status">${['todo', 'active', 'paused', 'done'].map(x => `<option value="${x}"${x === t.status ? ' selected' : ''}>${LABEL[x]}</option>`).join('')}</select></label>
        <div class="tv-group">
          ${tool('edit', 'Edit', `data-act="edit-task" data-id="${esc(t.id)}"`)}
          ${tool('link', 'Links', 'data-st="links"')}
          ${claude ? tool('sparkle', 'Ask Claude', `data-act="ask-task" data-id="${esc(t.id)}"`) : ''}
        </div>
        <button class="tv-x" data-st="close" title="Close (Esc)" aria-label="Close the task and go back">${I.svg('x')}</button>
      </div>
    </header>`;
  }

  function ring(frac, color) {
    const c = 2 * Math.PI * 16;
    return `<svg class="ring" viewBox="0 0 40 40" aria-hidden="true"><circle cx="20" cy="20" r="16" fill="none" stroke="#2A2C32" stroke-width="5"/>
      <circle cx="20" cy="20" r="16" fill="none" stroke="${color}" stroke-width="5" stroke-linecap="round" stroke-dasharray="${(frac * c).toFixed(1)} ${c.toFixed(1)}" transform="rotate(-90 20 20)"/></svg>`;
  }

  function summaryHtml(t) {
    const list = stepsOf(t);
    const n = nums(t);
    const m = S.st.metrics.byTask[t.id] || {};
    const frac = list.length ? n.done / list.length : 0;
    const est = m.sizeFrom !== 'actual';
    const a = est ? m.size : m.added, r = est ? 0 : m.removed;
    const types = [...new Set(list.map(s => s.lang || 'Other'))];
    const time = t.status === 'done' ? (m.spent ? fmtH(m.spent) : '—') : `≈ ${fmtH(m.hoursLeft)}`;
    return `<section class="tv-sum" aria-label="Summary">
      <div class="tile prog">${ring(frac, '#5BD68A')}<span><b>${list.length ? `${n.done}<small>/${list.length}</small>` : '—'}</b><i>steps done</i></span></div>
      <div class="tile"><span><b>${est ? `${m.sizeFrom === 'guess' ? '~' : ''}${fmt(a)}` : `<em class="pa">+${fmt(a)}</em> <em class="pd">−${fmt(r)}</em>`}</b><i>${est ? (m.sizeFrom === 'guess' ? 'lines, rough guess' : 'lines estimated') : 'lines changed'}</i></span></div>
      <div class="tile"><span><b>${time}</b><i>${t.status === 'done' ? 'spent' : 'to go'}</i></span></div>
      <div class="tile"><span><b>≈ ${fmt(m.tokens)}</b><i>tokens</i></span></div>
      <div class="tile types">${types.length ? `<i class="tt-h">Type of coding</i><span class="tt-row">${types.map(ty => `<button class="ty${V.type === ty ? ' on' : ''}" data-st="type" data-type="${esc(ty)}" style="--t:${langColor(ty)}" aria-pressed="${V.type === ty}" title="Pick out the ${esc(ty)} steps"><i></i>${esc(ty)}</button>`).join('')}</span>` : '<i class="tt-h">Type of coding</i><span class="tt-none">Shows once the task has steps</span>'}</div>
    </section>`;
  }

  // ---------------------------------------------------------------- the steps timeline
  function laneHtml(t) {
    const list = stepsOf(t);
    const draft = isDraft(t);
    const turns = list.length ? ordered(list).turns.length : 0;
    const busy = S.busy[`brk:${t.id}`];
    const fromNotes = draft && list.some(s => s.change);
    const fin = t.status === 'done';
    const claudeBtn = S.st.claude.available ? `<button class="tb sm claude" data-st="breakdown"${busy ? ' disabled' : ''} title="${fin ? 'This task is finished, so nothing is spent on it. Ask for an improvement and Claude plans only that, with steps and prompts (about $1–2)' : 'Claude reads the code and writes 6 to 12 small steps with exact lines and prompts (a few minutes, about $1–2)'}">${I.svg('sparkle')}<span>${busy ? 'Claude is reading the code…' : fin ? 'Improve with Claude' : 'Break down with Claude'}</span></button>` : '';
    return `<div class="lane-col${draft ? ' drafted' : ''}">
      <div class="lane-head"><span class="lh-t">${I.svg('steps')}<b>Steps</b>${draft ? `<i>${list.length} drafted from ${fromNotes ? 'its change notes' : 'the task'}</i><span class="lh-draft" title="Drafted by the board. Claude's breakdown replaces these with fuller steps and exact lines.">draft</span>` : `<i>${list.length} in ${turns} turn${turns === 1 ? '' : 's'} · top to bottom</i>`}</span>
        <span class="lh-acts">${draft ? `${claudeBtn}<button class="tb sm" data-st="keep" title="Save these steps so you can edit them">${I.svg('done')}<span>Keep these</span></button>` : `<button class="tb sm" data-st="add" title="Add a step">${I.svg('plus')}<span>Add a step</span></button>`}<button class="tb sm" data-st="copy-all" title="Every step's prompt in order, as one prompt">${I.svg('copy')}<span>Copy all prompts</span></button></span></div>
      ${draft ? autoCta(t) : ''}
      ${laneBody(t)}
    </div>`;
  }
  function laneBody(t) {
    const list = stepsOf(t);
    const busy = S.busy[`brk:${t.id}`];
    if (!list.length) {
      const ghosts = [1, 2, 3, 4, 5].map(k => `<div class="lrow ghost"><span class="node"><b>${k}</b></span><span class="gcard"></span>${k === 2 || k === 4 ? '<span class="gcard"></span>' : ''}</div>`).join('');
      return `<div class="lane none" style="--rows:5">${ghosts}
        <div class="lane-cta">
          ${autoCta(t)}
          <span class="cta-ic">${I.svg('sparkle')}</span>
          <h3>Break this task into steps</h3>
          <p>Claude reads the code and writes 6 to 12 small steps in order, each with the exact lines it changes and a prompt made to get that one step done well.</p>
          <div class="btns">${S.st.claude.available ? `<button class="btn claude" data-st="breakdown"${busy ? ' disabled' : ''}>${I.svg('sparkle')} ${busy ? 'Claude is reading the code…' : 'Break into steps with Claude'}</button>` : ''}
            <button class="btn" data-st="add">${I.svg('plus')} Add one by hand</button></div>
          <p class="small">${busy ? 'Reading the code now. ' : ''}A few minutes, about $1–2 of Claude usage.</p>
        </div></div>`;
    }
    const o = ordered(list);
    const n = nums(t);
    const rows = [];
    o.turns.forEach(g => { for (let k = 0; k < g.length; k += 3) rows.push(g.slice(k, k + 3)); });
    // rows of steps side by side get more height when there is room
    const tracks = rows.map(g => `minmax(0, ${g.length > 1 ? 132 : 92}px)`).join(" ");
    return `<div class="lane" style="grid-template-rows:${tracks}">${rows.map(g => {
      const st = g.every(s => s.status === 'done') ? 'done' : g.some(s => s.status === 'active') ? 'active' : 'todo';
      const isNext = g.some(s => s.id === o.next);
      return `<div class="lrow${isNext ? ' next' : ''}${g.length > 1 ? ' multi' : ''}" style="--n:${g.length}">
        <span class="node st-${st}" style="--s:${STATUS_C[st]}" title="${esc(STEP_LABEL[st] || st)}">${st === 'todo' ? `<b>${o.label[g[0].id].replace(/[a-z]$/, '')}</b>` : I.svg(st)}</span>
        ${g.map(s => cardHtml(s, o, n)).join('')}
      </div>`;
    }).join('')}</div>`;
  }

  // a task waiting for the background queue says where it is in line
  function autoCta(t) {
    const a = S.auto && S.auto.running ? S.auto : null;
    if (!a) return '';
    if (a.current.includes(t.id)) return `<p class="cta-auto now">${I.svg('sparkle')}<span><b>Claude is writing these steps now.</b> They appear here by themselves in a few minutes.</span></p>`;
    const k = a.queue.indexOf(t.id);
    if (k >= 0) return `<p class="cta-auto">${I.svg('steps')}<span><b>In line for steps: ${k + 1 + a.current.length} of ${a.queue.length + a.current.length} left.</b> They appear here by themselves, or write them now.</span></p>`;
    return '';
  }
  // the queue moved on: redraw the view if it is waiting on it
  let autoKey = '';
  function autoChanged() {
    const t = task();
    if (!t || stepsOf(t).length) { autoKey = ''; return; }
    const a = S.auto && S.auto.running ? S.auto : null;
    const key = a ? `${a.current.join()}|${a.queue.indexOf(t.id)}` : '';
    if (key !== autoKey) { autoKey = key; render(); }
  }

  function cardHtml(s, o, n) {
    const num = n.byStep[s.id] || { added: 0, removed: 0, from: 'none' };
    const col = langColor(s.lang);
    const pending = s.requests.filter(r => !r.applied).length;
    const total = num.added + num.removed;
    const bar = total ? `<i class="dbar" title="${num.added} added, ${num.removed} deleted"><b style="flex:${num.added}"></b><s style="flex:${num.removed}"></s></i>` : '';
    const lines = num.from === 'none' ? '<span class="mut">no size yet</span>'
      : `<em class="pa">+${fmt(num.added)}</em> <em class="pd">−${fmt(num.removed)}</em>${num.from === 'estimate' ? ' <span class="mut">est.</span>' : ''}`;
    const dim = V.type && (s.lang || 'Other') !== V.type;
    return `<button class="scard is-${s.status}${V.sel === s.id ? ' sel' : ''}${dim ? ' dim' : ''}${o.next === s.id ? ' next' : ''}" data-step="${esc(s.id)}" style="--t:${col}"
        aria-label="${esc(`Step ${o.label[s.id]}: ${s.name}. ${STEP_LABEL[s.status]}. Expand for why.`)}">
      <span class="sc-l"><b class="sc-num">${o.label[s.id]}</b>${I.status(s.status)}</span>
      <span class="sc-body">
        <span class="sc-name">${esc(s.name)}</span>
        <span class="sc-meta"><span class="sc-lang"><i></i>${esc(s.lang || 'Other')}</span><span class="sc-lines">${lines}${bar}</span>${s.agent || s.skill ? `<span class="sc-who">${s.agent ? esc(s.agent) : ''}${s.agent && s.skill ? ' · ' : ''}${s.skill ? esc(s.skill) : ''}</span>` : ''}${pending ? `<span class="sc-ask">${pending} asked</span>` : ''}${s.held ? `<span class="sc-ask sc-hold" title="Its prompt is written when that result is in">waits on ${esc((s.waitsOn || []).join(', '))}</span>` : ''}${s.result && s.result.met === false ? '<span class="sc-ask sc-miss" title="Its done-when was not met">not met</span>' : ''}${agentOn(task(), s)}</span>
      </span>
      <span class="sc-why" title="Expand for why">${o.next === s.id ? '<i class="sc-nx">NEXT</i>' : ''}${I.svg('why')}</span>
    </button>`;
  }

  // fit the timeline: rows share the height; cards go compact, then tight; never scroll
  function layoutLane() {
    const el = view();
    const lane = el && el.querySelector('.lane');
    if (!lane) return;
    lane.classList.remove('compact', 'tight');
    const rows = [...lane.querySelectorAll('.lrow')];
    if (!rows.length) return;
    const per = (lane.clientHeight - 10 * (rows.length - 1)) / rows.length;
    if (per < 70) lane.classList.add('compact');
    if (per < 46) lane.classList.add('tight');
    for (const nm of lane.querySelectorAll('.sc-name')) fitText(nm, 10.5, lane.classList.contains('compact') ? 13.5 : 14.5);
  }

  // curves from every step into the focus card
  function drawLinks(animate) {
    const el = view();
    if (!el) return;
    const body = el.querySelector('.tv-body'), svg = el.querySelector('.tv-links'), card = el.querySelector('.focus');
    if (!body || !svg || !card) return;
    const br = body.getBoundingClientRect(), fr = card.getBoundingClientRect();
    const cards = [...el.querySelectorAll('.scard')];
    svg.setAttribute('width', br.width); svg.setAttribute('height', br.height);
    svg.setAttribute('viewBox', `0 0 ${br.width} ${br.height}`);
    const x2 = fr.left - br.left - 2;
    const n = cards.length;
    const paths = cards.map((c, i) => {
      const r = c.getBoundingClientRect();
      const x1 = r.right - br.left, y1 = r.top + r.height / 2 - br.top;
      const y2 = fr.top - br.top + Math.min(fr.height * 0.5, 90) + (n > 1 ? (i / (n - 1) - 0.5) * Math.min(160, fr.height * 0.35) : 0);
      const dx = Math.max(24, (x2 - x1) * 0.55);
      const cls = [c.classList.contains('is-done') ? 'done' : '', c.classList.contains('sel') ? 'lit' : '', c.classList.contains('dim') ? 'dim' : ''].join(' ').trim();
      return `<path class="${cls}" data-a="${esc(c.dataset.step)}" d="M${x1},${y1} C${x1 + dx},${y1} ${x2 - dx},${y2} ${x2},${y2}"/>`;
    }).join('');
    svg.innerHTML = paths;
    if (animate && !reduce()) {
      svg.querySelectorAll('path').forEach((p, i) => {
        const len = p.getTotalLength();
        p.style.strokeDasharray = `${len}`;
        p.animate([{ strokeDashoffset: len }, { strokeDashoffset: 0 }], { duration: 560, delay: 280 + i * 35, easing: EASE, fill: 'backwards' }).onfinish = () => { p.style.strokeDasharray = ''; };
      });
    }
  }

  function fitText(box, min = 10.5, max = 15) {
    if (!box) return false;
    box.style.fontSize = `${max}px`;
    let fs = max;
    while (box.scrollHeight > box.clientHeight + 1 && fs > min) { fs -= 0.5; box.style.fontSize = `${fs}px`; }
    const over = box.scrollHeight > box.clientHeight + 1;
    box.classList.toggle('clipped', over);
    return over;
  }

  // ---------------------------------------------------------------- the focus card
  const tabs = (which, list) => `<div class="tabs" role="tablist">${list.map(([id, icon, label]) => `<button role="tab" class="tab${V.tab[which] === id ? ' on' : ''}" aria-selected="${V.tab[which] === id}" data-st="tab" data-which="${which}" data-tab="${id}">${I.svg(icon)}<span>${label}</span></button>`).join('')}</div>`;

  function focusHtml(t, s) {
    const cat = catOf(t);
    const st = s ? s.status : t.status;
    return `<section class="focus${s ? ' step' : ''}" style="--c:${cat.color};--s:${STATUS_C[st] || STATUS_C.todo};--t:${s ? langColor(s.lang) : cat.color}" aria-label="${s ? 'The step' : 'The task'}">
      ${s ? stepHead(t, s) : taskHead(t)}
      <div class="f-body">
        ${s ? tabs('step', [['why', 'why', 'Why and prompt'], ['code', 'code', 'Code'], ['change', 'pen', 'Changes you want']])
          : tabs('task', [['overview', 'steps', 'Overview'], ['code', 'code', 'Code'], ['history', 'forward', 'History'], ['plan', 'sparkle', stepsOf(t).length ? 'Re-plan steps' : 'Plan the steps']])}
        <div class="tab-body">${bodyHtml(t, s)}</div>
      </div>
    </section>`;
  }
  const bodyHtml = (t, s) => (s
    ? (V.tab.step === 'code' ? stepCode(t, s) : V.tab.step === 'change' ? stepChange(t, s) : stepWhy(t, s))
    : (V.tab.task === 'code' ? taskCode(t) : V.tab.task === 'plan' ? taskPlan(t) : V.tab.task === 'history' ? taskHistory(t) : taskOverview(t)));

  function taskHead(t) {
    return `<div class="f-head">
      <span class="f-kick">${I.status(t.status)} The task · ${esc(LABEL[t.status])}</span>
    </div>`;
  }

  // what happened on the task: the owner's own Claude Code thread (one session per task, resumed each
  // time) and what each sub-agent said and changed, in time order
  const HIST = { task: null, data: null, busy: false };
  function taskHistory(t) {
    if (HIST.task !== t.id || (!HIST.data && !HIST.busy)) { HIST.task = t.id; HIST.data = null; loadHistory(t); }
    const h = HIST.data;
    if (!h) return '<div class="ov"><p class="mut">Reading the thread…</p></div>';
    const when = at => (at ? new Date(at).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '');
    const rows = h.entries.map(e => `<li class="hs-${e.kind}${e.thread === 'owner' ? ' hs-own' : ''}"><span class="hs-who">${esc(e.who)}</span><span class="hs-at">${esc(when(e.at))}</span><span class="hs-text">${e.kind === 'tool' ? `<code>${esc(e.text)}</code>` : e.kind === 'log' ? `<pre class="hs-log">${esc(e.text)}</pre>` : md(e.text)}</span></li>`).join('');
    return `<div class="ov hist">
      <p class="mut small">${h.session ? `Thread <code>${esc(h.session.slice(0, 8))}…</code> · opened ${h.runs} time${h.runs === 1 ? '' : 's'} from this task` : 'No thread yet: Insert prompt into terminal starts one.'}${h.entries.length ? ` · ${h.entries.length} entries` : ''}</p>
      ${h.entries.length ? `<ul class="hs-list">${rows}</ul>` : '<p class="mut">Nothing yet. The owner thread and the sub-agent results show here as they happen.</p>'}
      <div class="btns"><button class="btn sm" data-st="hist-refresh">Refresh</button></div>
    </div>`;
  }
  async function loadHistory(t) {
    HIST.busy = true;
    try { HIST.data = await call('work.history', { taskId: t.id }); } catch (e) { HIST.data = { session: null, runs: 0, entries: [{ who: 'board', kind: 'failed', text: e.message || String(e) }] }; }
    HIST.busy = false;
    if (V.id === t.id && V.tab.task === 'history') redrawBody();
  }

  // the sub-agent on a step, from the flow's agents map
  function agentOn(t, s) {
    const a = api.flowAgents ? api.flowAgents()[t.id] : null;
    const d = a && a.drafts.filter(x => x.step === s.id).pop();
    if (!d) return '';
    const label = { sent: 'agent sent', running: 'agent working', passed: 'agent passed', merged: 'merged', failed: 'agent failed', stopped: 'agent stopped', rejected: 'rejected', denied: 'denied', gone: '' }[d.status] || d.status;
    return label ? `<span class="sc-agent st-${d.status}" title="${esc(d.name)}${d.branch ? ` · ${d.branch}` : ''}${d.said ? `\n${d.said}` : ''}"><i></i>${label}</span>` : '';
  }
  function taskOverview(t) {
    const est = t.estimate || {};
    return `<div class="ov">
      <div class="ov-text fit">
        ${t.detail ? `<p>${md(t.detail)}</p>` : '<p class="mut">No description yet. Add one with Edit.</p>'}
        ${t.doneWhen ? `<p class="ov-dw${t.goalMet === true ? ' is-met' : t.goalMet === false ? ' is-miss' : ''}">${I.svg('done')}<span><b>Done when${t.goalMet === true ? ' · met' : t.goalMet === false ? ' · not met' : stepsOf(t).length && stepsOf(t).every(x => x.status === 'done') ? ' · every step is done: is it met?' : ''}</b> ${md(t.doneWhen)}</span>
          <span class="ov-met" role="group" aria-label="Is the finish line met?"><button class="btn sm${t.goalMet === true ? ' on' : ''}" data-st="goal" data-met="yes" aria-pressed="${t.goalMet === true}">Met</button><button class="btn sm${t.goalMet === false ? ' on' : ''}" data-st="goal" data-met="no" aria-pressed="${t.goalMet === false}">Not met</button></span></p>` : ''}
        ${est.by && est.note ? `<p class="ov-note">${I.svg('sparkle')}<span>${esc(est.by)}: ${esc(est.note)}</span></p>` : ''}
      </div>
      ${nextHtml(t)}
      ${runHtml(t)}
      ${helpHtml(t)}
      <form class="ov-est" data-form="fl-estimate" data-id="${esc(t.id)}">
        <span>Estimate</span>
        <label><input type="number" name="lines" min="0" step="10" value="${est.lines ?? ''}" placeholder="—" aria-label="Estimated lines"> lines</label>
        <label><input type="number" name="hours" min="0" step="0.5" value="${est.hours ?? ''}" placeholder="—" aria-label="Estimated hours"> h</label>
        <button class="btn sm" type="submit">Save</button>
      </form>
    </div>`;
  }
  // the prompt into a terminal: Claude Code in the project with the brief in the clipboard, or the task as
  // MTOS sub-agent drafts and the MTOS window
  function runHtml(t) {
    if (t.status === 'done') return '';
    return `<div class="ov-run">
      <button class="btn primary sm" data-st="to-terminal" title="Open a terminal in the project with Claude Code started and this task's brief in the clipboard">${I.svg('terminal')} Insert prompt into terminal</button>
      ${api.hostKind === 'app' ? `<button class="btn sm" data-st="task-folder" title="Open this task's folder (its brief, steps, files and thread) in Explorer">${I.svg('copy')} Task folder</button>` : ''}
      <button class="btn sm mtos" data-st="to-mtos" title="Write the steps as MTOS sub-agent drafts and open MTOS"><img class="mtos-mark" src="connector.png" alt=""> Send to MTOS</button>
    </div>`;
  }
  function briefOf(t) {
    const steps = stepsOf(t).map((x, i) => `${i + 1}. [${x.status || 'todo'}] ${x.name}${x.prompt ? `\n   ${x.prompt.split('\n')[0]}` : ''}`).join('\n');
    return [`Task ${t.id}: ${t.name}`, t.role ? `Role: ${t.role}` : '', t.doneWhen ? `Done when: ${t.doneWhen}` : '', t.detail ? `\n${t.detail}` : '', steps ? `\nSteps:\n${steps}` : '', '\nWork in this repository. Read the project text first. Stay within the task; flag anything outside it instead of doing it.'].filter(Boolean).join('\n');
  }

  // repos and skills that raise the quality of the output: recommended for the task, searched on GitHub, or
  // the ones already installed. One click installs (a shallow clone into the project).
  const H = { kind: 'repos', mode: 'rec', q: '', items: null, inst: null, busy: false, err: '' };
  function helpHtml(t) {
    if (t.status === 'done') return '';
    const tab = (k, label) => `<button class="hp-tab${H.kind === k ? ' on' : ''}" data-st="hp-kind" data-kind="${k}">${label}</button>`;
    const seg = (m, label) => `<button class="hp-seg${H.mode === m ? ' on' : ''}" data-st="hp-mode" data-mode="${m}">${label}</button>`;
    let body;
    if (H.busy) body = '<p class="mut small">Looking…</p>';
    else if (H.err) body = `<p class="sw-res is-miss small">${esc(H.err)}</p>`;
    else if (H.mode === 'inst') {
      const inst = H.inst || { repos: [], skills: [] };
      const list = H.kind === 'repos' ? inst.repos : inst.skills;
      body = list.length ? `<ul class="hp-list">${list.map(x => `<li><span class="hp-name">${esc(x.name)}</span>${x.about ? `<span class="hp-about">${esc(x.about)}</span>` : ''}<span class="hp-meta mono">${esc(x.dir || x.where || '')}</span></li>`).join('')}</ul>`
        : `<p class="mut small">No ${H.kind === 'repos' ? 'repos in .throughline/repos' : 'skills in .claude/skills'} yet. Install one from Recommended or Search.</p>`;
    } else if (!H.items) body = `<p class="mut small">${H.mode === 'rec' ? 'Recommendations come from the task name and the languages of its steps.' : 'Search GitHub by name, topic or language.'}</p>`;
    else if (!H.items.length) body = '<p class="mut small">Nothing found. Try other words.</p>';
    else {
      const have = new Set(((H.inst || {})[H.kind] || []).map(x => x.name.toLowerCase()));
      body = `<ul class="hp-list">${H.items.map(x => `<li>
        <span class="hp-name"><a href="${esc(x.url)}" data-st="hp-open" data-url="${esc(x.url)}">${esc(x.name)}</a> <span class="hp-stars">★ ${x.stars >= 1000 ? `${Math.round(x.stars / 100) / 10}k` : x.stars}</span>${x.lang ? `<span class="hp-lang">${esc(x.lang)}</span>` : ''}</span>
        ${x.about ? `<span class="hp-about">${esc(x.about)}</span>` : ''}
        ${have.has(x.name.toLowerCase()) ? '<span class="hp-meta">installed</span>' : `<button class="btn sm" data-st="hp-install" data-name="${esc(x.name)}">Install</button>`}
      </li>`).join('')}</ul>`;
    }
    return `<div class="ov-help">
      <div class="hp-head"><span class="hp-tabs">${tab('repos', 'Repos')}${tab('skills', 'Skills')}</span><span class="hp-segs">${seg('rec', 'Recommended')}${seg('search', 'Search')}${seg('inst', 'Installed')}</span></div>
      ${H.mode === 'search' ? `<form class="hp-search" data-form="st-help-search"><input class="in" name="q" value="${esc(H.q)}" placeholder="${H.kind === 'repos' ? 'e.g. lit web components testing' : 'e.g. frontend review skill'}" aria-label="Search GitHub"><button class="btn sm" type="submit">Search</button></form>` : ''}
      ${H.mode === 'rec' && H.q ? `<p class="mut small hp-q">for “${esc(H.q)}”</p>` : ''}
      ${body}
    </div>`;
  }
  async function helpLoad(t) {
    H.busy = true; H.err = ''; redrawBody();
    try {
      if (!H.inst) H.inst = await call('help.installed');
      if (H.mode === 'rec') { const r = await call('help.recommend', { taskId: t.id, kind: H.kind }); H.q = r.q; H.items = r.items; }
      else if (H.mode === 'search' && H.q) { const r = await call('help.search', { q: H.q, kind: H.kind }); H.items = r.items; }
    } catch (e) { H.err = e.message || String(e); }
    H.busy = false; redrawBody();
  }

  function nextHtml(t) {
    const list = stepsOf(t);
    if (!list.length) return '';
    const o = ordered(list);
    const s = list.find(x => x.id === o.next);
    if (!s) return `<p class="ov-next done">${I.svg('done')}<span>Every step is done.</span></p>`;
    return `<button class="ov-next" data-st="pick" data-step="${esc(s.id)}">${I.svg('forward')}<span><b>Next: step ${o.label[s.id]}</b> ${esc(s.name)}</span></button>`;
  }

  function taskPlan(t) {
    const list = stepsOf(t);
    const busy = S.busy[`brk:${t.id}`];
    const goal = V.goal[t.id] !== undefined ? V.goal[t.id] : (t.stepsGoal || '');
    if (!S.st.claude.available) return '<p class="mut">Claude Code is not available here, so steps are added by hand (Add a step).</p>';
    return `<form class="plan-f" data-form="st-breakdown">
      <label class="f">${t.status === 'done' ? 'What should be better in this finished task?' : 'What do you want from this task?'}<textarea name="goal" data-goal="${esc(t.id)}" placeholder="${t.status === 'done' ? 'What is weak, what to redo, how you will judge it…' : 'What matters most, what to avoid, how you will judge it…'}">${esc(goal)}</textarea></label>
      <div class="btns"><button class="btn claude" type="submit"${busy ? ' disabled' : ''}>${I.svg('sparkle')} ${busy ? 'Claude is writing the steps…' : t.status === 'done' ? 'Improve this finished task with Claude' : !isDraft(t) ? 'Re-plan the unfinished steps with Claude' : 'Break into steps with Claude'}</button></div>
      <p class="small mut">${t.status === 'done'
        ? 'This task is finished, so nothing is spent on it until you ask. Claude then plans only the improvement, as new steps with prompts; what is done stays, and the task opens again. About $1–2.'
        : `6 to 12 small steps, each with the exact lines it changes and its own prompt.${list.some(x => x.status === 'done') ? ' Finished steps stay as they are: only the unfinished ones are written again.' : ''} A few minutes, about $1–2.`}</p>
      ${t.stepsNote ? `<p class="small fit"><b>Claude's approach</b> ${md(t.stepsNote)}</p>` : ''}
    </form>`;
  }

  function taskCode(t) {
    const notes = S.st.plan.changes.filter(c => c.tasks.includes(t.id));
    const paths = [...new Set(stepsOf(t).flatMap(s => s.files))];
    return codeView(notes, working(paths), [], `No code has changed for ${esc(t.id)} yet. Its change notes, and uncommitted edits to its steps' files, show here.`);
  }
  const working = paths => {
    const want = new Set(paths.map(p => p.toLowerCase()));
    return ((S.working && S.working.files) || []).filter(f => want.has(f.path.toLowerCase()));
  };

  function codeView(notes, wip, anchors, empty) {
    const chips = [];
    anchors.forEach((a, i) => chips.push({ key: `a:${i}`, kind: 'anchor', i, label: `${a.file.split('/').pop()}:${a.line}${a.end > a.line ? `–${a.end}` : ''}`, title: a.why || a.path || a.file, cls: a.missing ? 'missing' : 'place' }));
    for (const c of notes) for (const f of c.files) chips.push({ key: `c:${c.id}:${f.path}`, kind: 'cfile', change: c.id, path: f.path, label: `${f.path.split('/').pop()} +${f.added} −${f.removed}`, title: `${c.id}: ${c.title} · ${f.path}`, cls: 'changed' });
    for (const f of wip) chips.push({ key: `w:${f.path}`, kind: 'wfile', path: f.path, untracked: f.untracked, label: `${f.path.split('/').pop()} +${f.added} −${f.removed}`, title: `Uncommitted (anyone's edits): ${f.path}`, cls: 'wip' });
    V.chips = chips;
    if (!chips.length) return `<p class="mut">${empty}</p>`;
    if (!V.view || !chips.some(c => c.key === V.view.key)) V.view = chips[0];
    const group = (cls, label) => { const g = chips.filter(c => c.cls === cls || (cls === 'place' && c.cls === 'missing')); return g.length ? `<div class="cv-g"><span class="cv-h">${label}</span>${g.map(c => `<button class="cv-chip ${c.cls}${V.view.key === c.key ? ' on' : ''}" data-st="view" data-key="${esc(c.key)}" title="${esc(c.title)}">${esc(c.label)}</button>`).join('')}</div>` : ''; };
    return `<div class="cv">
      <div class="cv-chips">${group('place', 'Where the change goes')}${group('changed', 'Changed')}${group('wip', "Uncommitted · anyone's edits")}</div>
      <div class="cv-view"><p class="small mut">Reading the code…</p></div>
    </div>`;
  }

  async function fillViewer() {
    const el = view();
    const box = el && el.querySelector('.cv-view');
    if (!box || !V.view) return;
    const c = V.view;
    let rows = [], path = c.path, why = '', focus = 0, note = '';
    try {
      if (c.kind === 'anchor') {
        const t = task(), s = stepsOf(t).find(x => x.id === V.sel);
        const r = codeOf(refOf(t, s));
        const a = r && r.anchors ? r.anchors[c.i] : null;
        if (!a) { box.innerHTML = '<p class="small mut">Reading the code…</p>'; return; }
        if (a.missing) { box.innerHTML = `<p class="small mut"><code>${esc(a.file)}</code> is not in the project yet: this step creates it.${a.why ? ` ${esc(a.why)}` : ''}</p>`; return; }
        path = a.path; why = a.why;
        rows = a.lines.map(l => ({ n: l.n, s: l.s, cls: l.n >= a.line && l.n <= a.end ? 'hl' : '' }));
        focus = Math.max(0, rows.findIndex(x => x.cls));
        note = `${a.path}:${a.line}${a.end > a.line ? `–${a.end}` : ''}`;
      } else {
        if (!V.files[c.key]) V.files[c.key] = c.kind === 'cfile' ? call('change.patch', { id: c.change, path: c.path }).then(r => r.file) : call('git.workingFile', { path: c.path, untracked: !!c.untracked }).then(r => r.file);
        const f = await V.files[c.key];
        if (V.view !== c) return;
        if (!f || f.binary || !f.hunks || !f.hunks.length) { box.innerHTML = `<p class="small mut">${f && f.binary ? 'A binary file: no lines to show.' : 'No line changes to show.'}</p>`; return; }
        for (const h of f.hunks) {
          rows.push({ hunk: true, s: `@@ −${h.oldStart} +${h.newStart} @@ ${h.context || ''}` });
          for (const l of h.lines) rows.push({ n: l.n !== null ? l.n : l.o, s: l.s, cls: l.t === '+' ? 'a' : l.t === '-' ? 'd' : '', sign: l.t });
        }
        focus = Math.max(0, rows.findIndex(x => x.cls));
        note = `${c.path} · ${c.kind === 'cfile' ? c.change : 'uncommitted'}`;
      }
    } catch (e) { box.innerHTML = `<p class="small mut">${esc(e.message)}</p>`; return; }
    const first = rows.find(x => x.n) || { n: 1 };
    box.innerHTML = `<div class="cv-head"><button class="cv-open" data-act="open-line" data-path="${esc(path)}" data-line="${(rows[focus] && rows[focus].n) || first.n}" title="Open in VS Code">${I.svg('open')}<bdi>${esc(note)}</bdi><span>Open in VS Code</span></button>${why ? `<span class="cv-why">${esc(why)}</span>` : ''}</div>
      <div class="cv-rows"><table>${rows.map((x, i) => (x.hunk ? `<tr class="hh" data-i="${i}"><td colspan="3">${esc(x.s)}</td></tr>`
        : `<tr class="${x.cls}" data-i="${i}"><td class="no" data-act="open-line" data-path="${esc(path)}" data-line="${x.n}" title="Open in VS Code at line ${x.n}">${x.n}</td><td class="sg">${x.sign === '+' ? '+' : x.sign === '-' ? '−' : ''}</td><td>${esc(x.s) || ' '}</td></tr>`)).join('')}</table></div>`;
    const wrap = box.querySelector('.cv-rows');
    const trs = [...wrap.querySelectorAll('tr')];
    if (wrap.scrollHeight > wrap.clientHeight + 1 && trs.length) {
      const start = Math.max(0, focus - 3);
      trs.forEach((tr, i) => { if (i < start) tr.hidden = true; });
      wrap.insertAdjacentHTML('beforeend', '<button class="cv-more" data-act="open-line"></button>');
      const more = wrap.querySelector('.cv-more');
      let end = trs.length;
      while (end > start + 1 && wrap.scrollHeight > wrap.clientHeight + 1) trs[--end].hidden = true;
      const hidden = start + (trs.length - end);
      const at = (rows[end] && rows[end].n) || (rows[start] && rows[start].n) || first.n;
      Object.assign(more.dataset, { path, line: String(at) });
      more.textContent = `${hidden} more line${hidden === 1 ? '' : 's'} · open in VS Code to see them all`;
    }
  }

  // ---------------------------------------------------------------- an expanded step
  function stepHead(t, s) {
    const list = stepsOf(t);
    const o = ordered(list);
    const n = nums(t).byStep[s.id] || { added: 0, removed: 0, from: 'none' };
    const helper = (kind, name) => { const h = V.helpers && V.helpers[kind].find(x => x.name === name); return h ? ` title="${esc(h.about)}"` : ''; };
    // the free prompt checks the board counts (SUB.promptFlags, sent with the state)
    const fl = !s.draft && !s.held && S.st.promptFlags ? S.st.promptFlags[refOf(t, s)] : null;
    const flags = fl ? `<span class="chipx${fl.long ? ' is-warn' : ''}" title="The step-prompter skill asks for 120 to ${S.st.wordLimit || 400} words">${fmt(fl.words)} words</span>${fl.lineNumbers ? `<span class="chipx is-warn" title="Line numbers go stale when the file changes. The prompt should name the function or heading; line numbers belong in the code places.">${fl.lineNumbers} line number${fl.lineNumbers === 1 ? '' : 's'} quoted</span>` : ''}` : '';
    return `<div class="f-head">
      <div class="f-row"><button class="back" data-st="desel" title="Back to the task (Esc)">${I.svg('back')} Task</button>
        <span class="f-kick">${I.status(s.status)} Step ${o.label[s.id]} of ${list.length} · ${esc(refOf(t, s))}</span>
        <span class="f-acts">
          ${s.draft ? '<span class="lh-draft">draft</span>' : `<select class="f-sel" data-st="status" aria-label="Step status">${['todo', 'active', 'done'].map(x => `<option value="${x}"${x === s.status ? ' selected' : ''}>${STEP_LABEL[x]}</option>`).join('')}</select>`}
          <button class="tb sm" data-st="${s.draft ? 'keep' : 'edit'}" title="${s.draft ? 'Save the steps so you can edit them' : 'Edit the step'}">${I.svg('edit')}<span>${s.draft ? 'Keep and edit' : 'Edit'}</span></button>
          <button class="tb sm" data-st="copy" title="Copy the prompt">${I.svg('copy')}<span>Copy prompt</span></button>
        </span></div>
      <h2 class="fit">${esc(s.name)}</h2>
      <div class="f-chips">
        <span class="chipx">${n.from === 'none' ? 'no size yet' : `<em class="pa">+${fmt(n.added)}</em> <em class="pd">−${fmt(n.removed)}</em> ${n.from === 'estimate' ? 'est.' : 'lines'}`}</span>
        <span class="chipx"><i class="ld" style="background:${langColor(s.lang)}"></i>${esc(s.lang || 'Other')}</span>
        <span class="chipx"${helper('agents', s.agent)}>${s.agent ? `agent <b>${esc(s.agent)}</b>` : 'main session'}</span>
        ${s.skill ? `<span class="chipx"${helper('skills', s.skill)}>skill <b>${esc(s.skill)}</b></span>` : ''}
        ${flags}
      </div>
      ${askRow(t, s)}
    </div>`;
  }

  // Marked done just now: two quick questions, saved as the owner's result. Claude's answers, if it gave
  // any, start pressed, so one click confirms them. Skip hides the row.
  function askRow(t, s) {
    const ref = refOf(t, s);
    if (s.draft || s.status !== 'done' || !V.ask[ref]) return '';
    const r = s.result || {};
    const cur = { met: r.met === true ? 'yes' : r.met === false ? 'no' : '', fault: r.fault || '' };
    const pick = (k, v, label, warn) => `<button type="button" class="btn sm${warn ? ' warn' : ''}${cur[k] === v ? ' on' : ''}" data-st="ask" data-k="${k}" data-v="${v}" aria-pressed="${cur[k] === v}">${label}</button>`;
    return `<div class="sw-ask" role="group" aria-label="How did ${esc(ref)} go?">
      <span class="sw-ask-q">Check met?</span><span class="sw-ask-g">${pick('met', 'yes', 'yes')}${pick('met', 'no', 'no', true)}</span>
      <span class="sw-ask-q">Prompt</span><span class="sw-ask-g">${Object.entries(FAULT_LABEL).map(([v, label]) => pick('fault', v, label, v !== 'none')).join('')}</span>
      <span class="sw-ask-go"><button type="button" class="btn primary sm" data-st="ask-save">Save</button><button type="button" class="btn ghost sm" data-st="ask-skip">Skip</button></span>
    </div>`;
  }

  function stepWhy(t, s) {
    const list = stepsOf(t);
    const open = s.held ? (s.waitsOn || []).filter(id => (list.find(x => x.id === id) || {}).status !== 'done') : [];
    const busy = S.busy[`ref:${refOf(t, s)}`];
    const held = s.held ? `<div class="sw-hold"><p><b>Not written yet.</b> What this step does depends on the result of ${esc((s.waitsOn || []).join(', '))}, so its prompt is written when that result is in, not from a guess.</p>
        ${open.length ? `<span class="small">Waiting for ${esc(open.join(', '))} to finish.</span>`
          : S.st.claude.available ? `<button class="btn claude" data-st="write-held"${busy ? ' disabled' : ''}>${I.svg('sparkle')} ${busy ? 'Claude is writing it…' : 'Write it from the result'}</button>` : '<span class="small">The result is in: write the prompt with Edit.</span>'}</div>` : '';
    const r = s.result;
    const res = r ? `<p class="sw-res${r.met === true ? ' is-met' : r.met === false ? ' is-miss' : ''}"><b>Result${r.met === true ? ' · done-when met' : r.met === false ? ' · done-when not met' : ''}${r.by ? ` · said by ${esc(r.by === 'check' ? 'the check command' : r.by)}` : ''}${r.fault ? ` · prompt ${FAULT_LABEL[r.fault] || r.fault}` : ''}</b> ${esc(r.text || '')}${r.check ? `<br><span class="small mut">Check ran ${esc(when(r.check.at))}, exit ${r.check.code === null ? 'none (did not finish)' : r.check.code}</span>` : ''}</p>` : '';
    // the check command: the board runs it on the owner's click and records met from its exit code
    const ver = s.verify && !s.draft ? `<p class="sw-verify"><span class="small mut">Check command</span> <code>${esc(s.verify)}</code> <button class="btn ghost sm" data-st="verify"${busy ? ' disabled' : ''}>Run the check</button></p>` : '';
    return `<div class="sw">
      ${held || (s.prompt ? `<p class="sw-why">${esc(lead(s.prompt))}</p>` : `<div class="sw-empty"><p class="sw-why">No prompt yet.</p>${S.st.claude.available ? `<button class="btn primary sw-write" data-st="write-held"${busy ? ' disabled' : ''}>${I.svg('sparkle')} ${busy ? 'Claude is writing it…' : 'Write the prompt with Claude'}</button>` : ''}<span class="small mut">or write it yourself with Edit</span></div>`)}
      <div class="sw-head"><span class="small mut">${s.prompt ? `Prompt · ${s.promptBy ? `by ${esc(s.promptBy)} · ` : ''}${esc(when(s.promptAt))} · version ${(s.history || []).length + 1}` : ''}</span>
        <span>${(s.history || []).length ? '<button class="btn ghost sm" data-st="undo">Undo last rewrite</button>' : ''}${!s.draft && s.status !== 'todo' ? `<button class="btn ghost sm" data-st="result">${r ? 'Edit the result' : 'Add the result'}</button>` : ''}<button class="btn ghost sm" data-st="whole" hidden>Show it all</button></span></div>
      <pre class="prompt fit" tabindex="0">${esc(s.prompt || '')}</pre>
      <div class="sw-foot">${s.checks.length ? `<ul class="sh-checks">${s.checks.map(c => `<li>${md(c)}</li>`).join('')}</ul>` : ''}${ver}${res}</div>
    </div>`;
  }

  // What came of a step, written back by the agent or typed here. The steps
  // after it are written from this.
  function resultDialog(t, s) {
    const r = s.result || {};
    dialog(`${head(`Result of ${refOf(t, s)}`, 'Step')}
      <p class="muted small">One or two lines: what came of the step, and anything that was done beyond its prompt. Steps that wait on this one are written from it.</p>
      <label class="f">What came of it<textarea name="text" rows="4" maxlength="600" placeholder="What was found or changed, and what was added beyond the prompt">${esc(r.text || '')}</textarea></label>
      <label class="f">Was its done-when met?<select class="in" name="met"><option value="">not said</option><option value="yes"${r.met === true ? ' selected' : ''}>met</option><option value="no"${r.met === false ? ' selected' : ''}>not met</option></select></label>
      <label class="f">What was wrong with the prompt?<select class="in" name="fault"><option value="">not said</option>${Object.entries(FAULT_LABEL).map(([v, label]) => `<option value="${v}"${r.fault === v ? ' selected' : ''}>${label}</option>`).join('')}</select></label>
      <div class="btns"><span style="flex:1"></span><button class="btn ghost" value="cancel" formnovalidate>Cancel</button><button class="btn primary" value="save">Save the result</button></div>`,
    async f => {
      const m = val(f, 'met');
      await call('subtask.result', { taskId: t.id, stepId: s.id, text: val(f, 'text').trim(), met: m === 'yes' ? true : m === 'no' ? false : null, fault: val(f, 'fault') || undefined });
      toast(`Result of ${refOf(t, s)} saved`);
      return reload();
    });
  }

  function stepCode(t, s) {
    if (s.draft) {
      const notes = S.st.plan.changes.filter(c => (s.change ? c.id === s.change : c.tasks.includes(t.id)));
      return codeView(notes, working(s.files), [], "No code has changed for this task yet. Claude's breakdown points at the exact lines each step changes.");
    }
    const ref = refOf(t, s);
    const r = codeOf(ref);
    if (!r) return '<p class="small mut">Reading the code…</p>';
    const anchors = r.anchors || [];
    const notes = S.st.plan.changes.filter(c => (c.steps || []).includes(ref));
    const paths = [...s.files, ...anchors.filter(a => a.path && !a.missing).map(a => a.path)];
    return codeView(notes, working(paths), anchors, 'The prompt names no lines yet. Ask Claude to rewrite it and it will point at the exact lines.');
  }

  function stepChange(t, s) {
    if (s.draft) {
      if (t.status === 'done') {
        return `<div class="sw-draft"><p>This task is finished, so no Claude usage is spent on it: these steps are the board's own record of what was done. If something in it should be better, ask for an improvement and Claude plans only that, with steps and prompts.</p>
          <div class="btns">${S.st.claude.available ? `<button class="btn claude" data-st="breakdown">${I.svg('sparkle')} Improve with Claude</button>` : ''}<button class="btn" data-st="keep">${I.svg('done')} Keep these steps</button></div></div>`;
      }
      return `<div class="sw-draft"><p>These steps are a draft the board made from the task. Keep them to edit them and ask for changes, or let Claude break the task down properly: it reads the code and writes fuller steps with the exact lines.</p>
        <div class="btns">${S.st.claude.available ? `<button class="btn claude" data-st="breakdown">${I.svg('sparkle')} Break down with Claude</button>` : ''}<button class="btn" data-st="keep">${I.svg('done')} Keep these steps</button></div></div>`;
    }
    // a finished step is left as it is until the owner asks to improve it
    if ((s.status === 'done' || t.status === 'done') && !V.improve[refOf(t, s)]) {
      return `<div class="sw-done"><p><b>${s.status === 'done' ? 'This step is finished.' : 'This step belongs to a finished task.'}</b> Its prompt is left as it is, so nothing is spent on rewriting it.</p>
        <p class="small">If the result should be better, open it again: say what to redo or improve and Claude rewrites the prompt for that.</p>
        <div class="btns"><button class="btn" data-st="improve-step">${I.svg('edit')} Improve this finished step</button></div></div>`;
    }
    const ref = refOf(t, s);
    const busy = S.busy[`ref:${ref}`];
    const reqs = s.requests.slice().reverse().slice(0, 4).map(r => `<li class="${r.applied ? 'in' : 'wait'}"><span class="tag">${r.applied ? 'in the prompt' : 'waiting'}</span><span class="rt" title="${esc(r.text)}">${esc(r.text)}</span>${r.applied ? '' : `<button class="btn ghost sm" type="button" data-st="drop-req" data-at="${esc(r.at)}" aria-label="Remove this request">${I.svg('x')}</button>`}</li>`).join('');
    return `<form class="sh-ask" data-form="st-request">
      <p class="small">Say what should be different in this step. Claude rewrites the prompt with your changes and checks them against the code.</p>
      <textarea name="text" data-draft="${esc(ref)}" placeholder="For example: reuse the font the menus already load; keep the old music; add a test for an empty roster">${esc(V.drafts[ref] || '')}</textarea>
      <div class="btns">
        ${S.st.claude.available ? `<button class="btn claude" value="claude"${busy ? ' disabled' : ''}>${I.svg('sparkle')} ${busy ? 'Claude is rewriting…' : 'Rewrite with Claude'}</button>` : ''}
        <button class="btn" value="append"${busy ? ' disabled' : ''}>Add as written</button>
        <button class="btn ghost" value="save"${busy ? ' disabled' : ''}>Save for later</button>
      </div>
      ${reqs ? `<ul class="sh-reqs">${reqs}</ul>` : ''}
      ${s.note ? `<p class="small fit"><b>Last rewrite</b> ${md(s.note)}</p>` : ''}
    </form>`;
  }

  async function loadCode(t, s) {
    const ref = refOf(t, s);
    if (V.code[ref]) return;
    const c = V.code[ref] = { result: null };
    c.promise = call('code.forStep', { taskId: t.id, stepId: s.id }).then(r => { c.result = r; }, e => { c.result = { error: e.message, anchors: [], files: [] }; });
    await c.promise;
    if (V.code[ref] === c && V.sel === s.id && V.tab.step === 'code') redrawBody();
  }
  const codeOf = ref => (V.code[ref] && V.code[ref].result) || null;

  // ---------------------------------------------------------------- related tasks, down the left fifth
  function relatedOf(t) {
    const p = S.st.plan;
    const ord = (a, b) => a.start - b.start || a.end - b.end || p.tasks.indexOf(a) - p.tasks.indexOf(b);
    const chain = p.tasks.filter(x => x.cat === t.cat).sort(ord);
    const i = chain.indexOf(t);
    const before = (t.after && t.after.length ? t.after.map(id => p.tasks.find(x => x.id === id)) : [chain[i - 1]]).filter(Boolean);
    const after = p.tasks.filter(x => x !== t && ((x.after && x.after.includes(t.id)) || (!(x.after && x.after.length) && chain[i + 1] === x))).sort(ord);
    const seen = new Set([t.id, ...before.map(x => x.id), ...after.map(x => x.id)]);
    const sameDay = p.tasks.filter(x => !seen.has(x.id) && x.start <= t.end && x.end >= t.start).sort(ord);
    for (const x of sameDay) seen.add(x.id);
    return { before, after, sameDay, sameKind: chain.filter(x => !seen.has(x.id)) };
  }
  function miniHtml(x, here) {
    const cat = catOf(x);
    const subs = x.subtasks || [];
    const steps = subs.length ? `${subs.filter(y => y.status === 'done').length}/${subs.length}` : '';
    return `<button class="rl-task is-${x.status}${here ? ' here' : ''}"${here ? ' aria-current="true"' : ` data-st="goto" data-id="${esc(x.id)}"`} title="${esc(`${x.id} · ${x.name} · ${LABEL[x.status]}`)}" style="--c:${cat.color}">
      <span class="rl-ic">${I.svg(I.kind(cat))}</span>
      <span class="rl-tx"><span class="rl-k">${I.status(x.status)}${esc(x.id)} · ${esc(days(x))}${steps ? ` · ${steps} steps` : ''}</span><span class="rl-n">${esc(x.name)}</span></span>
    </button>`;
  }
  function railHtml(t) {
    const r = relatedOf(t);
    const group = (label, list, empty) => `<div class="rl-g"><span class="rl-h">${label}</span>${list.length ? list.map(x => miniHtml(x)).join('') : `<p class="rl-none">${empty}</p>`}</div>`;
    const more = r.sameKind.slice(0, 6);
    return `<nav class="st-rail" aria-label="Tasks related to ${esc(t.id)}">
      <button class="rl-back" data-st="close" title="Back (Esc)">${I.svg('back')}<span class="st-brand">${I.mark}Throughline</span></button>
      ${group('Comes before', r.before, 'Nothing: it can start at once.')}
      <div class="rl-g"><span class="rl-h">This task</span>${miniHtml(t, true)}</div>
      ${group('Leads to', r.after, 'Nothing waits on it.')}
      ${r.sameDay.length ? group(`Also on ${esc(days(t))}`, r.sameDay, '') : ''}
      ${more.length ? group(`More ${esc(catOf(t).name)}`, more, '') : ''}
    </nav>`;
  }
  // the rail never scrolls: drop the last groups' tasks until it fits
  function fitRail() {
    const rail = view() && view().querySelector('.st-rail');
    if (!rail) return;
    const items = [...rail.querySelectorAll('.rl-g:nth-last-child(-n+2) .rl-task:not(.here)')].reverse();
    for (const it of items) { if (rail.scrollHeight <= rail.clientHeight + 1) break; it.hidden = true; }
  }

  function linksDialog(t) {
    const r = relatedOf(t);
    const current = t.after && t.after.length ? t.after : r.before.map(x => x.id);
    dialog(`${head(`What comes before ${t.id}?`, 'Links')}
      <p class="muted">These tasks lead into <b>${esc(t.name)}</b>. With no choice, a task follows the one before it in its kind of work.</p>
      ${api.taskPicks(S.st.plan, 'after', current, { label: 'Comes after' })}
      <div class="btns"><button class="btn ghost" value="default" formnovalidate>Use the default order</button><span style="flex:1"></span>
        <button class="btn ghost" value="cancel" formnovalidate>Cancel</button><button class="btn primary" value="save">Save links</button></div>`,
    async (f, action) => {
      const after = action === 'default' ? [] : checked(f, 'after').filter(x => x !== t.id);
      await call('task.upsert', { task: { id: t.id, name: t.name, after } });
      toast(after.length ? `${t.id} now comes after ${after.join(', ')}` : `${t.id} follows the default order`);
      return reload();
    });
  }

  // ---------------------------------------------------------------- render
  function render(opts = {}) {
    const t = task();
    if (!t) { close(true); return; }
    if (V.sel && !stepsOf(t).find(s => s.id === V.sel)) V.sel = null;
    let el = view();
    const fresh = !el;
    if (!el) {
      el = document.createElement('div');
      el.className = 'st-view';
      el.setAttribute('role', 'dialog');
      el.setAttribute('aria-modal', 'true');
      document.body.appendChild(el);
      document.body.classList.add('st-open');
    }
    el.setAttribute('aria-label', `${t.id}: ${t.name}`);
    const keep = keepFocus(el);
    const s = V.sel && stepsOf(t).find(x => x.id === V.sel);
    el.classList.toggle('rail-open', !!S.ui.railOpen);
    el.innerHTML = `${railHtml(t)}
      <button class="btn ghost sm rail-tgl" data-st="rail" title="${S.ui.railOpen ? 'Hide related tasks' : 'Show related tasks'}">${S.ui.railOpen ? '◀ Related' : '▶ Related'}</button>
      <div class="tv">${headerHtml(t)}${summaryHtml(t)}
        <div class="tv-body">
          ${laneHtml(t)}
          <svg class="tv-links" aria-hidden="true"></svg>
          ${focusHtml(t, s)}
        </div>
      </div>`;
    fitRail();
    layoutLane();
    afterBody();
    drawLinks(fresh || opts.animate);
    restoreFocus(el, keep);
    if (s && !s.draft) loadCode(t, s);
    return fresh;
  }
  function afterBody() {
    const el = view();
    if (!el) return;
    for (const f of el.querySelectorAll('.focus .fit')) {
      const over = fitText(f, 10.5, f.classList.contains('prompt') ? 13 : f.tagName === 'H2' ? 20 : 15);
      if (f.classList.contains('prompt')) { const b = el.querySelector('[data-st="whole"]'); if (b) b.hidden = !over; }
    }
    if (el.querySelector('.cv-view')) fillViewer();
  }
  function redrawBody() {
    const el = view(), t = task();
    if (!el || !t) return;
    const s = V.sel && stepsOf(t).find(x => x.id === V.sel);
    const body = el.querySelector('.tab-body');
    if (!body) { render(); return; }
    body.innerHTML = bodyHtml(t, s);
    afterBody();
  }
  function keepFocus(el) {
    const a = document.activeElement;
    return a && el.contains(a) && (a.dataset.draft || a.dataset.goal) ? { sel: a.dataset.draft ? `[data-draft="${CSS.escape(a.dataset.draft)}"]` : `[data-goal="${CSS.escape(a.dataset.goal)}"]`, s: a.selectionStart, e: a.selectionEnd } : null;
  }
  function restoreFocus(el, k) {
    if (!k) return;
    const f = el.querySelector(k.sel);
    if (f) { f.focus({ preventScroll: true }); try { f.setSelectionRange(k.s, k.e); } catch { /* not text */ } }
  }

  // ---------------------------------------------------------------- motion
  function animateOpen(fromRect) {
    const el = view();
    if (!el || reduce()) return;
    el.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 200, easing: 'ease-out' });
    const card = el.querySelector('.focus');
    if (card && fromRect && fromRect.width) {
      const r = card.getBoundingClientRect();
      card.animate([
        { transform: `translate(${fromRect.left - r.left}px, ${fromRect.top - r.top}px) scale(${fromRect.width / r.width}, ${fromRect.height / r.height})` },
        { transform: 'none' },
      ], { duration: 480, easing: EASE });
      for (const p of card.children) p.animate([{ opacity: 0 }, { opacity: 0, offset: 0.5 }, { opacity: 1 }], { duration: 520, easing: 'ease-out' });
    }
    el.querySelectorAll('.lrow, .lane-cta').forEach((p, i) => p.animate([{ opacity: 0, transform: 'translateY(14px)' }, { opacity: 1, transform: 'none' }], { duration: 360, delay: 120 + i * 45, easing: EASE, fill: 'backwards' }));
    el.querySelectorAll('.tile').forEach((p, i) => p.animate([{ opacity: 0, transform: 'translateY(-8px)' }, { opacity: 1, transform: 'none' }], { duration: 320, delay: 80 + i * 40, easing: EASE, fill: 'backwards' }));
    const rail = el.querySelector('.st-rail');
    if (rail) rail.animate([{ transform: 'translateX(-24px)', opacity: 0 }, { transform: 'none', opacity: 1 }], { duration: 380, delay: 60, easing: EASE, fill: 'backwards' });
  }
  function animateSwap() {
    const el = view();
    if (!el || reduce()) return;
    const card = el.querySelector('.focus');
    if (card) for (const [i, p] of [...card.children].entries()) p.animate([{ opacity: 0, transform: 'translateY(10px)' }, { opacity: 1, transform: 'none' }], { duration: 260, delay: i * 50, easing: EASE, fill: 'backwards' });
  }
  function animateTab() {
    const b = view() && view().querySelector('.tab-body');
    if (b && !reduce()) b.animate([{ opacity: 0, transform: 'translateY(8px)' }, { opacity: 1, transform: 'none' }], { duration: 220, easing: EASE });
  }

  async function open(id, srcEl) {
    const switching = !!V.id && !!view();
    V.id = id; V.sel = null; V.type = null; V.view = null; V.code = {}; V.files = {};
    V.tab = { task: 'overview', step: 'why' };
    const t = task();
    if (t && !stepsOf(t).length && !t.detail) V.tab.task = 'plan';
    const rect = srcEl && srcEl.getBoundingClientRect ? srcEl.getBoundingClientRect() : null;
    render();
    if (switching) animateSwap(); else animateOpen(rect);
    if (!V.helpers) { try { V.helpers = await call('helpers.list'); } catch { V.helpers = { agents: [], skills: [] }; } }
    H.items = null; H.inst = null; H.err = ''; H.mode = 'rec';
    if (t && t.status !== 'done') helpLoad(t);
  }

  function close(quiet) {
    const el = view();
    const id = V.id;
    if (id && api.onClose) api.onClose(id);
    V.id = null; V.sel = null;
    document.body.classList.remove('st-open');
    if (!el) return;
    if (quiet || reduce()) { el.remove(); return; }
    const card = el.querySelector('.focus');
    const shape = id && document.querySelector(`#flow-view .fl-shape[data-id="${CSS.escape(id)}"]`);
    const to = shape && shape.getBoundingClientRect();
    if (card && to && to.width) {
      const r = card.getBoundingClientRect();
      card.animate([{ transform: 'none' }, { transform: `translate(${to.left - r.left}px, ${to.top - r.top}px) scale(${to.width / r.width}, ${to.height / r.height})` }], { duration: 340, easing: EASE, fill: 'forwards' });
    }
    el.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 300, delay: 60, easing: 'ease-in', fill: 'forwards' }).onfinish = () => el.remove();
  }

  function refresh() { if (V.id) render(); }
  function workingChanged() {
    if (!V.id) return;
    V.code = {}; V.files = {};
    if ((V.sel ? V.tab.step : V.tab.task) === 'code') redrawBody();
  }
  function pick(id) {
    V.sel = V.sel === id ? null : id;
    V.view = null;
    render();
    animateSwap();
  }

  // ---------------------------------------------------------------- copy
  async function copyText(text) {
    try { await navigator.clipboard.writeText(text); return true; } catch { /* fall back */ }
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed'; ta.style.left = '-9999px';
    document.body.appendChild(ta);
    ta.select();
    let ok = false;
    try { ok = document.execCommand('copy'); } catch { ok = false; }
    ta.remove();
    return ok;
  }
  function showText(title, text) {
    dialog(`${head(title, 'Prompt')}<textarea class="mono" rows="22" readonly style="width:100%">${esc(text)}</textarea>
      <div class="btns"><span style="flex:1"></span><button class="btn primary" value="cancel">Done</button></div>`, async () => {}, { wide: true });
  }
  async function copyPrompt(stepId) {
    const t = task();
    let text;
    if (isDraft(t)) {
      const list = stepsOf(t);
      text = stepId ? draftText(t, list.find(s => s.id === stepId)) : [`Work through "${t.name}" (${t.id}) one step at a time, checking each before the next.`, ...list.map((s, i) => `## Step ${i + 1}: ${s.name}${s.status === 'done' ? ' (already done)' : ''}\n\n${draftText(t, s)}`)].join('\n\n');
    } else ({ text } = await call('subtask.prompt', { taskId: t.id, stepId }));
    if (await copyText(text)) { toast(stepId ? `Prompt for ${t.id}.${stepId} copied. Paste it into Claude Code.` : `All ${stepsOf(t).length} prompts of ${t.id} copied, in order.`); return; }
    showText('Copy this prompt', text);
  }

  // ---------------------------------------------------------------- edit a step
  function editDialog(stepId, focus) {
    const t = task();
    const list = stepsOf(t);
    const i = list.findIndex(x => x.id === stepId);
    const s = i >= 0 ? list[i] : { name: '', files: [], lang: '', agent: '', skill: '', prompt: '', checks: [], status: 'todo' };
    const others = list.filter(x => x.id !== stepId);
    const cur = i >= 0 ? preds(list, i) : (list.length ? [list[list.length - 1].id] : []);
    const H = V.helpers || { agents: [], skills: [] };
    const langs = [...new Set([...Object.keys(LANG), ...list.map(x => x.lang).filter(Boolean)])];
    const anchorText = (s.anchors || []).map(a => `${a.file}:${a.line}${a.end > a.line ? `-${a.end}` : ''}${a.why ? ` ${a.why}` : ''}`).join('\n');
    const d = dialog(`${head(i >= 0 ? `Edit step ${t.id}.${stepId}` : `Add a step to ${t.id}`, 'Step')}
      <label class="f">What the step does<input type="text" name="name" required maxlength="140" value="${esc(s.name)}" placeholder="Start with a verb: Draw the logo in code"></label>
      <div class="grid4">
        <label class="f">Type of coding<input type="text" name="lang" list="st-dl-lang" value="${esc(s.lang)}" placeholder="from the files"></label>
        <label class="f">Agent<input type="text" name="agent" list="st-dl-agent" value="${esc(s.agent)}" placeholder="main session"></label>
        <label class="f">Skill<input type="text" name="skill" list="st-dl-skill" value="${esc(s.skill)}" placeholder="none"></label>
        <label class="f">Status<select class="in" name="status">${['todo', 'active', 'done'].map(x => `<option value="${x}"${x === s.status ? ' selected' : ''}>${STEP_LABEL[x]}</option>`).join('')}</select></label>
      </div>
      <div class="grid4">
        <label class="f">Lines it adds (est.)<input type="number" name="added" min="0" step="1" value="${s.est ? s.est.added : ''}"></label>
        <label class="f">Lines it deletes (est.)<input type="number" name="removed" min="0" step="1" value="${s.est ? s.est.removed : ''}"></label>
      </div>
      ${others.length ? `<div class="f"><span class="k">Comes after</span><div class="picks" role="group" aria-label="Comes after">${others.map(o => `<label><input type="checkbox" name="after" value="${esc(o.id)}"${cur.includes(o.id) ? ' checked' : ''}><span class="pid">${esc(o.id)}</span><span>${esc(o.name)}</span></label>`).join('')}</div></div>` : ''}
      <label class="f">Files it creates or changes, one per line<textarea name="files" rows="3" class="mono">${esc(s.files.join('\n'))}</textarea></label>
      <label class="f">Where the change goes, one per line: <code>path:line</code> or <code>path:first-last</code>, then why<textarea name="anchors" rows="3" class="mono">${esc(anchorText)}</textarea></label>
      <label class="f">Prompt<textarea name="prompt" rows="12" class="mono">${esc(s.prompt)}</textarea></label>
      <label class="f">Done when, one check per line<textarea name="checks" rows="3">${esc(s.checks.join('\n'))}</textarea></label>
      <label class="f">Check command: one line, run from the project folder, exit 0 means met (the board runs it only when you click Run the check)<input class="in mono" name="verify" value="${esc(s.verify || '')}" maxlength="300" placeholder="npm test -- test/thing.test.js"></label>
      <datalist id="st-dl-lang">${langs.map(l => `<option value="${esc(l)}">`).join('')}</datalist>
      <datalist id="st-dl-agent">${H.agents.map(a => `<option value="${esc(a.name)}">${esc(trunc(a.about || '', 80))}</option>`).join('')}</datalist>
      <datalist id="st-dl-skill">${H.skills.map(a => `<option value="${esc(a.name)}">${esc(trunc(a.about || '', 80))}</option>`).join('')}</datalist>
      <div class="btns">${i >= 0 ? '<button class="btn danger" value="delete" formnovalidate>Delete step</button>' : ''}<span style="flex:1"></span>
        <button class="btn ghost" value="cancel" formnovalidate>Cancel</button><button class="btn primary" value="save">Save step</button></div>`,
    async (f, action) => {
      if (action === 'delete') {
        await call('subtask.remove', { taskId: t.id, stepId });
        V.sel = null;
        toast(`Step ${t.id}.${stepId} deleted`);
        return reload();
      }
      const num = n => (val(f, n) === '' ? null : +val(f, n));
      const est = num('added') === null && num('removed') === null ? null : { added: num('added') || 0, removed: num('removed') || 0 };
      const anchors = val(f, 'anchors').split(/\r?\n/).map(l => /^\s*([^\s:]+(?:[^:]*?)):(\d+)(?:\s*[-–]\s*(\d+))?\s*(.*)$/.exec(l)).filter(Boolean)
        .map(m => ({ file: m[1].trim(), line: +m[2], end: +(m[3] || m[2]), why: m[4].trim() }));
      const step = {
        id: i >= 0 ? stepId : undefined, name: val(f, 'name').trim(), lang: val(f, 'lang').trim(), agent: val(f, 'agent').trim(), skill: val(f, 'skill').trim(),
        status: val(f, 'status'), files: val(f, 'files'), prompt: val(f, 'prompt'), checks: val(f, 'checks'), verify: val(f, 'verify').trim(), after: checked(f, 'after'), anchors,
      };
      if (est) step.est = est;
      const { id } = await call('subtask.upsert', { taskId: t.id, step });
      if (i >= 0 && s.status !== 'done' && step.status === 'done') V.ask[`${t.id}.${id}`] = true; // finished here: the two questions
      V.sel = id;
      V.code = {};
      toast(i >= 0 ? `Step ${t.id}.${id} saved` : `Step ${t.id}.${id} added`);
      return reload();
    }, { wide: true });
    if (focus) { const el = d.querySelector(`[name="${focus}"]`); if (el) el.focus(); }
  }

  // save the drafted steps as the task's own
  async function keepDrafts(t) {
    const list = draftsOf(t);
    const at = V.sel;
    await call('subtask.keepDrafts', { taskId: t.id, steps: list.map(s => ({ id: s.id, name: s.name, status: s.status, files: s.files, lang: s.lang, agent: s.agent, skill: s.skill, prompt: s.prompt, checks: s.checks, est: s.est, actual: s.act })) });
    if (at && /^D\d+$/.test(at)) V.sel = `S${at.slice(1)}`;
    await reload();
  }

  // ---------------------------------------------------------------- Claude
  // A finished task is only sent to Claude when the owner asks for an
  // improvement and says what should be better.
  function improveDialog(t) {
    dialog(`${head(`Improve ${t.id}`, 'Finished task')}
      <p class="muted small">${esc(t.name)} is finished, so nothing has been spent on it. Claude will read the code and plan only the improvement, as a few steps with prompts. What is done stays, and the task opens again as paused until work starts. A few minutes, about $1–2.</p>
      <label class="f">What should be better?<textarea name="goal" placeholder="What is weak, what to redo, how you will judge it… (leave empty and Claude looks for the weakest part)">${esc(V.goal[t.id] || '')}</textarea></label>
      <div class="btns"><span style="flex:1"></span><button class="btn ghost" value="cancel" formnovalidate>Leave it finished</button><button class="btn claude" value="go">Plan the improvement</button></div>`,
    async f => { breakdown(val(f, 'goal').trim(), true); });
  }
  async function breakdown(goal, confirmed = false) {
    const t = task();
    const key = `brk:${t.id}`;
    if (S.busy[key]) return;
    const improve = t.status === 'done';
    if (improve && !confirmed) { improveDialog(t); return; }
    S.busy[key] = true;
    render();
    toast(improve ? 'Claude is reading the code and planning the improvement. This takes a few minutes.' : 'Claude is reading the code and writing the steps. This takes a few minutes.');
    try {
      const r = await call('claude.breakdown', { taskId: t.id, goal, improve });
      delete V.goal[t.id];
      V.code = {};
      toast(`Claude wrote ${r.ids.length} ${improve ? 'improvement ' : ''}steps for ${t.id}${r.reopened ? ', which is open again (paused)' : ''}${r.cost ? ` (≈ $${r.cost.toFixed(2)} of usage)` : ''}`);
    } catch (e) { fail(e); } finally { S.busy[key] = false; }
    await reload();
    if (V.id === t.id) { V.tab.task = 'overview'; render({ animate: true }); }
  }

  async function request(mode, text) {
    const t = task(), s = stepsOf(t).find(x => x.id === V.sel);
    if (!s) return;
    const ref = refOf(t, s);
    if (mode === 'claude') {
      const key = `ref:${ref}`;
      if (S.busy[key]) return;
      S.busy[key] = true;
      redrawBody();
      toast(s.held ? 'Claude is writing the prompt from the result. This takes a minute or two.' : 'Claude is rewriting the prompt with your changes…');
      try {
        const r = await call('claude.refineStep', { taskId: t.id, stepId: s.id, request: text, improve: s.status === 'done' || t.status === 'done' });
        delete V.drafts[ref];
        delete V.code[ref];
        V.tab.step = 'why';
        toast(`Prompt for ${ref} ${s.held ? 'written from the result' : 'rewritten'}${r.cost ? ` (≈ $${r.cost.toFixed(2)} of usage)` : ''}`);
      } catch (e) { fail(e); } finally { S.busy[key] = false; }
      return reload();
    }
    await call('subtask.request', { taskId: t.id, stepId: s.id, text, mode });
    delete V.drafts[ref];
    toast(mode === 'append' ? `Added to the prompt for ${ref}` : 'Saved. It is added to the prompt when the step runs, or when Claude rewrites it.');
    return reload();
  }

  // ---------------------------------------------------------------- events
  const inView = e => e.target && e.target.closest && e.target.closest('.st-view');
  document.addEventListener('click', async e => {
    if (!inView(e) || e.target.closest('dialog')) return;
    const card = e.target.closest('.scard');
    if (card) { pick(card.dataset.step); return; }
    const b = e.target.closest('[data-st]');
    if (!b || b.tagName === 'SELECT' || b.tagName === 'TEXTAREA') return;
    const t = task();
    if (!t) return;
    try {
      switch (b.dataset.st) {
        case 'close': close(); break;
        case 'goto': await open(b.dataset.id, null); break;
        case 'links': linksDialog(t); break;
        case 'type': V.type = V.type === b.dataset.type ? null : b.dataset.type; render(); break;
        case 'desel': V.sel = null; V.view = null; render(); animateSwap(); break;
        case 'pick': pick(b.dataset.step); break;
        case 'to-terminal': {
          const w = await call('work.terminal', { taskId: t.id });
          await call('host.terminal', { brief: briefOf(t), args: w.args });
          toast(w.first ? `Terminal opened: a new Claude Code thread for ${t.id}. The brief is in your clipboard: paste it to start.` : `Terminal opened on ${t.id}'s own thread (run ${w.args[1].slice(0, 8)}…, resumed). The brief is in your clipboard.`);
          break;
        }
        case 'task-folder': { const r = await call('work.folder', { taskId: t.id }); await call('host.showFolder', { dir: r.dir }); break; }
        case 'to-mtos': {
          const w = await call('mtos.send', { taskId: t.id });
          const r = await call('host.mtos', { brief: briefOf(t) });
          toast(r && r.via === 'mtos' ? `${(w.drafts || []).length || 'The'} draft(s) written to .agent-terminal/drafts; MTOS is opening on this project.` : `Drafts written to .agent-terminal/drafts. MTOS was not found (set "mtos" to its program in the config), so a terminal opened instead with the brief in your clipboard.`);
          break;
        }
        case 'hist-refresh': HIST.data = null; loadHistory(t); redrawBody(); break;
        case 'hp-kind': H.kind = b.dataset.kind; H.items = null; if (H.mode !== 'inst') await helpLoad(t); else redrawBody(); break;
        case 'hp-mode': H.mode = b.dataset.mode; H.items = null; if (H.mode === 'rec' || (H.mode === 'search' && H.q)) await helpLoad(t); else if (H.mode === 'inst' && !H.inst) await helpLoad(t); else redrawBody(); break;
        case 'hp-open': e.preventDefault(); await call('host.openUrl', { url: b.dataset.url }); break;
        case 'hp-install': {
          b.disabled = true; b.textContent = 'Installing…';
          try { const r = await call('help.install', { name: b.dataset.name, kind: H.kind }); toast(r.already ? `${b.dataset.name} is already in ${r.dir}` : `${b.dataset.name} installed into ${r.dir}`); H.inst = null; await helpLoad(t); }
          catch (err) { b.disabled = false; b.textContent = 'Install'; toast(err.message || String(err), true); }
          break;
        }
        case 'tab': {
          V.tab[b.dataset.which] = b.dataset.tab; V.view = null;
          view().querySelectorAll('.tab').forEach(x => { const on = x === b; x.classList.toggle('on', on); x.setAttribute('aria-selected', on); });
          redrawBody(); animateTab();
          if (b.dataset.which === 'step' && b.dataset.tab === 'code') { const s = stepsOf(t).find(x => x.id === V.sel); if (s && !s.draft) loadCode(t, s); }
          break;
        }
        case 'view': V.view = V.chips.find(c => c.key === b.dataset.key) || null; view().querySelectorAll('.cv-chip').forEach(x => x.classList.toggle('on', x === b)); fillViewer(); break;
        case 'add': if (isDraft(t)) await keepDrafts(t); editDialog(null); break;
        case 'improve-step': { const st = stepsOf(t).find(x => x.id === V.sel); if (st) { V.improve[refOf(t, st)] = true; redrawBody(); } break; }
        case 'keep': await keepDrafts(t); toast(`Steps kept for ${t.id}. Edit them, or ask for changes on each.`); break;
        case 'edit': editDialog(V.sel, b.dataset.focus); break;
        case 'result': { const st = stepsOf(t).find(x => x.id === V.sel); if (st && !st.draft) resultDialog(t, st); break; }
        case 'verify': {
          const st = stepsOf(t).find(x => x.id === V.sel); if (!st || st.draft) break;
          toast(`Running the check for ${refOf(t, st)}…`);
          try {
            const r = await call('subtask.verify', { taskId: t.id, stepId: st.id });
            toast(r.timedOut ? `Check for ${refOf(t, st)} did not finish in 2 minutes: not met` : `Check for ${refOf(t, st)}: ${r.met ? 'met' : 'not met'} (exit ${r.code})${r.disagrees ? `, which overrules what ${r.disagrees} said` : ''}`);
          } catch (e) { toast(String(e.message || e)); }
          return reload();
        }
        // the two questions after marking a step done: one answer per group, pressed again to clear
        case 'ask': {
          const on = b.getAttribute('aria-pressed') !== 'true';
          b.parentElement.querySelectorAll('[data-st=ask]').forEach(x => { x.classList.remove('on'); x.setAttribute('aria-pressed', 'false'); });
          if (on) { b.classList.add('on'); b.setAttribute('aria-pressed', 'true'); }
          break;
        }
        case 'ask-save': {
          const row = b.closest('.sw-ask');
          const pressed = k => { const x = row && row.querySelector(`[data-st=ask][data-k=${k}].on`); return x ? x.dataset.v : ''; };
          const met = pressed('met'), fault = pressed('fault');
          if (!met && !fault) { toast('Pick an answer first, or skip.', true); break; }
          await call('subtask.result', { taskId: t.id, stepId: V.sel, met: met === 'yes' ? true : met === 'no' ? false : undefined, fault: fault || undefined, by: 'owner' });
          delete V.ask[`${t.id}.${V.sel}`];
          toast(`Saved for ${t.id}.${V.sel}`);
          await reload();
          break;
        }
        case 'ask-skip': delete V.ask[`${t.id}.${V.sel}`]; render(); break;
        case 'write-held': await request('claude', ''); break;
        case 'rail': S.ui.railOpen = !S.ui.railOpen; saveUi(); refresh(); break;
        case 'goal': {
          const want = b.dataset.met === 'yes';
          await call('task.goal', { id: t.id, met: t.goalMet === want ? null : want });
          await reload();
          break;
        }
        case 'copy': await copyPrompt(V.sel); break;
        case 'copy-all': await copyPrompt(null); break;
        case 'whole': { const s = stepsOf(t).find(x => x.id === V.sel); if (s) showText(`Prompt for ${refOf(t, s)}`, s.prompt); break; }
        case 'undo':
          await call('subtask.undo', { taskId: t.id, stepId: V.sel });
          V.code = {};
          toast('The earlier prompt is back');
          await reload();
          break;
        case 'drop-req':
          await call('subtask.dropRequest', { taskId: t.id, stepId: V.sel, at: b.dataset.at });
          await reload();
          break;
        case 'breakdown': {
          const ta = view().querySelector('textarea[name=goal]');
          await breakdown(ta ? ta.value.trim() : (t.stepsGoal || ''));
          break;
        }
        default: break;
      }
    } catch (err) { fail(err); }
  });

  document.addEventListener('submit', async e => {
    const f = e.target;
    if (!inView(e) || !f.dataset.form || !f.dataset.form.startsWith('st-')) return;
    e.preventDefault();
    try {
      if (f.dataset.form === 'st-breakdown') { await breakdown(val(f, 'goal').trim(), true); return; }
      if (f.dataset.form === 'st-help-search') { H.q = val(f, 'q').trim(); if (H.q) await helpLoad(task()); return; }
      if (f.dataset.form === 'st-request') {
        const mode = (e.submitter && e.submitter.value) || 'claude';
        const text = val(f, 'text').trim();
        const s = stepsOf(task()).find(x => x.id === V.sel);
        if (!text && mode !== 'claude' && !(mode === 'append' && s && s.requests.some(r => !r.applied))) { toast('Write the change you want first.', true); return; }
        await request(mode, text);
      }
    } catch (err) { fail(err); }
  });

  document.addEventListener('change', async e => {
    if (!inView(e) || !e.target.matches('select[data-st=status]')) return;
    const t = task();
    try {
      const r = await call('subtask.status', { taskId: t.id, stepId: V.sel, status: e.target.value });
      if (e.target.value === 'active' && t.status === 'todo') await call('task.status', { id: t.id, status: 'active' });
      // finished: ask the two questions (check met, how the prompt was) under the step's name
      if (e.target.value === 'done') V.ask[`${t.id}.${V.sel}`] = true; else delete V.ask[`${t.id}.${V.sel}`];
      if (r && r.warn) toast(`Out of order: ${r.warn}`, true);
      else toast(`${t.id}.${V.sel} is ${STEP_LABEL[e.target.value]}${e.target.value === 'done' ? '. Two quick questions under its name, or skip them.' : ''}`);
      await reload();
    } catch (err) { fail(err); }
  });

  document.addEventListener('input', e => {
    if (!inView(e)) return;
    const el = e.target;
    if (el.dataset.draft) V.drafts[el.dataset.draft] = el.value;
    if (el.dataset.goal) V.goal[el.dataset.goal] = el.value;
  });

  document.addEventListener('mouseover', e => {
    if (!inView(e)) return;
    const c = e.target.closest('.scard');
    const svg = view().querySelector('.tv-links');
    if (svg) svg.querySelectorAll('path[data-a]').forEach(x => x.classList.toggle('hover', !!c && x.dataset.a === c.dataset.step));
  });

  let resizeT;
  window.addEventListener('resize', () => {
    if (!V.id) return;
    clearTimeout(resizeT);
    resizeT = setTimeout(() => render(), 80);
  });

  document.addEventListener('keydown', e => {
    if (!V.id || document.querySelector('dialog[open]')) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      if (V.sel) { V.sel = null; V.view = null; render(); animateSwap(); } else close();
      return;
    }
    if (e.target.matches && e.target.matches('input, textarea, select')) return;
    const keys = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 };
    if (keys[e.key] && !e.ctrlKey && !e.altKey && !e.metaKey) {
      const order = ordered(stepsOf(task())).order;
      if (!order.length) return;
      const k = order.findIndex(s => s.id === V.sel);
      const next = order[Math.max(0, Math.min(order.length - 1, k < 0 ? 0 : k + keys[e.key]))];
      e.preventDefault();
      V.sel = next.id; V.view = null;
      render(); animateSwap();
      const c = view().querySelector(`.scard[data-step="${CSS.escape(next.id)}"]`);
      if (c) c.focus();
    }
  });

  return { open, close: () => close(), refresh, workingChanged, autoChanged, isOpen: () => !!V.id, current: () => V.id, ordered };
};

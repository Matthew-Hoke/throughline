'use strict';
// Throughline board. Runs unchanged inside the VS Code panel and the desktop
// app; the host only carries requests to the shared service (core/service.js).

(() => {
  // ------------------------------------------------------------------ host
  const host = (() => {
    let seq = 0;
    const pending = new Map();
    const listeners = [];
    const settle = m => {
      const p = pending.get(m.id);
      if (!p) return;
      pending.delete(m.id);
      if (m.error) p.reject(Object.assign(new Error(m.error.message), m.error));
      else p.resolve(m.result);
    };
    if (typeof acquireVsCodeApi === 'function') {
      const vs = acquireVsCodeApi();
      window.addEventListener('message', e => {
        const m = e.data || {};
        if (m.type === 'res') settle(m);
        else if (m.type === 'event') listeners.forEach(f => f(m.event, m.data));
      });
      return {
        kind: 'vscode',
        request: (method, params) => new Promise((resolve, reject) => {
          const id = ++seq; pending.set(id, { resolve, reject });
          vs.postMessage({ type: 'req', id, method, params });
        }),
        on: f => listeners.push(f),
        saveUi: s => vs.setState(s), loadUi: () => vs.getState(),
      };
    }
    if (window.throughlineHost) {
      const h = window.throughlineHost;
      h.onEvent((event, data) => listeners.forEach(f => f(event, data)));
      return {
        kind: 'app',
        request: (method, params) => h.request(method, params).then(r => {
          if (r && r.error) throw Object.assign(new Error(r.error.message), r.error);
          return r ? r.result : undefined;
        }),
        on: f => listeners.push(f),
        saveUi: s => { try { localStorage.setItem('tl-ui', JSON.stringify(s)); } catch { /* full */ } },
        loadUi: () => { try { return JSON.parse(localStorage.getItem('tl-ui')); } catch { return null; } },
      };
    }
    return {
      kind: 'none', on() {}, saveUi() {}, loadUi() { return null; },
      request: () => Promise.reject(new Error('Open this board from VS Code or the Throughline app.')),
    };
  })();
  const call = (m, p) => host.request(m, p || {});

  // ------------------------------------------------------------------ state
  const S = {
    st: null, working: null, commits: null, sel: new Set(),
    ui: Object.assign({ open: {}, root: null }, host.loadUi() || {}),
    proposals: null, chat: [], lively: {}, busy: {},
  };
  const cache = new Map();
  const saveUi = () => host.saveUi(S.ui);

  // ------------------------------------------------------------------ helpers
  const $ = (sel, el = document) => el.querySelector(sel);
  const $$ = (sel, el = document) => [...el.querySelectorAll(sel)];
  const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ESC[c]);
  const md = s => esc(s).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/`([^`]+)`/g, '<code>$1</code>');
  const trunc = (s, n) => (s.length > n ? `${s.slice(0, Math.max(1, n - 1))}…` : s);
  // a plan counts in plain days, or in named steps such as stages L0..L6
  const plan = () => (S.st && S.st.plan) || {};
  const hasSteps = () => !!(plan().steps && plan().steps.length);
  const stepShort = n => (hasSteps() && plan().steps[n - 1] ? plan().steps[n - 1].short : String(n));
  const stepName = n => (hasSteps() && plan().steps[n - 1] ? plan().steps[n - 1].name : '');
  const unitWord = (plural = false) => { const u = (plan().unit || 'Day').toLowerCase(); return plural ? `${u}s` : u; };
  const days = t => (hasSteps()
    ? (t.start === t.end ? stepShort(t.start) : `${stepShort(t.start)}–${stepShort(t.end)}`)
    : (t.start === t.end ? `D${t.start}` : `D${t.start}–${t.end}`));
  const stepField = (name, value, max) => (hasSteps()
    ? `<select class="in" name="${name}">${plan().steps.map((st, i) => `<option value="${i + 1}"${i + 1 === +value ? ' selected' : ''}>${esc(st.short)} · ${esc(st.name)}</option>`).join('')}</select>`
    : `<input type="number" name="${name}" min="1" max="${max}" value="${value}">`);
  const MARK = { done: '✓ ', paused: '‖ ', active: '▶ ', todo: '' };
  const LABEL = { done: 'done', active: 'in progress', paused: 'paused', todo: 'not started' };
  const hex = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
  const mix = (a, b, t) => {
    const x = hex(a), y = hex(b);
    return `#${x.map((v, i) => Math.round(v + (y[i] - v) * t).toString(16).padStart(2, '0')).join('')}`;
  };
  const sum = (files, k) => files.reduce((n, f) => n + (f[k] || 0), 0);
  const delta = files => `<span class="delta"><span class="a">+${sum(files, 'added')}</span> <span class="r">−${sum(files, 'removed')}</span></span>`;
  const fdate = s => {
    const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s || '');
    return m ? new Date(+m[1], +m[2] - 1, +m[3]).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) : esc(s || '');
  };
  const isOpen = (key, dflt = false) => (key in S.ui.open ? S.ui.open[key] : dflt);
  const openAttr = (key, dflt) => (isOpen(key, dflt) ? ' open' : '');

  let toastTimer;
  function toast(msg, err = false) {
    const el = $('#toast');
    el.textContent = msg;
    el.className = `toast${err ? ' err' : ''}`;
    el.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { el.hidden = true; }, err ? 7000 : 3200);
  }
  const fail = e => toast(e.message || String(e), true);

  // the board's palette: the first colours were quiet; these are the ones it shows
  const PALETTE = { '#4DA3FF': '#7B61FF', '#2EC4B6': '#1FE0C4', '#FF8A6E': '#FF5C7A', '#F2C14E': '#FFB020', '#86D65E': '#B6F23D', '#B4C3DA': '#E66DFF', '#C9A27E': '#FF8F3D' };

  // ------------------------------------------------------------------ loading
  async function load() {
    try {
      S.st = await call('state');
      if (S.st.plan) for (const c of S.st.plan.categories) c.color = PALETTE[String(c.color).toUpperCase()] || c.color;
      if (S.ui.root !== S.st.root) { S.ui = { open: {}, root: S.st.root, pet: S.ui.pet }; S.sel.clear(); cache.clear(); saveUi(); }
      render();
      if (S.st.exists && S.st.git.isRepo) { loadWorking(); loadCommits(); }
      if (S.st.exists) { checkAuto(); loadChat(); }
    } catch (e) {
      $('#app').innerHTML = `<div class="welcome"><h2>The board could not load</h2><p class="muted">${esc(e.message)}</p></div>`;
    }
  }
  async function loadWorking() {
    try {
      S.working = await call('git.working');
      noteEdits();
      for (const k of [...cache.keys()]) if (k.startsWith('wf:')) cache.delete(k);
      const box = $('#wip-body');
      if (box) { box.innerHTML = wipBody(); refill(box); }
      const head = $('#wip-count');
      if (head) head.textContent = wipCount();
      if (flow && flow.steps && flow.steps.isOpen()) flow.steps.workingChanged();
    } catch (e) { fail(e); }
  }
  // Which task is being worked on right now: when files change in the working
  // tree, the in-progress task whose steps name them (or the only task in
  // progress) counts as live, and its cone or pet plays.
  let workSig = null;
  function noteEdits() {
    const now = new Map(((S.working && S.working.files) || []).map(x => [x.path, `${x.added}:${x.removed}:${x.status}`]));
    const was = workSig;
    workSig = now;
    if (!was || !S.st || !S.st.plan) return;
    const changed = [...now.keys()].filter(p => was.get(p) !== now.get(p)).map(p => p.toLowerCase());
    if (!changed.length) return;
    const active = S.st.plan.tasks.filter(t => t.status === 'active');
    const names = t => (t.subtasks || []).flatMap(x => [...(x.files || []), ...(x.anchors || []).map(a => a.file)]).filter(Boolean).map(x => String(x).toLowerCase());
    let hit = active.filter(t => names(t).some(n => changed.some(c => c === n || c.endsWith(`/${n}`) || n.endsWith(`/${c}`))));
    if (!hit.length && active.length === 1) hit = active;
    for (const t of hit) S.lively[t.id] = Date.now();
    if (hit.length && flow) flow.updatePets();
  }
  // the chat with Claude, kept by the host until the session ends
  let chatTimer;
  const chatWho = c => (c.kind === 'plan' ? 'Project' : c.ref);
  function chatHtml(items) {
    return items.slice().reverse().map(c => `<div class="chat-i"><div class="chat-q"><span class="chat-w" title="${esc(c.label || 'the whole project')}">${esc(chatWho(c))}</span><b>${esc(c.q)}</b><time>${esc(new Date(c.at).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' }))}</time></div>
      ${c.pending ? '<div class="loading">Claude is reading the plan and the code…</div>' : `<div class="answer${c.err ? ' err' : ''}">${md(c.a)}</div>`}${c.cost ? `<span class="cost">≈ $${c.cost.toFixed(2)} of usage</span>` : ''}</div>`).join('');
  }
  const chatAbout = (kind, ref) => S.chat.filter(c => c.kind === kind && c.ref === ref);
  function drawChat() {
    const box = $('#chat-thread');
    if (box) box.innerHTML = S.chat.length ? chatHtml(S.chat) : '';
    const hd = $('#chat-head');
    if (hd) hd.hidden = !S.chat.length;
    for (const el of $$('dialog [data-thread]')) el.innerHTML = chatHtml(chatAbout(el.dataset.kind, el.dataset.ref));
  }
  async function loadChat() {
    clearTimeout(chatTimer);
    try {
      S.chat = (await call('chat.list')).items;
      drawChat();
      if (S.chat.some(c => c.pending)) chatTimer = setTimeout(loadChat, 3000);
    } catch { /* the next load tries again */ }
  }
  // ask, and show the question in the thread while Claude works
  async function askClaude(params) {
    const p = call('claude.ask', params);
    setTimeout(loadChat, 250);
    try { return await p; } finally { await loadChat(); }
  }
  async function loadCommits() {
    try {
      S.commits = (await call('git.log', { limit: 30 })).commits;
      const box = $('#commits-body');
      if (box) { box.innerHTML = commitsBody(); refill(box); }
    } catch (e) { fail(e); }
  }
  // the background queue's progress. It only ever runs for the tasks ticked in the picker: nothing here starts it.
  let autoTimer;
  async function checkAuto() {
    clearTimeout(autoTimer);
    try {
      const a = await call('auto.status');
      const was = S.auto;
      S.auto = a;
      if (flow) flow.updateAuto();
      if (flow && flow.steps) flow.steps.autoChanged();
      if (was && was.running && !a.running) toast(`Steps written for ${a.done.length} task${a.done.length === 1 ? '' : 's'}${a.cost ? ` (≈ $${a.cost.toFixed(2)} of usage)` : ''}${a.failed.length ? `; ${a.failed.length} could not be done` : ''}`);
      if (a.running) autoTimer = setTimeout(checkAuto, 5000);
    } catch { /* the next load tries again */ }
  }
  let reloadTimer;
  host.on(event => {
    if (event === 'plan-changed') { clearTimeout(reloadTimer); reloadTimer = setTimeout(load, 120); }
    if (event === 'working-changed' && S.st && S.st.exists) loadWorking();
    if (event === 'goto') setTimeout(() => { const el = document.getElementById(String(data)); if (el) el.scrollIntoView({ behavior: 'smooth' }); }, 300);
  });

  // ------------------------------------------------------------------ render
  function render() {
    renderBar();
    const st = S.st;
    if (!st.exists) { $('#app').innerHTML = welcome(); setView('details'); return; }
    const p = st.plan;
    $('#app').innerHTML = [
      headerHtml(p), statusHtml(p, st), mapHtml(p), projectMapHtml(), timelineHtml(p), daysHtml(p), referenceHtml(p),
      wipHtml(), changesHtml(p), commitsHtml(), claudeHtml(p),
      `<footer>Plan file <code>.throughline/plan.json</code> · revision ${p.rev} · updated ${esc(p.updated)}${p.repo ? ` · code from <code>${esc(p.repo)}</code>` : ''}${st.git.isRepo ? ` · branch <code>${esc(st.git.branch)}</code> at <code>${esc(st.git.head)}</code>` : ''}</footer>`,
    ].join('');
    refill($('#app'));
    if (flow && p.tasks.length) flow.render();
    setView(S.view || 'flow');
  }

  // Every tab is its own page. Flow fills the screen; the others show one part
  // of the board each, laid out as on the original tracker page.
  const TABS = ['flow', 'status', 'map', 'timeline', 'days', 'reference', 'wip', 'changes', 'commits', 'claude'];
  function setView(v) {
    const fv = $('#flow-view');
    document.documentElement.style.setProperty('--bar-h', `${$('.bar').offsetHeight}px`);
    const hasPlan = !!(S.st && S.st.exists);
    const canFlow = !!(flow && fv && hasPlan && S.st.plan.tasks.length);
    let tab = TABS.includes(v) ? v : 'flow';
    if (tab === 'flow' && !canFlow) tab = 'status';
    if (tab !== 'flow' && hasPlan && !document.getElementById(tab)) tab = 'status';
    if (hasPlan) S.view = tab; // not saved: the board always opens on Flow
    const inFlow = tab === 'flow';
    if (fv) fv.hidden = !inFlow;
    $('#app').hidden = inFlow;
    document.body.classList.toggle('in-flow', inFlow);
    if (hasPlan) {
      for (const el of $('#app').children) {
        if (el.tagName === 'FOOTER') continue;
        el.hidden = !(el.id === tab || el.dataset.tab === tab);
      }
    }
    $$('.nav a').forEach(a => a.classList.toggle('on', a.dataset.id === tab));
    if (inFlow) flow.mount();
  }
  function showTab(tab) {
    if (S.view !== tab) { setView(tab); window.scrollTo(0, 0); }
  }

  function renderBar() {
    const st = S.st;
    const c = st && st.claude;
    $('#bar').innerHTML = `
      <span class="brand">${window.TLIcons.mark}Throughline</span>
      <span class="proj" title="${esc(st ? st.root : '')}">${esc(st ? st.name : '')}</span>
      <nav class="nav">${st && st.exists ? TABS.filter(id => id !== 'reference' || (st.plan.notes && st.plan.notes.length)).map(id => `<a href="#${id}" data-act="nav" data-id="${id}">${{ flow: 'Flow', status: 'Status', map: 'Map', timeline: 'Timeline', days: 'Days', reference: 'Reference', wip: 'In progress', changes: 'Changes', commits: 'Commits', claude: 'Claude' }[id]}</a>`).join('') : ''}</nav>
      <span class="bar-right">
        <span class="claude-pill${c && c.available ? ' on' : ''}" title="${esc(c ? (c.available ? `Claude Code at ${c.cli}` : c.reason) : '')}">${c && c.available ? '● Claude Code' : '○ Claude off'}</span>
        <button class="btn ghost" data-act="refresh" title="Reload the plan and the git state">Refresh</button>
        ${host.kind === 'app' ? '<button class="btn" data-act="open-folder">Open folder…</button>' : ''}
      </span>`;
  }

  function welcome() {
    const st = S.st;
    const busy = S.busy.makePlan;
    const w = S.ui.makePlan || {};
    return `<div class="welcome">
      <span class="eyebrow">No plan here yet</span>
      <h2>Start a board for ${esc(st.name)}</h2>
      <p class="muted">Throughline keeps its plan in <code>.throughline/plan.json</code> inside this folder${st.git.isRepo ? `, next to the git repository (branch ${esc(st.git.branch)})` : ''}. Nothing else in the project is changed.</p>
      ${st.map ? `<div class="pm-make"><span class="k">Project map</span><p>This folder reads as ${typeLine(st.map)}.${st.claude.available ? ' These lines from the map go to Claude with the plan request, word for word. Claude also reads the code itself and judges whether the structure suits your goal.' : ''}</p><pre class="pm-tree">${esc(st.mapFacts)}</pre></div>` : ''}
      ${st.claude.available ? `<form data-form="make-plan" class="make-plan">
        <h3>Let Claude make the plan</h3>
        <p class="muted small">Claude reads the project to see what it is, what already works and what is left, then lays out the work from today to your end goal: kinds of work, releases, and tasks on their days with sizes and checks. You can change all of it afterwards.</p>
        <label class="f">End goal<textarea name="goal" rows="3" required placeholder="For example: a public beta on Steam with 4 mechs, online play and a working settings menu">${esc(w.goal || '')}</textarea></label>
        <div class="grid4">
          <label class="f">Timeframe<input type="number" name="amount" min="1" max="365" value="${esc(w.amount || 14)}" required></label>
          <label class="f">In<select class="in" name="unit"><option value="Day"${w.unit === 'Week' ? '' : ' selected'}>days</option><option value="Week"${w.unit === 'Week' ? ' selected' : ''}>weeks</option></select></label>
        </div>
        <label class="f">Anything else Claude should know (optional)<textarea name="notes" rows="2" placeholder="What matters most, what to leave out, who works on it">${esc(w.notes || '')}</textarea></label>
        <div class="btns"><button class="btn claude" type="submit"${busy ? ' disabled' : ''}>${busy ? 'Claude is reading the project and making the plan…' : 'Analyse the project and make the plan'}</button></div>
        <p class="small muted">${busy ? 'This takes a few minutes. ' : ''}It reads the code once, so it takes a few minutes and about $1–3 of Claude usage.</p>
      </form>
      <h3>Or start a blank plan</h3>` : ''}
      <form data-form="init" class="grid2">
        <label class="f">Plan title<input type="text" name="title" value="${esc(st.name)}"></label>
        <label class="f">Length in days<input type="number" name="days" min="1" max="365" value="14"></label>
        <div class="btns"><button class="btn primary" type="submit">Create the plan</button>
        <button class="btn" type="button" data-act="import-tracker">Import a tracker page…</button></div>
      </form>
    </div>`;
  }

  function headerHtml(p) {
    return `<header class="top" data-tab="status">
      <div class="sec-row"><span class="eyebrow">Live tracker${p.tag ? ` · ${esc(p.tag)}` : ''} · ${p.days} ${unitWord(true)} · updated ${fdate(p.updated)}</span>
      <span class="btns"><button class="btn ghost" data-act="edit-plan">Plan settings</button></span></div>
      <h1>${esc(p.title)}</h1>
      ${p.lede ? `<p class="lede">${md(p.lede)}</p>` : ''}
    </header>`;
  }

  function statusHtml(p, st) {
    const s = st.stats;
    const pct = s.total ? (100 * s.done / s.total) : 0;
    const cats = p.categories.map(c => {
      const b = s.byCat[c.id] || { total: 0, done: 0 };
      return `<div class="cat" style="--c:${c.color}"><span class="cat-name">${esc(c.name)}</span><span class="cat-blurb">${esc(c.blurb)}</span><span class="cat-count">${b.done} / ${b.total}</span><span class="meter"><i style="width:${b.total ? (100 * b.done / b.total).toFixed(1) : 0}%"></i></span></div>`;
    }).join('');
    const stateWord = { active: 'in progress', paused: 'paused', done: 'done' }[p.dayState];
    return `<section id="status">
      <div class="status">
        <div><div class="sec-row"><span class="k">Where it stands</span><button class="btn ghost" data-act="edit-status">Edit status</button></div>
          <span class="daybig">${hasSteps() ? esc(stepShort(p.today)) : `Day ${p.today} of ${p.days}`} · <em class="st-${p.dayState}">${stateWord}</em></span>
          ${hasSteps() ? `<span class="k" style="color:var(--fg)">${esc(stepName(p.today))} · ${esc(unitWord())} ${p.today} of ${p.days}</span>` : ''}
          <p class="latest-text">${md(p.latest)}</p></div>
        <div><span class="k">Overall</span><div class="overall"><span class="big">${s.done} / ${s.total}</span><span class="muted">tasks done</span></div>
          <span class="meter"><i style="width:${pct.toFixed(1)}%"></i></span>
          <span class="muted small">${s.changes} change notes logged</span></div>
      </div>
      <div class="cats" aria-label="Progress by kind of work">${cats}</div>
      ${p.waiting.length ? `<div class="ask"><span class="k" style="color:var(--warn)">Waiting on you</span><ol>${p.waiting.map(w => `<li>${md(w)}</li>`).join('')}</ol></div>` : ''}
      ${skillsHealthHtml(S.st.skillsHealth)}
      ${p.decisions.length ? `<div class="decisions">${p.decisions.map(d => `<div class="decision"><span class="k">${esc(d.label)}</span><span class="v">${esc(d.value)}</span><span class="n">${esc(d.note)}</span></div>`).join('')}</div>` : ''}
    </section>`;
  }

  // The prompt rules' own health (free checks, every load): what to read, and the paid lab runs that are due.
  function skillsHealthHtml(h) {
    if (!h || (h.ok && !h.due.length)) return '';
    return `<div class="ask skills-health"><span class="k"${h.ok ? '' : ' style="color:var(--warn)"'}>The prompt rules (skill v${esc(String(h.version || '?'))})</span>
      ${h.lines.length ? `<ol>${h.lines.map(l => `<li>${esc(l)}</li>`).join('')}</ol>` : ''}
      ${h.due.length ? `<p class="small">Due, about $${h.dueCost} in model calls, from a terminal signed into Claude Code:</p><ul class="small mono">${h.due.map(d => `<li>${esc(d.cmd)} <span class="muted">· ${esc(d.why)}</span></li>`).join('')}</ul><p class="small muted">Or all at once: <code>node tools/skill-lab.js auto --max-cost 10 --model &lt;model&gt;</code></p>` : ''}
    </div>`;
  }

  // ---- connection map: kind of work -> task -> release
  function mapHtml(p) {
    if (!p.tasks.length) {
      return `<section id="map"><div class="sec-head"><span class="eyebrow">How the work fits together</span><h2>No tasks yet</h2>
        <p>Add a task, or ask Claude to propose some under <a href="#claude" data-act="nav" data-id="claude">Plan with Claude</a>.</p></div>
        <div class="btns"><button class="btn primary" data-act="new-task">Add a task</button></div></section>`;
    }
    const ROW = 32, TOP = 70, GAP = 30, BOXH = 92, W = 1260;
    const BG = '#111318', BAY = '#1A1C21';
    let y = TOP;
    const rows = [], boxes = [];
    for (const c of p.categories) {
      const ts = p.tasks.filter(t => t.cat === c.id).sort((a, b) => a.start - b.start || a.end - b.end);
      if (!ts.length) continue;
      const H = Math.max(ts.length * ROW, BOXH + 16);
      const first = y + (H - ts.length * ROW) / 2 + ROW / 2;
      ts.forEach((t, i) => rows.push({ t, c, y: first + i * ROW }));
      boxes.push({ c, cy: y + H / 2, n: ts.length, done: ts.filter(t => t.status === 'done').length });
      y += H + GAP;
    }
    const bottom = y - GAP + 16;
    // releases sit beside the tasks that feed them
    const ms = p.milestones.map(m => {
      const fed = rows.filter(r => r.t.feeds === m.id);
      return { m, fed, target: fed.length ? fed.reduce((n, r) => n + r.y, 0) / fed.length : bottom - 42 };
    }).sort((a, b) => a.target - b.target);
    const MH = 84, MGAP = 26;
    // keep their order, never overlap, stay inside the drawing
    const minCy = 50 + MH / 2;
    let prev = -Infinity;
    for (const x of ms) { x.cy = Math.max(x.target, prev + MH + MGAP, minCy); prev = x.cy; }
    const over = ms.length ? ms[ms.length - 1].cy + MH / 2 - bottom : 0;
    if (over > 0) {
      const shift = Math.min(over, ms[0].cy - minCy);
      for (const x of ms) x.cy -= Math.max(0, shift);
    }
    const H = Math.max(bottom, ms.length ? ms[ms.length - 1].cy + MH / 2 + 10 : 0);
    const msBy = Object.fromEntries(ms.map(x => [x.m.id, x]));

    const out = [];
    out.push(`<text class="hd" x="24" y="34">KIND OF WORK</text><text class="hd" x="500" y="34">TASK</text><text class="hd" x="912" y="34" text-anchor="end">${esc(unitWord().toUpperCase())}</text><text class="hd" x="1024" y="34">RELEASE IT FEEDS</text>`);
    for (const b of boxes) {
      const col = b.c.color, wire = mix(col, BAY, 0.18);
      out.push(`<rect x="24" y="${b.cy - BOXH / 2}" width="270" height="${BOXH}" fill="${BG}" stroke="${col}" stroke-width="1.8"/>
        <rect x="24" y="${b.cy - BOXH / 2}" width="6" height="${BOXH}" fill="${col}"/>
        <text class="cn" x="44" y="${b.cy - 16}" style="fill:${col}">${esc(trunc(b.c.name, 24))}</text>
        <text class="cs" x="44" y="${b.cy + 6}">${b.n} task${b.n === 1 ? '' : 's'} · ${b.done} done</text>
        <rect x="44" y="${b.cy + 20}" width="230" height="7" fill="${BAY}" stroke="#313339"/>
        ${b.done ? `<rect x="44" y="${b.cy + 20}" width="${(230 * b.done / b.n).toFixed(1)}" height="7" fill="${col}"/>` : ''}`);
      for (const r of rows.filter(r => r.c === b.c)) out.push(`<path d="M294,${b.cy} C394,${b.cy} 394,${r.y} 476,${r.y}" fill="none" stroke="${wire}" stroke-width="1.7"/>`);
    }
    for (const r of rows) {
      const col = r.c.color, t = r.t, done = t.status === 'done';
      const m = msBy[t.feeds];
      out.push(`<g class="hit" data-act="goto-task" data-id="${esc(t.id)}" tabindex="0" role="link" aria-label="${esc(`${t.id} ${t.name}, ${LABEL[t.status]}, ${days(t)}`)}">
        <title>${esc(`${t.id} · ${t.name} · ${days(t)} · ${LABEL[t.status]}`)}</title>
        <rect class="row-bg" x="468" y="${r.y - 15}" width="452" height="30" fill="${BAY}"/>
        <circle cx="482" cy="${r.y}" r="6" fill="${done ? col : BG}" stroke="${t.status === 'paused' ? '#F2A33A' : col}" stroke-width="2.2"/>
        <text class="tl${done ? ' done' : ''}" x="500" y="${r.y + 5}">${esc(MARK[t.status] + trunc(t.name, 48))}</text>
        <text class="dy" x="912" y="${r.y + 5}" text-anchor="end">${days(t)}</text></g>
        <circle cx="926" cy="${r.y}" r="4" fill="${col}"/>`);
      if (m) out.push(`<path d="M930,${r.y} C975,${r.y} 975,${m.cy} 1020,${m.cy}" fill="none" stroke="${mix(col, BAY, 0.3)}" stroke-width="1.5"/>`);
    }
    for (const x of ms) {
      const allDone = x.fed.length && x.fed.every(r => r.t.status === 'done');
      out.push(`<rect x="1022" y="${x.cy - MH / 2}" width="214" height="${MH}" fill="${allDone ? '#123A2A' : x.m.gate ? BG : '#212B0D'}" stroke="${allDone ? '#5BD68A' : '#C8FF4D'}" stroke-width="1.8"${x.m.gate ? ' stroke-dasharray="7 5"' : ''}/>
        <text class="mt" x="1038" y="${x.cy - 12}">${esc(trunc(x.m.name, 22))}</text>
        <text class="cs" x="1038" y="${x.cy + 10}">${esc(trunc(x.m.when, 26))}</text>
        <text class="cs" x="1038" y="${x.cy + 29}">${x.fed.length} task${x.fed.length === 1 ? '' : 's'} feed it${allDone ? ' · ready' : ''}</text>`);
    }
    const counts = ms.filter(x => x.fed.length).map(x => `${x.fed.length} feed ${esc(x.m.name)}`).join(', ');
    return `<section id="map">
      <div class="sec-row"><div class="sec-head"><span class="eyebrow">How the work fits together</span><h2>From kinds of work to what ships</h2>
        <p>Each kind of work branches into its tasks, and each task runs on to the release it feeds. A filled dot is a finished task. Click a task to open it.</p></div>
        <button class="btn primary" data-act="new-task">Add a task</button></div>
      <figure><div class="scroll map"><svg viewBox="0 0 ${W} ${Math.ceil(H)}" role="img" aria-label="Connection map: kinds of work, their tasks, and the release each task feeds.">${out.join('')}</svg></div>
      <figcaption>${p.tasks.length} tasks${counts ? `: ${counts}` : ''}.</figcaption></figure>
    </section>`;
  }

  // ---- project map: what kind of project the code is and how its folders fit the layout that kind grows best in
  // (core/architecture.js, no model). Whether that suits the goal is Claude's call: Check fit with Claude. A plan
  // made before the map gets one read on each load and saved only by Check again or This is a…
  const typeLine = m => (m && m.type ? `<b>${esc(m.name)}</b> (${esc(m.category)}), ${m.override ? 'as you set it' : `${esc(m.confidence)} confidence`}` : 'no clear kind of project yet');
  function projectMapHtml() {
    const m = S.st.map, fc = S.st.exists && S.st.plan.fitCheck, types = S.st.projectTypes || [], ty = m && m.category !== 'Monorepo' && types.find(t => t.id === m.type);
    const tname = id => esc((types.find(t => t.id === id) || { name: 'nothing clear' }).name);
    const pick = `<label class="pm-type">This is a<select class="in" data-act="map-type" aria-label="What kind of project this is"><option value="">what the files say${m && m.detected ? `: ${tname(m.detected)}` : ''}</option>${types.map(t => `<option value="${esc(t.id)}" title="${esc(t.blurb)}"${m && m.override === t.id ? ' selected' : ''}>${esc(t.name)}</option>`).join('')}</select></label>`;
    const fitBtn = S.st.claude.available && S.st.exists ? `<button class="btn claude" data-act="map-fit" title="Claude reads the code and says whether its structure suits the plan's goal, and proposes restructure tasks only if the goal needs them. Uses Claude.">Check fit with Claude</button>` : '';
    const tools = `<span class="btns"><button class="btn ghost" data-act="map-scan">Check again</button>${pick}${fitBtn}${m && (m.restructure || []).length ? `<button class="btn primary" data-act="map-tasks" title="${esc(`Adds: ${m.restructure.join('; ')}`)}">Add restructure tasks to plan</button>` : ''}</span>`;
    const headRow = (title, sub) => `<div class="sec-row"><div class="sec-head"><span class="eyebrow">Project map · read from the files, no Claude usage</span><h2>${title}</h2><p>${sub}</p></div>${tools}</div>`;
    if (!m) return `<section id="project-map" data-tab="map">${headRow('Not checked yet', 'Check the files to see what kind of project this is and how its folders fit a proven layout.')}</section>`;
    const fit = m.fit ? `<ul class="pm-fit">${m.fit.items.map(i => `<li><span class="${i.found ? 'st-done">✓' : 'no">✗'}</span> <code>${esc(i.need)}</code> <span class="muted">${i.found ? `found ${esc(i.found)}` : 'missing'}</span></li>`).join('')}</ul>` : '<p class="muted small">Choose what the project is to see how it fits.</p>';
    return `<section id="project-map" data-tab="map">
      ${headRow(m.type ? esc(m.name) : 'No clear kind of project', `${typeLine(m)} · ${esc(String(m.files))} files, ${esc(String(m.code))} of them code · checked ${esc(new Date(m.checkedAt).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }))}${m.override && m.detected !== m.override ? ` · the files point to ${tname(m.detected)}` : ''}`)}
      ${S.st.exists ? `<p class="small"><span class="k">End goal${S.st.plan.goal ? '' : ' · not written yet'}</span> ${S.st.plan.goal ? esc(S.st.plan.goal) : '<span class="muted">The fit check asks for it; Claude judges the code against your words, not the plan\'s title.</span>'}</p>` : ''}
      ${fc ? `<div class="ask"><span class="k">Claude's fit check · ${esc(new Date(fc.at).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }))}</span><p>${esc(fc.note || 'No note.')}${fc.tasks ? ` <span class="muted small">${esc(String(fc.tasks))} restructure task${fc.tasks === 1 ? '' : 's'} proposed.</span>` : ''}</p></div>` : ''}
      <div class="decisions pm-grid">
        <div class="decision"><h4>Why it reads as this</h4>${m.evidence.length ? `<ul>${m.evidence.map(e => `<li>${esc(e)}</li>`).join('')}</ul>` : '<p class="muted small">No signal was strong enough.</p>'}
          ${m.runnerUp ? `<p class="small muted">Runner-up: ${esc(m.runnerUp.name)}</p>` : ''}
          ${m.parts.length ? `<p class="small">Parts: ${m.parts.map(x => `<code>${esc(x.path)}</code> ${esc(x.name || 'unclear')}`).join(' · ')}</p>` : ''}</div>
        ${ty ? `<div class="decision"><h4>How this kind differs</h4><p class="small"><b>${esc(ty.name)}</b>: ${esc(ty.blurb)} ${esc(ty.family)}</p><p class="small">${esc(ty.differs)}</p>
          <p class="small muted">Made for: ${ty.outcomes.map(esc).join('; ')}.</p><h4>Common mistakes</h4><ul>${ty.mistakes.map(x => `<li>${esc(x)}</li>`).join('')}</ul></div>` : ''}
        <div class="decision"><h4>Fit${m.fit ? `: ${esc(m.fit.layout)}` : ''}</h4>${fit}</div>
      </div>
      ${m.layout ? `<figure><pre class="pm-tree">${m.layout.tree.map(esc).join('\n')}</pre><figcaption><b>${esc(m.layout.name)}</b>${m.layout.type === 'monorepo' ? '' : ` · proven for ${tname(m.layout.type)}`}. ${m.layout.why.map(esc).join(' ')} Throughline never moves a file.</figcaption></figure>` : ''}
    </section>`;
  }

  // ---- timeline: one band per kind of work, a lane per overlap
  function timelineHtml(p) {
    if (!p.tasks.length) return '';
    const D = p.days, LEFT = 200;
    const colW = D <= 14 ? 84 : Math.max(26, Math.floor(1176 / D));
    const W = LEFT + D * colW;
    const out = [];
    let y = 64;
    const bands = [];
    for (const c of p.categories) {
      const ts = p.tasks.filter(t => t.cat === c.id).sort((a, b) => a.start - b.start || b.end - a.end);
      if (!ts.length) continue;
      const lanes = [];
      const placed = ts.map(t => {
        let lane = lanes.findIndex(end => end < t.start);
        if (lane < 0) { lane = lanes.length; lanes.push(0); }
        lanes[lane] = t.end;
        return { t, lane };
      });
      const h = Math.max(88, 20 + lanes.length * 36);
      bands.push({ c, y, h, placed, done: ts.filter(t => t.status === 'done').length, n: ts.length });
      y += h;
    }
    const H = y + 40;
    const today = Math.min(Math.max(p.today, 1), D);
    out.push(`<rect x="${LEFT + (today - 1) * colW}" y="56" width="${colW}" height="${y - 56}" fill="#212429"/>`);
    if (colW >= 40 && !hasSteps()) for (let w = 0; w * 7 < D; w++) {
      const a = w * 7 + 1, b = Math.min(D, w * 7 + 7);
      out.push(`<text class="hd" x="${LEFT + ((a - 1 + b) / 2) * colW}" y="18" text-anchor="middle">WEEK ${w + 1}</text>`);
    }
    for (let d = 1; d <= D; d++) {
      const x = LEFT + (d - 1) * colW;
      out.push(`<line x1="${x}" y1="56" x2="${x}" y2="${y}" stroke="#24262C"/>`);
      if (colW >= 28 || d === 1 || d % 5 === 0 || d === today) out.push(`<text class="dn${d === today ? ' today' : ''}" x="${x + colW / 2}" y="46" text-anchor="middle">${esc(stepShort(d))}</text>`);
    }
    out.push(`<line x1="${W}" y1="56" x2="${W}" y2="${y}" stroke="#24262C"/>`);
    for (const b of bands) {
      const col = b.c.color;
      out.push(`<line x1="0" y1="${b.y}" x2="${W}" y2="${b.y}" stroke="#313339"/>
        <rect x="0" y="${b.y}" width="6" height="${b.h}" fill="${col}"/>
        <text class="cn" x="18" y="${b.y + 28}" style="fill:${col}">${esc(trunc(b.c.name, 17))}</text>
        <text class="cs" x="18" y="${b.y + 50}">${b.done} of ${b.n} done</text>`);
      for (const { t, lane } of b.placed) {
        const x = LEFT + (t.start - 1) * colW + 3, w = (t.end - t.start + 1) * colW - 6, by = b.y + 10 + lane * 36;
        const label = trunc(MARK[t.status] + (t.short || t.name), Math.max(1, Math.floor((w - 14) / 7.4)));
        const stroke = t.status === 'paused' ? ' stroke="#F2A33A" stroke-width="3"' : t.status === 'active' ? ' stroke="#EBECEF" stroke-width="2"' : '';
        out.push(`<g class="hit" data-act="goto-task" data-id="${esc(t.id)}" tabindex="0" role="link" aria-label="${esc(`${t.name}, ${days(t)}, ${LABEL[t.status]}`)}"><title>${esc(`${t.id} · ${t.name} · ${days(t)} · ${LABEL[t.status]}`)}</title>
          <rect x="${x}" y="${by}" width="${w}" height="28" fill="${t.status === 'done' ? col : mix(col, '#111318', 0.22)}"${stroke}/>
          ${w > 18 ? `<text class="bt" x="${x + 8}" y="${by + 19}">${esc(label)}</text>` : ''}</g>`);
      }
    }
    out.push(`<line x1="0" y1="${y}" x2="${W}" y2="${y}" stroke="#313339"/>`);
    for (const m of p.milestones.filter(m => m.day && m.day <= D)) {
      const x = LEFT + m.day * colW;
      out.push(`<line x1="${x}" y1="56" x2="${x}" y2="${y + 8}" stroke="#C8FF4D" stroke-width="1.5"${m.gate ? ' stroke-dasharray="6 4"' : ''}/>
        <text class="ml" x="${x - 6}" y="${y + 26}" text-anchor="end">◆ ${esc(trunc(m.name, 24))}</text>`);
    }
    return `<section id="timeline">
      <div class="sec-head"><span class="eyebrow">Timeline · all work together</span><h2>${D} ${unitWord(true)}, one band per kind of work</h2>
        <p>Bars in a band never overlap; a band gets another row when two of its tasks share a ${esc(unitWord())}. The current ${esc(unitWord())} is shaded.</p></div>
      <div class="legend"><span><i style="background:#C8FF4D"></i>✓ done (full colour)</span><span><i style="background:${mix('#C8FF4D', '#111318', 0.22)}"></i>not done yet</span><span><i style="background:#111318;outline:2px solid #EBECEF;outline-offset:-2px"></i>▶ in progress</span><span><i style="background:#111318;outline:3px solid #F2A33A;outline-offset:-3px"></i>‖ paused</span><span><i style="background:#212429"></i>${hasSteps() ? `current ${esc(unitWord())}` : 'today'}</span></div>
      <figure><div class="scroll tl"><svg viewBox="0 0 ${W + 8} ${H}" role="img" aria-label="Timeline of all tasks over ${D} ${unitWord(true)}, one band per kind of work.">${out.join('')}</svg></div></figure>
    </section>`;
  }

  // ---- days
  function changesFor(p, id) { return p.changes.filter(c => c.tasks.includes(id)); }

  function taskItem(p, t, d) {
    const c = p.categories.find(x => x.id === t.cat) || { name: t.cat, color: '#A9AAAC' };
    const m = p.milestones.find(x => x.id === t.feeds);
    const linked = changesFor(p, t.id);
    const anchor = d === t.start ? ` id="task-${esc(t.id)}"` : '';
    return `<li style="--c:${c.color}" data-task="${esc(t.id)}"${anchor}>
      <div class="it-head"><span class="kind">${esc(c.name)}</span>
        <select class="st-select st-${t.status}" data-act="task-status" data-id="${esc(t.id)}" aria-label="Status of ${esc(t.name)}">
          ${['todo', 'active', 'paused', 'done'].map(s => `<option value="${s}"${s === t.status ? ' selected' : ''}>${LABEL[s]}</option>`).join('')}
        </select></div>
      <strong>${esc(t.name)}</strong>
      <span class="dim">${esc(t.id)} · ${days(t)}${m ? ` · feeds ${esc(m.name)}` : ''}</span>
      ${t.detail ? `<p>${md(t.detail)}</p>` : ''}
      ${t.doneWhen ? `<p class="dw"><b>Done when</b>${md(t.doneWhen)}</p>` : ''}
      ${linked.length ? `<div class="linked"><span class="k">Changes for this task</span>${linked.map(ch => `<button data-act="goto-change" data-id="${esc(ch.id)}"><span class="lid">${esc(ch.id)}</span><span class="lt">${esc(trunc(ch.title, 60))}</span>${ch.files.length ? delta(ch.files) : ''}</button>`).join('')}</div>` : ''}
      <div class="item-btns"><button class="btn ghost" data-act="edit-task" data-id="${esc(t.id)}">Edit</button>
        ${S.st.claude.available ? `<button class="btn ghost" data-act="ask-task" data-id="${esc(t.id)}">Ask Claude</button>` : ''}</div>
    </li>`;
  }

  function daysHtml(p) {
    if (!p.tasks.length) return '';
    const cards = [];
    for (let d = 1; d <= p.days; d++) {
      const ts = p.tasks.filter(t => t.start <= d && t.end >= d);
      if (!ts.length && d !== p.today) continue;
      const allDone = ts.length && ts.every(t => t.status === 'done');
      let state, cls = '';
      if (d < p.today) { state = allDone || !ts.length ? 'done' : 'behind'; if (state === 'behind') cls = ' behind'; }
      else if (d === p.today) state = { active: 'today', paused: 'today · paused', done: 'today · done' }[p.dayState];
      else state = d === p.today + 1 ? 'up next' : 'not started';
      const miles = p.milestones.filter(m => m.day === d).map(m => `<span class="mile">◆ ${esc(m.name)}</span>`).join('');
      const chips = ts.map(t => {
        const c = p.categories.find(x => x.id === t.cat);
        return `<span class="chip" style="--c:${c ? c.color : '#A9AAAC'}">${esc(MARK[t.status] + (t.short || t.name))}</span>`;
      }).join('');
      const key = `day:${d}`;
      cards.push(`<details class="day${d === p.today ? ' today' : ''}" data-key="${key}"${openAttr(key, d === p.today)}>
        <summary class="row"><span class="dnum">${hasSteps() ? esc(stepShort(d)) : `Day ${d}`}</span><span class="chips">${hasSteps() ? `<span class="stepname">${esc(stepName(d))}</span>` : ''}${chips}</span><span class="dright">${miles}<span class="dstate${cls}">${state}</span></span></summary>
        ${ts.length ? `<ul class="items">${ts.map(t => taskItem(p, t, d)).join('')}</ul>` : '<p class="muted" style="padding:0 18px 16px 128px">No tasks on this day.</p>'}
      </details>`);
    }
    return `<section id="days">
      <div class="sec-row"><div class="sec-head"><span class="eyebrow">${hasSteps() ? `${esc(plan().unit)} by ${esc(unitWord())}` : 'Day by day'}</span><h2>Open a ${esc(unitWord())} to see its tasks</h2>
        <p>Change a status straight from the card. Tasks list the change notes that moved them.</p></div>
        <button class="btn" data-act="new-task">Add a task</button></div>
      <div class="list days">${cards.join('')}</div>
    </section>`;
  }

  // ---- files and diffs
  function fileRow(f, extra = '') {
    const code = { added: 'A', deleted: 'D', renamed: 'R', modified: 'M' }[f.status] || 'M';
    return `<summary class="frow">${extra || `<span class="fs fs-${esc(f.status)}" title="${esc(f.status)}">${code}</span>`}
      <span class="fpath" title="${esc(f.path)}"><bdi>${esc(f.path)}</bdi></span>
      <span class="franges">${f.binary ? 'binary' : esc(f.ranges || '')}</span>
      ${f.binary ? '<span class="delta"></span>' : delta([f])}</summary>`;
  }

  function diffHtml(f) {
    if (!f) return '<div class="note">No line changes to show for this file.</div>';
    if (f.binary) return '<div class="note">Binary file: there are no lines to show.</div>';
    if (!f.hunks.length) return `<div class="note">${f.status === 'renamed' ? 'Renamed, with no line changes.' : 'No line changes.'}</div>`;
    const rows = [];
    for (const h of f.hunks) {
      rows.push(`<tr class="hh"><td colspan="4">@@ −${h.oldStart},${h.oldLines} +${h.newStart},${h.newLines} @@ ${esc(h.context)}</td></tr>`);
      for (const l of h.lines) {
        const cls = l.t === '+' ? 'a' : l.t === '-' ? 'd' : '';
        const line = l.n !== null ? l.n : l.o;
        rows.push(`<tr class="${cls}"><td class="no" data-act="open-line" data-path="${esc(f.path)}" data-line="${line}" title="Open at line ${line}">${l.o === null ? '' : l.o}</td><td class="no" data-act="open-line" data-path="${esc(f.path)}" data-line="${line}" title="Open at line ${line}">${l.n === null ? '' : l.n}</td><td class="sg">${l.t === ' ' ? '' : l.t === '-' ? '−' : '+'}</td><td>${esc(l.s)}</td></tr>`);
      }
    }
    return `<div class="diff"><table>${rows.join('')}</table>${f.truncated ? '<div class="note">Long file: the rest of its lines are not shown here.</div>' : ''}</div>`;
  }

  // lazy bodies: filled when their dropdown opens, refilled from cache after a render
  async function fill(det) {
    const body = $(':scope > .lazy-body', det);
    if (!body || body.dataset.filled === '1') return;
    const d = det.dataset;
    const key = `${d.lazy}:${d.change || d.sha || ''}:${d.path || d.group || ''}`;
    try {
      let html;
      if (d.lazy === 'wgroup') { html = groupFiles(d.group); body.innerHTML = html; body.dataset.filled = '1'; refill(body); return; }
      if (!cache.has(key)) {
        body.innerHTML = '<div class="loading">Loading the changed lines…</div>';
        let r;
        if (d.lazy === 'wfile') r = (await call('git.workingFile', { path: d.path, untracked: d.untracked === '1' })).file;
        else if (d.lazy === 'cfile') r = (await call('change.patch', { id: d.change, path: d.path })).file;
        else if (d.lazy === 'kfile') r = (await call('git.commitFile', { sha: d.sha, path: d.path })).file;
        else if (d.lazy === 'commit') r = (await call('git.commitFiles', { sha: d.sha })).files;
        cache.set(key, r);
      }
      const r = cache.get(key);
      html = d.lazy === 'commit' ? commitFiles(d.sha, r) : diffHtml(r);
      body.innerHTML = html;
      body.dataset.filled = '1';
      refill(body);
    } catch (e) {
      body.innerHTML = `<div class="note">${esc(e.message)}</div>`;
    }
  }
  function refill(root) { $$('details[open][data-lazy]', root).forEach(fill); }

  // ---- work in progress (uncommitted)
  function wipCount() {
    const w = S.working;
    if (!w) return 'Reading git…';
    if (!w.isRepo) return 'Not a git repository';
    const n = w.files.length + (w.untrackedHidden || 0);
    return n ? `${n} file${n === 1 ? '' : 's'} differ from the last commit · +${sum(w.files, 'added')} −${sum(w.files, 'removed')}` : 'Nothing differs from the last commit';
  }
  function groups() {
    const g = new Map();
    for (const f of (S.working && S.working.files) || []) {
      const seg = f.path.includes('/') ? f.path.split('/')[0] + '/' : '(top level)';
      if (!g.has(seg)) g.set(seg, []);
      g.get(seg).push(f);
    }
    return g;
  }
  function wipBody() {
    const w = S.working;
    if (!w) return '<div class="loading">Reading the working tree…</div>';
    if (!w.isRepo) return '<div class="note">This project is not a git repository, so there is no diff to log. Change notes can still be written by hand.</div>';
    if (!w.files.length) return '<div class="note">Nothing differs from the last commit.</div>';
    const g = groups();
    const out = [];
    for (const [seg, fs] of g) {
      const key = `wg:${seg}`;
      const chosen = fs.filter(f => S.sel.has(f.path)).length;
      out.push(`<details class="grp" data-key="${esc(key)}" data-lazy="wgroup" data-group="${esc(seg)}"${openAttr(key, g.size === 1)}>
        <summary>${esc(seg)} · ${fs.length} file${fs.length === 1 ? '' : 's'} · <span class="a" style="color:var(--ok)">+${sum(fs, 'added')}</span> <span style="color:var(--bad)">−${sum(fs, 'removed')}</span>${chosen ? ` · ${chosen} chosen` : ''}</summary>
        <div class="lazy-body"></div></details>`);
    }
    if (w.untrackedHidden) out.push(`<div class="note">${w.untrackedHidden} more new files are not listed.</div>`);
    return `<div class="files">${out.join('')}</div>`;
  }
  function groupFiles(seg) {
    const fs = groups().get(seg) || [];
    const limit = S.ui.open[`wgall:${seg}`] ? fs.length : 150;
    const rows = fs.slice(0, limit).map(f => {
      const key = `wf:${f.path}`;
      const box = `<input type="checkbox" data-act="sel-file" data-path="${esc(f.path)}"${S.sel.has(f.path) ? ' checked' : ''} aria-label="Include ${esc(f.path)} in the change note">`;
      return `<details data-key="${esc(key)}" data-lazy="wfile" data-path="${esc(f.path)}" data-untracked="${f.untracked ? 1 : 0}"${openAttr(key)}>${fileRow(f, box)}<div class="lazy-body"></div></details>`;
    });
    if (fs.length > limit) rows.push(`<div class="more-row"><button class="btn ghost" data-act="show-all" data-group="${esc(seg)}">Show all ${fs.length} files</button></div>`);
    return rows.join('');
  }
  function wipHtml() {
    const git = S.st.git;
    const cl = S.st.claude.available;
    return `<section id="wip">
      <div class="sec-head"><span class="eyebrow">Work in progress · not committed yet</span><h2>What changed since the last commit</h2>
        <p>Open a file to see its changed lines. Choose files (or none for all) and log them as a change note with what changed and why${cl ? '; Claude can draft the words from the diff' : ''}.</p></div>
      ${git.isRepo ? `<div class="wip-tools"><span class="mono small" id="wip-count">${esc(wipCount())}</span>
        <span class="btns"><button class="btn ghost" data-act="refresh-wip">Refresh</button>
        <button class="btn ghost" data-act="sel-none">Clear choice</button>
        <button class="btn primary" data-act="log-working">Log as a change…</button></span></div>` : ''}
      <div id="wip-body">${wipBody()}</div>
    </section>`;
  }

  // ---- change notes
  function changesHtml(p) {
    const list = p.changes.map((c, i) => {
      const key = `ch:${c.id}`;
      const files = c.files.map(f => {
        const fk = `cf:${c.id}:${f.path}`;
        return `<details data-key="${esc(fk)}" data-lazy="cfile" data-change="${esc(c.id)}" data-path="${esc(f.path)}"${openAttr(fk)}>${fileRow(f)}<div class="lazy-body"></div></details>`;
      }).join('');
      const taskChips = c.tasks.map(id => {
        const t = p.tasks.find(x => x.id === id);
        const cat = t && p.categories.find(x => x.id === t.cat);
        return `<span class="chip" style="--c:${cat ? cat.color : '#A9AAAC'}" title="${esc(t ? t.name : id)}">${esc(id)}</span>`;
      }).join('');
      return `<details class="change" id="change-${esc(c.id)}" data-key="${esc(key)}"${openAttr(key, i === 0)}>
        <summary class="row"><time>${fdate(c.date)}</time><span><span class="cid">${esc(c.id)}</span>${esc(c.title)}</span>
          <span class="dright"><span class="chips">${taskChips}</span>${c.files.length ? delta(c.files) : ''}${c.by ? `<span class="by">${esc(c.by)}</span>` : ''}</span></summary>
        <div class="cbody">
          ${c.summary ? `<p class="csum">${md(c.summary)}</p>` : ''}
          <div class="cgrid"><div><h4>What changed</h4><p>${md(c.what) || '<span class="muted">Not written yet.</span>'}</p></div>
            <div><h4>Why</h4><p>${md(c.why) || '<span class="muted">Not written yet.</span>'}</p></div></div>
          ${c.files.length ? `<h4>Files and lines · ${c.files.length} file${c.files.length === 1 ? '' : 's'}${c.commits.length ? ` · commit ${c.commits.map(s => `<code>${esc(s.slice(0, 7))}</code>`).join(', ')}` : ' · snapshot of uncommitted work'}</h4><div class="files">${files}</div>`
            : '<p class="muted small">No code snapshot: this note was written without a diff.</p>'}
          <div class="btns">${S.st.claude.available ? `<button class="btn claude" data-act="ask-change" data-id="${esc(c.id)}">Ask Claude about this change</button>` : ''}
            <button class="btn ghost" data-act="edit-change" data-id="${esc(c.id)}">Edit words</button>
            <button class="btn ghost danger" data-act="delete-change" data-id="${esc(c.id)}">Delete</button></div>
        </div>
      </details>`;
    }).join('');
    return `<section id="changes">
      <div class="sec-head"><span class="eyebrow">Change log · newest first</span><h2>Every change, what it touched and why</h2>
        <p>Open a change for its summary, what changed and why, then open a file for the exact lines. Click a line number to open the file there.</p></div>
      ${p.changes.length ? `<div class="list changes">${list}</div>` : '<p class="muted">No change notes yet. Log one from <a href="#wip" data-act="nav" data-id="wip">work in progress</a>, from a commit, or let Claude Code log them through the MCP server.</p>'}
    </section>`;
  }

  // ---- commits
  function commitFiles(sha, files) {
    if (!files || !files.length) return '<div class="note">No files in this commit (a merge, perhaps).</div>';
    return `<div class="files">${files.map(f => {
      const key = `kf:${sha}:${f.path}`;
      return `<details data-key="${esc(key)}" data-lazy="kfile" data-sha="${esc(sha)}" data-path="${esc(f.path)}"${openAttr(key)}>${fileRow(f)}<div class="lazy-body"></div></details>`;
    }).join('')}</div>`;
  }
  function commitsBody() {
    if (!S.commits) return '<div class="loading">Reading commits…</div>';
    if (!S.commits.length) return '<p class="muted">No commits yet.</p>';
    return `<div class="list">${S.commits.map(c => {
      const key = `cm:${c.sha}`;
      return `<details class="commit" data-key="${esc(key)}" data-lazy="commit" data-sha="${esc(c.sha)}"${openAttr(key)}>
        <summary class="row"><time>${fdate(c.date)}</time><span><span class="sha">${esc(c.short)}</span>${esc(c.subject)}</span>
        <span class="dright"><span class="delta">${c.files} file${c.files === 1 ? '' : 's'} · <span class="a">+${c.added}</span> <span class="r">−${c.removed}</span></span>
          ${c.change ? `<button class="btn ghost" data-act="goto-change" data-id="${esc(c.change)}">${esc(c.change)}</button>` : `<button class="btn ghost" data-act="log-commit" data-sha="${esc(c.sha)}">Log as change…</button>`}</span></summary>
        <div class="lazy-body" style="margin:0 18px 16px 142px"></div></details>`;
    }).join('')}</div>`;
  }
  function commitsHtml() {
    if (!S.st.git.isRepo) return '';
    return `<section id="commits">
      <div class="sec-head"><span class="eyebrow">Commits · ${esc(S.st.git.branch)}</span><h2>Recent commits</h2>
        <p>Every commit with the files and lines it touched. Link one to a change note to give it a why.</p></div>
      <div id="commits-body">${commitsBody()}</div>
    </section>`;
  }

  // ---- Claude panel
  function claudeHtml(p) {
    const c = S.st.claude;
    const off = !c.available;
    const props = S.proposals;
    return `<section id="claude">
      <div class="sec-head"><span class="eyebrow">Plan with Claude</span><h2>Map out the next stretch, or ask about the project</h2>
        <p>${off ? esc(c.reason) : 'Claude runs through Claude Code with your login, read-only: it can look at the project files but changes nothing. Each answer takes a little while.'}</p></div>
      <div class="panel">
        <div><h3>Propose tasks</h3>
          <form data-form="propose"><label class="f">What do you want to plan?<textarea name="goal" placeholder="e.g. Add a settings page with volume and key binding, before beta.1"${off ? ' disabled' : ''}></textarea></label>
          <div class="btns"><button class="btn claude" type="submit"${off || S.busy.propose ? ' disabled' : ''}>${S.busy.propose ? 'Claude is planning…' : 'Propose tasks'}</button></div></form>
          ${props ? `<form data-form="add-proposals">${props.note ? `<p class="muted small">${esc(props.note)}</p>` : ''}
            <ul class="proposals">${props.tasks.map((t, i) => {
              const cat = p.categories.find(x => x.id === t.cat);
              return `<li style="--c:${cat ? cat.color : '#A9AAAC'}"><input type="checkbox" name="pick" value="${i}" checked aria-label="Add ${esc(t.name)}"><div><strong>${esc(t.name)}</strong> <span class="dim">${esc(cat ? cat.name : t.cat)} · ${days(t)}</span><div class="pd">${esc(t.detail)}${t.doneWhen ? ` Done when: ${esc(t.doneWhen)}` : ''}</div></div></li>`;
            }).join('')}</ul>
            <div class="btns"><button class="btn primary" type="submit">Add chosen tasks</button><button class="btn ghost" type="button" data-act="drop-proposals">Discard</button>${props.cost ? `<span class="cost">≈ $${props.cost.toFixed(2)} of usage</span>` : ''}</div></form>` : ''}
        </div>
        <div><h3>Ask about the project</h3>
          <form data-form="ask-plan"><label class="f">Question<textarea name="q" placeholder="e.g. What is left before beta.1, and what is at risk?"${off ? ' disabled' : ''}></textarea></label>
          <div class="btns"><button class="btn claude" type="submit"${off || S.busy.ask ? ' disabled' : ''}>${S.busy.ask ? 'Claude is reading…' : 'Ask Claude'}</button></div></form>
          <div class="chat-head" id="chat-head"${S.chat.length ? '' : ' hidden'}><span class="k">This session's questions · kept until you close ${host.kind === 'vscode' ? 'VS Code' : 'the app'}</span><button class="btn ghost sm" type="button" data-act="clear-chat">Clear</button></div>
          <div class="chat" id="chat-thread">${S.chat.length ? chatHtml(S.chat) : ''}</div>
        </div>
      </div>
    </section>`;
  }

  // ------------------------------------------------------------------ dialogs
  function dialog(html, onSubmit, { wide = false } = {}) {
    const d = document.createElement('dialog');
    if (wide) d.style.width = 'min(980px, calc(100vw - 32px))';
    d.innerHTML = `<form method="dialog">${html}</form>`;
    $('#dialogs').appendChild(d);
    const form = $('form', d);
    form.addEventListener('submit', async e => {
      e.preventDefault();
      const btn = e.submitter;
      if (btn && btn.value === 'cancel') { d.close(); return; }
      try {
        if (btn) btn.disabled = true;
        const keep = await onSubmit(form, btn ? btn.value : '');
        if (keep !== 'keep') d.close();
      } catch (err) { fail(err); } finally { if (btn) btn.disabled = false; }
    });
    d.addEventListener('close', () => d.remove());
    d.showModal();
    const first = $('input[type=text], textarea', d);
    if (first) first.focus();
    return d;
  }
  const head = (title, sub = '') => `<div class="dh"><div><span class="eyebrow">${esc(sub)}</span><h2>${esc(title)}</h2></div><button class="btn ghost" value="cancel" formnovalidate>Close</button></div>`;
  const val = (f, n) => (f.elements[n] ? f.elements[n].value : '');
  const checked = (f, n) => $$(`input[name="${n}"]:checked`, f).map(i => i.value);

  function taskPicks(p, name, chosen = [], { label = '', open = false } = {}) {
    return `<div class="picks" role="group" aria-label="${esc(label)}">${p.categories.map(c => {
      const ts = p.tasks.filter(t => t.cat === c.id && (!open || t.status !== 'done'));
      if (!ts.length) return '';
      return `<span class="k" style="color:${c.color};margin-top:4px">${esc(c.name)}</span>${ts.map(t => `<label><input type="checkbox" name="${name}" value="${esc(t.id)}"${chosen.includes(t.id) ? ' checked' : ''}><span class="pid">${esc(t.id)}</span><span>${esc(MARK[t.status] + t.name)}</span></label>`).join('')}`;
    }).join('')}</div>`;
  }

  function taskDialog(id) {
    const p = S.st.plan;
    const t = p.tasks.find(x => x.id === id) || { cat: p.categories[0].id, name: '', short: '', start: p.today, end: p.today, feeds: p.milestones[0] ? p.milestones[0].id : '', detail: '', doneWhen: '', status: 'todo' };
    dialog(`${head(id ? `Edit ${id}` : 'Add a task', 'Task')}
      <label class="f">Name<input type="text" name="name" required value="${esc(t.name)}"></label>
      <div class="grid4">
        <label class="f">Kind of work<select class="in" name="cat">${p.categories.map(c => `<option value="${esc(c.id)}"${c.id === t.cat ? ' selected' : ''}>${esc(c.name)}</option>`).join('')}</select></label>
        <label class="f">Status<select class="in" name="status">${['todo', 'active', 'paused', 'done'].map(s => `<option value="${s}"${s === t.status ? ' selected' : ''}>${LABEL[s]}</option>`).join('')}</select></label>
        <label class="f">First ${esc(unitWord())}${stepField('start', t.start, p.days)}</label>
        <label class="f">Last ${esc(unitWord())}${stepField('end', t.end, p.days)}</label>
      </div>
      <div class="grid2">
        <label class="f">Short label (timeline)<input type="text" name="short" maxlength="24" value="${esc(t.short)}"></label>
        <label class="f">Feeds release<select class="in" name="feeds"><option value="">none</option>${p.milestones.map(m => `<option value="${esc(m.id)}"${m.id === t.feeds ? ' selected' : ''}>${esc(m.name)}</option>`).join('')}</select></label>
      </div>
      <label class="f">What it involves<textarea name="detail">${esc(t.detail)}</textarea></label>
      <label class="f">Done when<input type="text" name="doneWhen" value="${esc(t.doneWhen)}"></label>
      <div class="btns">${id ? '<button class="btn ghost danger" value="delete" formnovalidate>Delete task</button>' : ''}<span style="flex:1"></span>
        <button class="btn ghost" value="cancel" formnovalidate>Cancel</button><button class="btn primary" value="save">Save</button></div>`,
    async (f, action) => {
      if (action === 'delete') {
        if (!confirmInline(f, `Delete ${id}? Change notes keep their words but lose the link.`)) return 'keep';
        await call('task.remove', { id }); toast(`Deleted ${id}`); return load();
      }
      const start = +val(f, 'start') || 1;
      const task = { id: id || undefined, name: val(f, 'name').trim(), cat: val(f, 'cat'), status: val(f, 'status'), start, end: Math.max(start, +val(f, 'end') || start), short: val(f, 'short').trim(), feeds: val(f, 'feeds'), detail: val(f, 'detail').trim(), doneWhen: val(f, 'doneWhen').trim() };
      const r = await call('task.upsert', { task });
      toast(id ? `Saved ${id}` : `Added ${r.id}`);
      return load();
    });
  }

  // A second click on a destructive button confirms it (no browser dialogs).
  function confirmInline(f, msg) {
    if (f.dataset.confirm === msg) return true;
    f.dataset.confirm = msg;
    toast(`${msg} Press the button again to confirm.`, true);
    return false;
  }

  function changeDialog({ mode, id, sha }) {
    const p = S.st.plan;
    const c = mode === 'edit' ? p.changes.find(x => x.id === id) : { title: '', summary: '', what: '', why: '', tasks: [] };
    const cl = S.st.claude.available && mode !== 'edit';
    const chosen = [...S.sel];
    const scope = mode === 'working'
      ? (chosen.length ? `${chosen.length} chosen file${chosen.length === 1 ? '' : 's'}` : `all ${(S.working && S.working.files.length) || 0} uncommitted files`)
      : mode === 'commit' ? `commit ${sha.slice(0, 7)}` : id;
    dialog(`${head(mode === 'edit' ? `Edit ${id}` : 'Log a change', `Change note · ${scope}`)}
      ${cl ? `<div class="grid2" style="align-items:end"><label class="f">Note for Claude (optional)<input type="text" name="hint" placeholder="e.g. this is the fix for the ledge bug"></label>
        <div class="btns"><button class="btn claude" value="draft" formnovalidate>Draft with Claude</button><span class="cost" data-cost></span></div></div>` : ''}
      <label class="f">Title<input type="text" name="title" required maxlength="120" value="${esc(c.title)}"></label>
      <label class="f">Summary (one sentence)<input type="text" name="summary" value="${esc(c.summary)}"></label>
      <div class="grid2"><label class="f">What changed<textarea name="what" rows="6">${esc(c.what)}</textarea></label>
        <label class="f">Why<textarea name="why" rows="6">${esc(c.why)}</textarea></label></div>
      <div class="grid2"><div class="f"><span class="k">Tasks it moves forward</span>${taskPicks(p, 'tasks', c.tasks, { label: 'Tasks it moves forward' })}</div>
        ${mode !== 'edit' ? `<div class="f"><span class="k">Tasks it finishes (marked done)</span>${taskPicks(p, 'complete', [], { label: 'Tasks it finishes', open: true })}</div>` : '<div></div>'}</div>
      <div class="btns"><span style="flex:1"></span><button class="btn ghost" value="cancel" formnovalidate>Cancel</button><button class="btn primary" value="save">${mode === 'edit' ? 'Save' : 'Log change'}</button></div>`,
    async (f, action) => {
      if (action === 'draft') {
        const btn = $('button[value=draft]', f);
        btn.textContent = 'Claude is reading the diff…';
        try {
          const r = mode === 'commit'
            ? await call('claude.draftCommit', { sha, hint: val(f, 'hint') })
            : await call('claude.draftWorking', { paths: chosen, hint: val(f, 'hint') });
          for (const k of ['title', 'summary', 'what', 'why']) if (r[k]) f.elements[k].value = r[k];
          for (const box of $$('input[name=tasks]', f)) box.checked = r.tasks.includes(box.value) || box.checked;
          const cost = $('[data-cost]', f);
          if (cost && r.cost) cost.textContent = `≈ $${r.cost.toFixed(2)} of usage`;
        } finally { btn.textContent = 'Draft with Claude'; }
        return 'keep';
      }
      const body = { title: val(f, 'title').trim(), summary: val(f, 'summary').trim(), what: val(f, 'what').trim(), why: val(f, 'why').trim(), tasks: checked(f, 'tasks') };
      if (mode === 'edit') { await call('change.upsert', { change: { ...c, ...body } }); toast(`Saved ${id}`); return load(); }
      const r = mode === 'commit'
        ? await call('change.logCommit', { ...body, sha })
        : await call('change.logWorking', { ...body, paths: chosen, complete: checked(f, 'complete') });
      if (mode === 'commit') for (const t of checked(f, 'complete')) await call('task.status', { id: t, status: 'done' });
      S.sel.clear();
      S.ui.open[`ch:${r.id}`] = true; saveUi();
      toast(`Logged ${r.id}`);
      await load();
      goto(`change-${r.id}`);
      return undefined;
    }, { wide: true });
  }

  function statusDialog() {
    const p = S.st.plan;
    dialog(`${head('Where it stands', 'Status')}
      <div class="grid2"><label class="f">Current ${esc(unitWord())}${stepField('today', p.today, p.days)}</label>
        <label class="f">Today's state<select class="in" name="dayState">${['active', 'paused', 'done'].map(s => `<option value="${s}"${s === p.dayState ? ' selected' : ''}>${{ active: 'in progress', paused: 'paused', done: 'done' }[s]}</option>`).join('')}</select></label></div>
      <label class="f">Latest news<textarea name="latest" rows="5">${esc(p.latest)}</textarea></label>
      <label class="f">Waiting on you (one per line, **bold** allowed)<textarea name="waiting" rows="5">${esc(p.waiting.join('\n'))}</textarea></label>
      <div class="btns"><span style="flex:1"></span><button class="btn ghost" value="cancel" formnovalidate>Cancel</button><button class="btn primary" value="save">Save</button></div>`,
    async f => {
      await call('status.update', { today: +val(f, 'today'), dayState: val(f, 'dayState'), latest: val(f, 'latest').trim(), waiting: val(f, 'waiting').split('\n').map(s => s.trim()).filter(Boolean) });
      toast('Status saved'); return load();
    });
  }

  function planDialog() {
    const p = S.st.plan;
    const catRow = c => `<div class="er" data-row="cat"><input type="text" name="cname" value="${esc(c.name)}" aria-label="Name" required><input type="color" name="ccolor" value="${esc(c.color)}" aria-label="Colour"><input type="text" name="cblurb" value="${esc(c.blurb)}" aria-label="Description"><input type="hidden" name="cid" value="${esc(c.id)}"><input type="hidden" name="cprefix" value="${esc(c.prefix || '')}"><button class="btn ghost" type="button" data-act="row-del" title="Remove">✕</button></div>`;
    const msRow = m => `<div class="er ms" data-row="ms"><input type="text" name="mname" value="${esc(m.name)}" aria-label="Release name" required><input type="text" name="mwhen" value="${esc(m.when)}" aria-label="When"><input type="number" name="mday" min="1" value="${m.day == null ? '' : m.day}" aria-label="Day"><label class="small"><input type="checkbox" name="mgate"${m.gate ? ' checked' : ''}> gate</label><input type="hidden" name="mid" value="${esc(m.id)}"><button class="btn ghost" type="button" data-act="row-del" title="Remove">✕</button></div>`;
    const decRow = d => `<div class="er dec" data-row="dec"><input type="text" name="dlabel" value="${esc(d.label)}" aria-label="Label"><input type="text" name="dvalue" value="${esc(d.value)}" aria-label="Decision"><input type="text" name="dnote" value="${esc(d.note)}" aria-label="Note"><button class="btn ghost" type="button" data-act="row-del" title="Remove">✕</button></div>`;
    const d = dialog(`${head('Plan settings', 'Plan')}
      <div class="grid2"><label class="f">Title<input type="text" name="title" required value="${esc(p.title)}"></label>
        <div class="grid2"><label class="f">Version tag<input type="text" name="tag" value="${esc(p.tag)}"></label><label class="f">Length (${esc(unitWord(true))})<input type="number" name="days" min="1" max="365" value="${p.days}"${hasSteps() ? ' readonly title="Set by the named steps in the plan"' : ''}></label></div></div>
      <label class="f">One-line description<textarea name="lede" rows="2">${esc(p.lede)}</textarea></label>
      <div class="f"><span class="k">Kinds of work (name · colour · description)</span><div class="edit-rows" data-rows="cat">${p.categories.map(catRow).join('')}</div>
        <div class="btns"><button class="btn ghost" type="button" data-act="row-add" data-kind="cat">Add a kind of work</button></div></div>
      <div class="f"><span class="k">Releases (name · when · day · gate)</span><div class="edit-rows" data-rows="ms">${p.milestones.map(msRow).join('')}</div>
        <div class="btns"><button class="btn ghost" type="button" data-act="row-add" data-kind="ms">Add a release</button></div></div>
      <div class="f"><span class="k">Decisions the plan rests on (label · decision · note)</span><div class="edit-rows" data-rows="dec">${p.decisions.map(decRow).join('')}</div>
        <div class="btns"><button class="btn ghost" type="button" data-act="row-add" data-kind="dec">Add a decision</button></div></div>
      ${S.st.claude.available ? `<div class="f"><span class="k">Step prompts</span><p class="small muted">Claude writes steps and prompts only for the tasks you tick, never by itself (about $1–2 a task).</p>
        <div class="btns"><button class="btn claude" type="button" data-act="auto-pick">Choose tasks to write prompts for…</button></div></div>` : ''}
      <div class="btns"><span style="flex:1"></span><button class="btn ghost" value="cancel" formnovalidate>Cancel</button><button class="btn primary" value="save">Save</button></div>`,
    async f => {
      const slug = (s, used) => { let b = s.toLowerCase().replace(/[^a-z0-9]+/g, '').slice(0, 12) || 'x'; let id = b, n = 2; while (used.has(id)) id = `${b}${n++}`; used.add(id); return id; };
      const usedC = new Set(), usedM = new Set();
      const cats = $$('[data-row=cat]', f).map(r => ({ id: $('[name=cid]', r).value, name: $('[name=cname]', r).value.trim(), color: $('[name=ccolor]', r).value, blurb: $('[name=cblurb]', r).value.trim(), prefix: $('[name=cprefix]', r).value || undefined })).filter(c => c.name);
      for (const c of cats) if (c.id) usedC.add(c.id);
      for (const c of cats) if (!c.id) c.id = slug(c.name, usedC);
      const ms = $$('[data-row=ms]', f).map(r => ({ id: $('[name=mid]', r).value, name: $('[name=mname]', r).value.trim(), when: $('[name=mwhen]', r).value.trim(), day: $('[name=mday]', r).value ? +$('[name=mday]', r).value : null, gate: $('[name=mgate]', r).checked })).filter(m => m.name);
      for (const m of ms) if (m.id) usedM.add(m.id);
      for (const m of ms) if (!m.id) m.id = slug(m.name, usedM);
      if (!cats.length) throw new Error('Keep at least one kind of work.');
      const removed = p.categories.filter(c => !cats.find(x => x.id === c.id)).filter(c => p.tasks.some(t => t.cat === c.id));
      if (removed.length) throw new Error(`"${removed[0].name}" still has tasks. Move or delete them first.`);
      const decisions = $$('[data-row=dec]', f).map(r => ({ label: $('[name=dlabel]', r).value.trim(), value: $('[name=dvalue]', r).value.trim(), note: $('[name=dnote]', r).value.trim() })).filter(x => x.label || x.value);
      const plan = { ...p, title: val(f, 'title').trim(), tag: val(f, 'tag').trim(), lede: val(f, 'lede').trim(), days: Math.max(1, +val(f, 'days') || p.days), categories: cats, milestones: ms, decisions };
      await call('plan.save', { plan, rev: p.rev });
      toast('Plan saved'); return load();
    }, { wide: true });
    d.addEventListener('click', e => {
      const b = e.target.closest('[data-act]');
      if (!b) return;
      if (b.dataset.act === 'auto-pick') promptPicker().catch(fail); // opens over the settings, which keep their edits
      if (b.dataset.act === 'row-del') b.closest('.er').remove();
      if (b.dataset.act === 'row-add') {
        const box = $(`[data-rows=${b.dataset.kind}]`, d);
        const fresh = { cat: catRow({ id: '', name: '', color: '#A9AAAC', blurb: '' }), ms: msRow({ id: '', name: '', when: '', day: null, gate: false }), dec: decRow({ label: '', value: '', note: '' }) }[b.dataset.kind];
        box.insertAdjacentHTML('beforeend', fresh);
        $('.er:last-child input', box).focus();
      }
    });
  }

  function askDialog({ changeId, taskId }) {
    const p = S.st.plan;
    const subject = changeId ? p.changes.find(c => c.id === changeId) : p.tasks.find(t => t.id === taskId);
    const label = changeId ? `${changeId} · ${subject.title}` : `${taskId} · ${subject.name}`;
    dialog(`${head('Ask Claude', label)}
      <label class="f">Question<textarea name="q" required placeholder="${changeId ? 'e.g. Could this break replays? Which lines matter most?' : 'e.g. What would it take to finish this, and where in the code?'}"></textarea></label>
      <div class="btns"><span style="flex:1"></span><button class="btn ghost" value="cancel" formnovalidate>Close</button><button class="btn claude" value="ask">Ask</button></div>
      <div class="chat" data-thread data-kind="${changeId ? 'change' : 'task'}" data-ref="${esc(changeId || taskId)}">${chatHtml(chatAbout(changeId ? 'change' : 'task', changeId || taskId))}</div>`,
    async (f) => {
      const q = val(f, 'q');
      f.elements.q.value = '';
      try { await askClaude({ question: q, changeId, taskId }); } catch { /* the answer in the thread says what went wrong */ }
      return 'keep';
    });
  }

  // Choose the tasks Claude writes steps and prompts for: open tasks with no steps, any number of them. Only the
  // ticked ones go to the queue (core/service.js auto.start); nothing is written for the rest.
  async function promptPicker() {
    const a = S.auto = await call('auto.status');
    if (a.running) { toast(`Claude is still writing prompts (${a.done.length + a.failed.length} of ${a.total} done). Wait for it, or press Stop in the Flow view.`, true); return; }
    const list = S.st.plan.tasks.filter(t => a.left.includes(t.id)).sort((x, y) => x.start - y.start);
    if (!list.length) { toast('Every open task already has steps.'); return; }
    const due = new Set(a.due);
    const d = dialog(`${head('Write prompts for chosen tasks', 'Step prompts')}
      <p class="muted small">Claude reads the code and writes 6 to 12 steps, each with its prompt, for every task you tick. It works through them one at a time in the background. Nothing is written for a task you leave unticked.</p>
      <div class="btns"><span class="k">Tick</span><button class="btn ghost sm" type="button" data-pick="all">All</button><button class="btn ghost sm" type="button" data-pick="due">Due now (${due.size})</button><button class="btn ghost sm" type="button" data-pick="none">None</button></div>
      <div class="picks tall">${list.map(t => `<label><input type="checkbox" name="pick" value="${esc(t.id)}"${due.has(t.id) ? ' data-due="1"' : ''}><span class="pid">${esc(t.id)}</span><span>${esc(t.name)}</span><span class="dim">${esc(days(t))}${due.has(t.id) ? ' · due now' : ''}</span></label>`).join('')}</div>
      <div class="btns"><span class="small" data-count></span><span style="flex:1"></span><button class="btn ghost" value="cancel" formnovalidate>Cancel</button><button class="btn claude" value="go" data-go></button></div>`,
    async f => {
      const ids = checked(f, 'pick'); // none ticked: the button is off, and the service refuses an empty list
      const r = await call('auto.start', { ids });
      toast(r.joined ? 'Another window is already writing prompts, so the ticked tasks were not added. Choose them again when it ends.'
        : `Claude is writing prompts for ${ids.length} task${ids.length === 1 ? '' : 's'} in the background, one at a time. Each task's steps appear as soon as they are written.`, r.joined);
      checkAuto();
    });
    const count = () => {
      const n = checked(d, 'pick').length, go = $('[data-go]', d);
      $('[data-count]', d).textContent = n ? `${n} ticked · about $${n}–${2 * n} of Claude usage, a few minutes each` : 'None ticked';
      go.textContent = `Write prompts for ${n} task${n === 1 ? '' : 's'}`;
      go.disabled = !n;
    };
    d.addEventListener('change', count);
    d.addEventListener('click', e => {
      const b = e.target.closest('[data-pick]');
      if (b) { for (const i of $$('input[name=pick]', d)) i.checked = b.dataset.pick === 'all' || (b.dataset.pick === 'due' && !!i.dataset.due); count(); }
    });
    count();
  }

  // ------------------------------------------------------------------ reference
  // Figures come from the plan file, so they are cleaned before they are shown:
  // only drawing elements, no event handlers, no outside links.
  const SVG_OK = new Set(['svg', 'g', 'path', 'rect', 'circle', 'ellipse', 'line', 'polyline', 'polygon', 'text', 'tspan', 'title', 'desc', 'defs', 'marker', 'lineargradient', 'radialgradient', 'stop', 'clippath', 'use', 'pattern', 'mask', 'symbol']);
  function cleanSvg(markup) {
    const doc = new DOMParser().parseFromString(String(markup || ''), 'text/html');
    const root = doc.querySelector('svg');
    if (!root) return '';
    const scrub = el => {
      for (const a of [...el.attributes]) {
        const n = a.name.toLowerCase(), v = a.value;
        const badLink = (n === 'href' || n === 'xlink:href') && !v.trim().startsWith('#');
        const badUrl = /url\(\s*['"]?\s*[^#'"\s]/i.test(v) || /javascript:|data:|expression\(/i.test(v);
        if (n.startsWith('on') || badLink || badUrl) el.removeAttribute(a.name);
      }
      for (const child of [...el.children]) {
        if (!SVG_OK.has(child.tagName.toLowerCase())) child.remove();
        else scrub(child);
      }
    };
    scrub(root);
    return root.outerHTML;
  }
  function refTable(n) {
    const t = n.table;
    const table = `<div class="table-wrap"><table>${t.head.length ? `<thead><tr>${t.head.map(h => `<th>${esc(h)}</th>`).join('')}</tr></thead>` : ''}<tbody>${t.rows.map(r => `<tr>${r.map(c => `<td>${md(c)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
    return n.svg ? `<details class="more"><summary>${esc(n.tableTitle || 'Full table')}</summary>${table}</details>` : table;
  }
  function referenceHtml(p) {
    if (!p.notes || !p.notes.length) return '';
    return `<section id="reference" class="ref-page">${p.notes.map(n => `<div class="ref">
      <div class="sec-head">${n.eyebrow ? `<span class="eyebrow">${esc(n.eyebrow)}</span>` : ''}<h2>${esc(n.title)}</h2>${n.text ? `<p>${md(n.text)}</p>` : ''}</div>
      ${n.svg || n.table ? `<figure>${n.svg ? `<div class="scroll mid ref-fig">${cleanSvg(n.svg)}</div>` : ''}${n.caption ? `<figcaption>${md(n.caption)}</figcaption>` : ''}${n.table ? refTable(n) : ''}</figure>` : ''}
    </div>`).join('')}</section>`;
  }

  // ------------------------------------------------------------------ navigation
  function goto(id) {
    const el = document.getElementById(id);
    if (!el) return;
    const page = el.closest('#app > section, #app > header');
    if (page && page.hidden) showTab(page.id || page.dataset.tab);
    const det = el.closest('details');
    if (det && !det.open) det.open = true;
    if (el.tagName === 'DETAILS') el.open = true;
    el.scrollIntoView({ block: 'center', behavior: 'smooth' });
    el.classList.add('flash');
    setTimeout(() => el.classList.remove('flash'), 1600);
  }
  function gotoTask(id) {
    const t = S.st.plan.tasks.find(x => x.id === id);
    if (!t) return;
    const day = $(`details[data-key="day:${t.start}"]`);
    if (day && !day.open) day.open = true;
    goto(`task-${id}`);
  }

  // ------------------------------------------------------------------ events
  document.addEventListener('toggle', e => {
    const d = e.target;
    if (!(d instanceof HTMLDetailsElement) || !d.dataset.key) return;
    S.ui.open[d.dataset.key] = d.open;
    saveUi();
    if (d.open && d.dataset.lazy) fill(d);
  }, true);

  document.addEventListener('click', async e => {
    const a = e.target.closest('[data-act]');
    if (!a || a.closest('dialog')) return;
    const act = a.dataset.act, id = a.dataset.id;
    try {
      switch (act) {
        case 'nav':
          e.preventDefault();
          setView(id);
          window.scrollTo(0, 0);
          break;
        case 'refresh': cache.clear(); await load(); toast('Reloaded'); break;
        case 'refresh-wip': await loadWorking(); break;
        case 'open-folder': await call('host.openFolder'); break;
        case 'auto-pick': await promptPicker(); break;
        case 'map-scan': await call('project.map'); toast('Project map checked again'); await load(); break;
        case 'map-fit': {
          // the fit is judged against the goal in the owner's words; a plan without one (imported) asks for it first
          let goal = S.st.plan.goal || '';
          if (!goal.trim()) {
            goal = await new Promise(res => {
              dialog(`${head('What is the end goal?', 'Project')}
              <p class="muted small">Claude judges the code's structure against this, in your words, not against the plan's title. It is kept on the plan.</p>
              <label class="f">End goal<textarea name="goal" rows="3" required placeholder="For example: a public beta on Steam with 4 mechs, online play and a working settings menu"></textarea></label>
              <div class="btns"><span style="flex:1"></span><button class="btn ghost" value="cancel" formnovalidate>Cancel</button><button class="btn primary" value="save">Check fit</button></div>`,
              async f => res(val(f, 'goal').trim()));
              $('#dialogs dialog:last-child').addEventListener('close', () => res(''));
            });
            if (!goal) break;
          }
          a.disabled = true; a.textContent = 'Claude is checking…'; // the panel is drawn again by load()
          try { S.proposals = await call('claude.checkFit', { goal }); } finally { await load(); }
          if (S.proposals.tasks.length) { setView('claude'); toast('Claude proposed restructure tasks: pick the ones to add.'); } else { S.proposals = null; toast('Claude found nothing to restructure for this goal.'); }
          break;
        }
        case 'map-tasks': { const r = await call('project.addRestructure'); toast(r.ids.length ? `Added ${r.ids.join(', ')}${r.skipped ? ` (${r.skipped} already in the plan)` : ''}` : 'Those restructure tasks are already in the plan.'); await load(); break; }
        case 'auto-stop': await call('auto.stop'); toast('Stopping after the task in hand. The steps written so far stay.'); await checkAuto(); break;
        case 'import-tracker': { const r = await call('host.importTracker'); if (r) { toast(`Imported ${r.tasks} tasks and ${r.changes} change notes`); await load(); } break; }
        case 'goto-task': gotoTask(id); break;
        case 'goto-change': e.preventDefault(); goto(`change-${id}`); break;
        case 'new-task': taskDialog(null); break;
        case 'edit-task': taskDialog(id); break;
        case 'ask-task': askDialog({ taskId: id }); break;
        case 'ask-change': askDialog({ changeId: id }); break;
        case 'edit-change': changeDialog({ mode: 'edit', id }); break;
        case 'delete-change':
          if (a.dataset.armed !== '1') { a.dataset.armed = '1'; a.textContent = `Delete ${id}? Click again`; setTimeout(() => { a.dataset.armed = ''; a.textContent = 'Delete'; }, 4000); break; }
          await call('change.remove', { id }); toast(`Deleted ${id}`); await load(); break;
        case 'edit-status': statusDialog(); break;
        case 'edit-plan': planDialog(); break;
        case 'log-working': changeDialog({ mode: 'working' }); break;
        case 'log-commit': e.preventDefault(); changeDialog({ mode: 'commit', sha: a.dataset.sha }); break;
        case 'sel-none': S.sel.clear(); $('#wip-body').innerHTML = wipBody(); refill($('#wip-body')); break;
        case 'show-all': S.ui.open[`wgall:${a.dataset.group}`] = true; saveUi(); { const b = a.closest('.lazy-body'); b.dataset.filled = ''; fill(b.closest('details')); } break;
        case 'open-line': {
          const r = await call('host.open', { path: a.dataset.path, line: +a.dataset.line, end: +a.dataset.end || undefined });
          toast(`Opening ${a.dataset.path.split('/').pop()} at line ${a.dataset.line}${host.kind === 'app' ? (r && r.via === 'code' ? ' in VS Code' : r && r.via === 'link' ? ' (VS Code link)' : ' (VS Code not found: opened with the default program)') : ''}`);
          break;
        }
        case 'clear-chat': S.chat = (await call('chat.clear')).items; drawChat(); break;
        case 'drop-proposals': S.proposals = null; rerenderClaude(); break;
        default: break;
      }
    } catch (err) { fail(err); }
  });

  document.addEventListener('keydown', e => {
    if ((e.key === 'Enter' || e.key === ' ') && e.target.matches && e.target.matches('svg .hit')) {
      e.preventDefault();
      gotoTask(e.target.dataset.id);
    }
  });

  document.addEventListener('change', async e => {
    const el = e.target;
    try {
      if (el.matches('[data-act=task-status]')) {
        el.className = `st-select st-${el.value}`;
        await call('task.status', { id: el.dataset.id, status: el.value });
        toast(`${el.dataset.id} is now ${LABEL[el.value]}`);
        await load();
      } else if (el.matches('[data-act=map-type]')) {
        const m = await call('project.map', { type: el.value });
        toast(el.value ? `Marked as ${m.name}` : `Back to what the files say: ${m.name || 'no clear type'}`);
        await load();
      } else if (el.matches('[data-act=sel-file]')) {
        if (el.checked) S.sel.add(el.dataset.path); else S.sel.delete(el.dataset.path);
      }
    } catch (err) { fail(err); }
  });

  function rerenderClaude() {
    const sec = $('#claude');
    if (sec) sec.outerHTML = claudeHtml(S.st.plan);
  }

  document.addEventListener('submit', async e => {
    const f = e.target;
    if (f.closest('dialog')) return;
    e.preventDefault();
    try {
      switch (f.dataset.form) {
        case 'init': await call('plan.init', { title: val(f, 'title').trim(), days: +val(f, 'days') || 14 }); await load(); break;
        case 'make-plan': {
          if (S.busy.makePlan) break;
          S.ui.makePlan = { goal: val(f, 'goal').trim(), amount: +val(f, 'amount'), unit: val(f, 'unit'), notes: val(f, 'notes').trim() };
          saveUi();
          S.busy.makePlan = true;
          $('#app').innerHTML = welcome();
          toast('Claude is reading the project and making the plan. This takes a few minutes.');
          try {
            const r = await call('claude.makePlan', S.ui.makePlan);
            delete S.ui.makePlan; saveUi();
            toast(`Plan made: ${r.tasks} tasks in ${r.categories} kinds of work, ${r.milestones} release${r.milestones === 1 ? '' : 's'}${r.cost ? ` (≈ $${r.cost.toFixed(2)} of usage)` : ''}`);
          } catch (e) { fail(e); } finally { S.busy.makePlan = false; }
          await load();
          break;
        }
        case 'propose': {
          const goal = val(f, 'goal');
          S.busy.propose = true; rerenderClaude();
          $('#claude textarea[name=goal]').value = goal;
          try { S.proposals = await call('claude.propose', { goal }); if (!S.proposals.tasks.length) toast('Claude did not propose any tasks.', true); }
          finally { S.busy.propose = false; rerenderClaude(); }
          break;
        }
        case 'add-proposals': {
          const picks = checked(f, 'pick').map(i => S.proposals.tasks[+i]);
          if (!picks.length) { toast('Choose at least one task.', true); break; }
          const r = await call('tasks.addMany', { tasks: picks });
          S.proposals = null; toast(`Added ${r.ids.join(', ')}`); await load(); break;
        }
        case 'ask-plan': {
          const q = val(f, 'q');
          if (!q.trim()) { toast('Ask a question first.', true); break; }
          S.busy.ask = true; rerenderClaude();
          $('#claude textarea[name=q]').value = '';
          try { await askClaude({ question: q }); }
          catch { /* the answer in the thread says what went wrong */ }
          finally { S.busy.ask = false; const keep = $('#claude textarea[name=q]').value; rerenderClaude(); $('#claude textarea[name=q]').value = keep; }
          break;
        }
        default: break;
      }
    } catch (err) { fail(err); }
  });

  // the Flow view (ui/flow.js) gets the helpers it shares with the board
  const flow = window.TLFlow ? window.TLFlow({
    S, call, esc, md, trunc, mix, LABEL, MARK, days, stepShort, stepName, hasSteps, unitWord, fdate,
    toast, fail, reload: () => load(), saveUi, refill, openAttr, fileRow,
    dialog, head, taskPicks, checked, val,
  }) : null;

  load();
})();

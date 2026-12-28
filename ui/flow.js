'use strict';
// Flow: the board's first view, filling the whole screen.
//
// Circles organise everything. Each day (or stage) is a circle, sized by that
// day's work, its ring filling as tasks get done. Its tasks sit around it as
// rounded shapes: finished work on the left, work still to do on the right, each
// curving into the circle. The day circles are chained in order, with release
// circles in the same chain. A shape's size is its work: real lines added and
// deleted once done, else the estimate, else a dashed rough guess.
//
// The whole plan fits the screen first. Scroll to zoom in where the mouse is,
// drag to move around, click a circle to zoom into that day, click a shape to
// open the task over the whole window (ui/steps.js): its steps, its code and
// its prompts, with the tasks related to it down the left. Drag a shape onto
// another day's circle to move it there.

window.TLFlow = function createFlow(api) {
  const { S, call, esc, md, trunc, mix, LABEL, MARK, days, stepShort, stepName, hasSteps, toast, fail, reload, saveUi, refill, dialog, head } = api;

  const C = { bg: '#15181E', bay: '#1E222A', ok: '#6F9452', warn: '#F2A33A', track: '#2C313B', accent: '#4A66E8', fg: '#ECEAE3' };
  function readTheme() {
    const cs = getComputedStyle(document.documentElement);
    const v = (n, d) => (cs.getPropertyValue(n) || '').trim() || d;
    C.bg = v('--bg', C.bg); C.bay = v('--bay', C.bay); C.ok = v('--ok', C.ok); C.track = v('--line', C.track); C.accent = v('--accent', C.accent); C.fg = v('--fg', C.fg);
  }
  // the kinds of work wear the design's palette: two hues at two values, then tints of them. The plan's own
  // colours stay in the file; this is how the board shows them.
  // Chae's rules applied: two hues (cobalt, moss), a full run of values from mid to light, nothing muddy; neighbours
  // alternate hue so two kinds side by side never read as one. Light values take dark ink (the card works that out).
  // one hue per job, all at the same bright value as the two you picked: cobalt, moss, plum, amber; then a lighter step of each
  const KIND_PALETTE = ['#4F6CF0', '#6F9452', '#7D5BC7', '#C25B8C', '#7E93F5', '#8FB36F', '#A48BE0', '#D98AB4'];
  const kindColor = cat => { const i = plan().categories.findIndex(c => c.id === cat.id); return i < 0 ? cat.color : KIND_PALETTE[i % KIND_PALETTE.length]; };
  const HOURS_PER_DAY = 6;
  const fmt = n => {
    n = Math.round(n || 0);
    if (n >= 100000) return `${Math.round(n / 1000)}k`;
    if (n >= 1000) return `${(n / 1000).toFixed(1).replace(/\.0$/, '')}k`;
    return n.toLocaleString();
  };
  const fmtH = h => (h == null ? '' : h <= 0 ? '0 h' : h < 1 ? `${Math.max(1, Math.round(h * 60))} min` : `${Math.round(h * 10) / 10} h`);
  const lum = hex => {
    const [r, g, b] = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255);
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const plan = () => S.st.plan;
  const metrics = () => S.st.metrics;
  const catOf = t => { const c = plan().categories.find(x => x.id === t.cat); return c ? { ...c, color: kindColor(c) } : { name: t.cat, color: '#A9AAAC' }; };
  const dueLabel = t => (hasSteps() ? days(t) : `Due D${t.end}`);
  const dayName = d => (hasSteps() ? stepShort(d) : `DAY ${d}`);
  // a named step that carries a decision is a milestone: its circle shows the name and opens its description
  const mileOf = d => { const s = hasSteps() ? plan().steps[d - 1] : null; return s && (s.decision || s.why || s.needs || s.info) ? s : null; };
  const $v = () => document.getElementById('flow-view');
  const stepsView = window.TLSteps ? window.TLSteps({ ...api, catOf, fmt, onClose: () => select(null) }) : null;
  const I = window.TLIcons;

  // The order of work: every unfinished task numbered by when it can and should
  // be done. A task waits for its links (or the task before it in its kind of
  // work). Among tasks that are free to start: in progress first, then paused,
  // then by day, then by kind of work. 1 is what to do next.
  function workOrder(p) {
    const ord = (a, b) => a.start - b.start || a.end - b.end || p.tasks.indexOf(a) - p.tasks.indexOf(b);
    const preds = {};
    for (const c of p.categories) {
      const chain = p.tasks.filter(t => t.cat === c.id).sort(ord);
      chain.forEach((t, i) => { preds[t.id] = t.after && t.after.length ? t.after.slice() : i ? [chain[i - 1].id] : []; });
    }
    const open = p.tasks.filter(t => t.status !== 'done');
    const left = new Set(open.map(t => t.id));
    const rank = { active: 0, paused: 1, todo: 2 };
    const catIx = id => p.categories.findIndex(c => c.id === id);
    const out = {};
    let n = 0;
    while (left.size) {
      const free = open.filter(t => left.has(t.id) && (preds[t.id] || []).every(x => !left.has(x)));
      const pool = free.length ? free : open.filter(t => left.has(t.id)); // a loop: take the earliest
      pool.sort((a, b) => rank[a.status] - rank[b.status] || a.start - b.start || catIx(a.cat) - catIx(b.cat) || p.tasks.indexOf(a) - p.tasks.indexOf(b));
      const t = pool[0];
      out[t.id] = ++n;
      left.delete(t.id);
    }
    return out;
  }
  let ORDER = {};

  // ---------------------------------------------------------------- who is working where
  // One figure stands for one worker on a task (a terminal window today, a
  // person later). A task that is in progress with nobody joined still gets
  // one figure. Each plays while its worker was seen in the last 15 minutes,
  // sleeps while the task waits, and walks over when it joins. Figures come
  // in sets of six, so every worker on a task has its own. A finished task
  // keeps a big mark instead.
  const Pets = window.TLPets;
  const LIVE_MS = 15 * 60000;
  const MAX_PETS = 24, PER_TASK = 6;
  const petSet = () => (S.ui.pet === 'off' || !Pets ? 'off' : Pets.setOf(S.ui.pet));
  const lively = t => t.status === 'active'
    && (Date.now() - Date.parse(t.touchedAt) < LIVE_MS || Date.now() - ((S.lively || {})[t.id] || 0) < LIVE_MS);
  const workersOf = (p, t) => (p.workers || []).filter(w => w.task === t.id).sort((a, b) => a.n - b.n).slice(0, PER_TASK);
  function crewOf(p, t) {
    const ws = workersOf(p, t);
    if (!ws.length) return [{ key: t.id, who: '', n: 1, live: lively(t) }];
    return ws.map(w => ({ key: `${t.id}|${w.id}`, who: w.id, n: w.n, name: w.name,
      live: t.status === 'active' && (Date.now() - Date.parse(w.at) < LIVE_MS || (ws.length === 1 && lively(t))) }));
  }
  let petAt = null; // figure key -> where it stands, kept between redraws
  let petMenuOpen = false;
  function petsHtml(p, g) {
    if (petSet() === 'off') { petAt = null; return ''; }
    const want = p.tasks.filter(t => (t.status === 'active' || t.status === 'paused') && g.shapes[t.id])
      .sort((a, b) => (ORDER[a.id] || 999) - (ORDER[b.id] || 999));
    const all = want.flatMap(t => crewOf(p, t).map((c, i) => ({ ...c, t, i }))).slice(0, MAX_PETS);
    const first = !petAt;
    const free = Object.entries(petAt || {}).filter(([k]) => !all.some(c => c.key === k)).map(([, at]) => at);
    const today = g.dayCells.find(c => c.d === clamp(p.today, 1, p.days));
    const next = {};
    const out = all.map(c => {
      const s = g.shapes[c.t.id];
      const to = { x: Math.round(s.x + s.w + 3), y: Math.round(s.y + s.h - 2), state: c.live ? 'play' : 'sleep' }; // beside the task, feet on its bottom edge
      next[c.key] = { x: to.x, y: to.y };
      // where it comes from: where it stood, else a figure whose work just ended, else today's circle
      let from = petAt && (petAt[c.key] || (c.i === 0 && petAt[c.t.id]));
      if (!from && !first) {
        free.sort((a, b) => Math.hypot(a.x - to.x, a.y - to.y) - Math.hypot(b.x - to.x, b.y - to.y));
        from = free.shift() || (today ? { x: today.cx, y: today.cy } : null);
      }
      const moves = from && (Math.abs(from.x - to.x) > 2 || Math.abs(from.y - to.y) > 2);
      return Pets.html({ kind: Pets.kindFor(petSet(), c.n), task: esc(c.t.id), who: esc(c.who), i: c.i, x: moves ? from.x : to.x, y: moves ? from.y : to.y, state: moves ? 'walk' : to.state, to: moves ? to : null });
    });
    petAt = next;
    return `<div class="fl-pets" aria-hidden="true">${out.join('')}</div>`;
  }
  // start the walks after a redraw
  function settlePets() {
    const box = $v();
    if (!box) return;
    const still = document.documentElement.classList.contains('no-motion') || (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
    box.querySelectorAll('.pet[data-to]').forEach(el => {
      const [x, y] = el.dataset.to.split(',').map(Number);
      const then = el.dataset.then;
      const dx = x - parseFloat(el.style.left), dy = y - parseFloat(el.style.top);
      const arrive = () => { el.classList.remove('is-walk', 'flip'); el.classList.add(`is-${then}`); el.style.transition = ''; };
      el.removeAttribute('data-to');
      if (still) { el.style.left = `${x}px`; el.style.top = `${y}px`; arrive(); return; }
      const ms = clamp(Math.hypot(dx, dy) / 0.26, 700, 3200);
      el.classList.toggle('flip', dx < 0);
      requestAnimationFrame(() => requestAnimationFrame(() => {
        el.style.transition = `left ${ms}ms linear, top ${ms}ms linear`;
        el.style.left = `${x}px`; el.style.top = `${y}px`;
        setTimeout(() => { if (el.isConnected) arrive(); }, ms + 40);
      }));
    });
  }
  // play or sleep, without a redraw (the clock moves on, or a file was just edited)
  function updatePets() {
    const box = $v();
    if (!box || !S.st || !S.st.plan) return;
    box.querySelectorAll('.pet:not(.is-walk)').forEach(el => {
      const t = plan().tasks.find(x => x.id === el.dataset.task);
      if (!t) return;
      const c = crewOf(plan(), t).find(x => x.who === (el.dataset.who || ''));
      if (!c) return;
      el.classList.toggle('is-play', c.live);
      el.classList.toggle('is-sleep', !c.live);
    });
  }
  setInterval(updatePets, 30000);
  const ago = iso => { const m = Math.round((Date.now() - Date.parse(iso)) / 60000); return m < 1 ? 'now' : m < 60 ? `${m} min ago` : `${Math.round(m / 60)} h ago`; };
  const petMenuHtml = () => {
    if (!Pets) return '';
    const cur = petSet();
    const p = plan();
    const set = (k, label, pic) => `<button class="pm-i${cur === k ? ' on' : ''}" data-fl="pet" data-pet="${k}" aria-pressed="${cur === k}">${pic}<span>${label}</span></button>`;
    const open = p.tasks.filter(t => t.status !== 'done');
    const ws = (p.workers || []).slice().sort((a, b) => a.n - b.n);
    const pick = open.find(t => t.id === S.ui.flowSel) || open.find(t => t.status === 'active') || open[0];
    return `<div class="fl-hud pm"${petMenuOpen ? '' : ' hidden'} aria-label="Who marks the work">
      <span class="eyebrow">Who marks the work</span>
      <div class="pm-grid">${Pets.SET_IDS.map(k => set(k, Pets.SETS[k].name, Pets.art(Pets.SETS[k].kinds[0]))).join('')}${set('off', 'None', '<span class="pm-none">—</span>')}</div>
      ${cur === 'off' ? '' : `<div class="pm-six" aria-label="The six figures of this set">${Pets.SETS[cur].kinds.map((k, i) => `<span title="${esc(Pets.NAMES[k])}${Pets.SPRITES[k].job ? ` (${Pets.SPRITES[k].job})` : ''}">${Pets.art(k)}<i>${i + 1}</i></span>`).join('')}</div>`}
      <p>One figure for each window working on a task, up to six a task. It walks over when it joins, plays while it works, sleeps while it waits. A finished task goes dark and keeps a ${cur === 'off' ? 'mark' : Pets.stampName(cur)}.</p>
      <span class="eyebrow">Working now</span>
      ${ws.length ? `<ul class="pm-who">${ws.slice(0, 12).map(w => `<li title="${esc(`${w.name} · ${w.task} · seen ${ago(w.at)}`)}">${cur === 'off' ? '<i></i>' : Pets.art(Pets.kindFor(cur, w.n))}<span><b>${w.n}</b>${esc(w.task)}</span><button class="btn ghost sm" data-fl="worker-leave" data-id="${esc(w.id)}" aria-label="Take ${esc(w.name)} off the board">${I.svg('x')}</button></li>`).join('')}</ul>${ws.length > 12 ? `<p class="pm-none-yet">and ${ws.length - 12} more</p>` : ''}`
        : '<p class="pm-none-yet">No window has joined a task yet. A task in progress shows one figure by itself.</p>'}
      ${open.length ? `<div class="pm-add"><select class="in" aria-label="Task to put a window on">${open.map(t => `<option value="${esc(t.id)}"${pick && pick.id === t.id ? ' selected' : ''}>${esc(t.id)} ${esc(trunc(t.name, 26))}</option>`).join('')}</select><button class="btn" data-fl="worker-join">Add a window</button></div>` : ''}
    </div>`;
  };

  const $vp =() => document.querySelector('#flow-view .fl-viewport');
  const $stage = () => document.querySelector('#flow-view .fl-stage');

  let geo = null;
  const cam = { s: 1, tx: 0, ty: 0, root: null, auto: true, fitS: 1, focus: null };
  // pipeline reader: which circle's row is open (full size); the others fold to a strip
  let focusRow = null;
  const FOLD = 0.34;
  let tween = null;
  let drag = null;
  let justDragged = false;

  // ---------------------------------------------------------------- layout
  function layout(p, M, aspect) {
    const D = p.days;
    const GAP = 12, SIDE = 70, CELL_GAP = 90, ARC = 96, ROW_GAP = 60, PAD = 70;
    const order = p.categories.map(c => c.id);
    const maxSize = Math.max(1, ...p.tasks.map(t => M.byTask[t.id].size));
    const shapes = {};
    for (const t of p.tasks) {
      const k = Math.sqrt(M.byTask[t.id].size / maxSize); // area follows the work
      const h = Math.round(58 + 72 * k);
      shapes[t.id] = { t, h, w: Math.round(176 + (h - 58) * 2.2), x: 0, y: 0, cell: null };
    }
    const stackH = list => list.reduce((n, t) => n + shapes[t.id].h, 0) + GAP * Math.max(0, list.length - 1);
    const stackW = list => list.reduce((n, t) => Math.max(n, shapes[t.id].w), 0);
    const sortTs = list => list.sort((a, b) => order.indexOf(a.cat) - order.indexOf(b.cat) || M.byTask[b.id].size - M.byTask[a.id].size);

    const dayCells = [];
    for (let d = 1; d <= D; d++) {
      const ts = p.tasks.filter(t => clamp(t.start, 1, D) === d);
      const left = sortTs(ts.filter(t => t.status === 'done'));
      const right = sortTs(ts.filter(t => t.status !== 'done'));
      dayCells.push({
        kind: 'day', d, ts, left, right,
        work: ts.reduce((n, t) => n + M.byTask[t.id].size, 0),
        done: left.length,
        added: left.reduce((n, t) => n + M.byTask[t.id].added, 0),
        removed: left.reduce((n, t) => n + M.byTask[t.id].removed, 0),
        hoursLeft: right.reduce((n, t) => n + M.byTask[t.id].hoursLeft, 0),
      });
    }
    const maxDay = Math.max(1, ...dayCells.map(c => c.work));
    for (const c of dayCells) {
      c.r = c.ts.length ? Math.round(64 + 48 * Math.sqrt(c.work / maxDay)) : 46;
      c.lw = stackW(c.left); c.rw = stackW(c.right);
      c.w = (c.lw ? c.lw + SIDE : 0) + 2 * c.r + (c.rw ? SIDE + c.rw : 0);
      c.h = Math.max(2 * c.r, stackH(c.left), stackH(c.right));
    }
    // a release that sits on a milestone step is that step: one circle, not two
    const rels = p.milestones.filter(m => !(m.day && mileOf(m.day))).map(m => {
      const fed = p.tasks.filter(t => t.feeds === m.id);
      return {
        kind: 'rel', m, fed, day: m.day && m.day <= D ? m.day : null,
        work: fed.reduce((n, t) => n + M.byTask[t.id].size, 0),
        done: fed.filter(t => t.status === 'done').length,
        hoursLeft: fed.reduce((n, t) => n + M.byTask[t.id].hoursLeft, 0),
      };
    });
    const maxRel = Math.max(1, ...rels.map(r => r.work));
    for (const r of rels) { r.r = Math.round(62 + 34 * Math.sqrt(r.work / maxRel)); r.w = r.h = 2 * r.r; }

    // the chain of circles: every day, each release right after its day
    const seq = [];
    for (const c of dayCells) { seq.push(c); for (const r of rels.filter(x => x.day === c.d)) seq.push(r); }
    for (const r of rels.filter(x => !x.day)) seq.push(r);

    // pipeline: milestones run down the left, the kinds of work are the columns (plan.layout, picked by hand;
    // the project's own stages take over once tasks know where they live, MODEL-1)
    if (p.layout === 'pipeline') return layoutPipeline(p, M, { shapes, dayCells, rels, seq, GAP, PAD, stackH, sortTs, focusRow });

    // wrap into the number of rows whose overall shape best matches the screen
    const rowWidth = line => line.reduce((n, c) => n + c.w, 0) + CELL_GAP * (line.length - 1);
    const total = rowWidth(seq);
    let best = null;
    for (let rows = 1; rows <= Math.max(1, Math.ceil(seq.length / 2)); rows++) {
      const target = total / rows;
      const lines = [];
      let cur = [], curW = 0;
      for (const c of seq) {
        const add = (cur.length ? CELL_GAP : 0) + c.w;
        if (cur.length && curW + add > target * 1.04 && lines.length < rows - 1) { lines.push(cur); cur = []; curW = 0; }
        curW += (cur.length ? CELL_GAP : 0) + c.w;
        cur.push(c);
      }
      if (cur.length) lines.push(cur);
      const W = Math.max(...lines.map(rowWidth));
      const H = lines.reduce((n, l) => n + ARC + Math.max(...l.map(c => c.h)), 0) + ROW_GAP * (lines.length - 1);
      const score = Math.abs(Math.log((W + 2 * PAD) / (H + 2 * PAD) / aspect));
      if (!best || score < best.score - 1e-9) best = { lines, W, H, score };
    }

    const rows = [];
    let y = PAD;
    for (const line of best.lines) {
      const rowH = Math.max(...line.map(c => c.h));
      const mid = y + ARC + rowH / 2;
      let x = PAD + (best.W - rowWidth(line)) / 2;
      for (const c of line) {
        c.x = x; c.row = rows.length; c.top = mid - c.h / 2;
        if (c.kind === 'day') {
          c.cx = x + (c.lw ? c.lw + SIDE : 0) + c.r; c.cy = mid;
          let yy = mid - stackH(c.left) / 2;
          for (const t of c.left) { const s = shapes[t.id]; s.x = Math.round(x + c.lw - s.w); s.y = Math.round(yy); s.cell = c; s.side = 'left'; yy += s.h + GAP; }
          yy = mid - stackH(c.right) / 2;
          for (const t of c.right) { const s = shapes[t.id]; s.x = Math.round(c.cx + c.r + SIDE); s.y = Math.round(yy); s.cell = c; s.side = 'right'; yy += s.h + GAP; }
        } else { c.cx = x + c.r; c.cy = mid; }
        x += c.w + CELL_GAP;
      }
      rows.push({ top: y, mid, h: rowH });
      y += ARC + rowH + ROW_GAP;
    }
    const W = best.W + 2 * PAD, H = y - ROW_GAP + PAD;

    // spokes: each task curves into its day circle (left = done, right = to do)
    const spokes = [];
    for (const c of dayCells) {
      const spread = (i, n) => (n > 1 ? i / (n - 1) : 0.5);
      c.left.forEach((t, i) => {
        const s = shapes[t.id];
        const a = Math.PI + 0.6 - spread(i, c.left.length) * 1.2;
        const px = c.cx + c.r * Math.cos(a), py = c.cy + c.r * Math.sin(a);
        const x1 = s.x + s.w, y1 = s.y + s.h / 2, dx = (px - x1) / 2;
        spokes.push({ a: t.id, b: `day:${c.d}`, d: `M${x1},${y1} C${x1 + dx},${y1} ${px - dx},${py} ${px},${py}` });
      });
      c.right.forEach((t, i) => {
        const s = shapes[t.id];
        const a = -0.6 + spread(i, c.right.length) * 1.2;
        const px = c.cx + c.r * Math.cos(a), py = c.cy + c.r * Math.sin(a);
        const x2 = s.x, y2 = s.y + s.h / 2, dx = (x2 - px) / 2;
        spokes.push({ a: t.id, b: `day:${c.d}`, d: `M${px},${py} C${px + dx},${py} ${x2 - dx},${y2} ${x2},${y2}`, out: true });
      });
    }
    // the spine: circle to circle in order, arching over the row (or down to the next row)
    const spine = [];
    for (let i = 0; i + 1 < seq.length; i++) {
      const a = seq[i], b = seq[i + 1];
      if (a.row === b.row) {
        const top = rows[a.row].top + 18;
        spine.push({ d: `M${a.cx},${a.cy - a.r} C${a.cx},${top} ${b.cx},${top} ${b.cx},${b.cy - b.r}` });
      } else {
        spine.push({ wrap: true, d: `M${a.cx},${a.cy + a.r} C${a.cx},${a.cy + a.r + 170} ${b.cx},${b.cy - b.r - 170} ${b.cx},${b.cy - b.r}` });
      }
    }
    const { chains, feeds } = linksOf(p, shapes, rels);
    return { W, H, seq, dayCells, rels, rows, shapes, spokes, spine, chains, feeds };
  }

  // order of the work (shown when a shape is pointed at): each kind's tasks in turn, or explicit
  // "comes after" links; and what feeds each release (shown when the release is pointed at)
  function linksOf(p, shapes, rels) {
    const ord = (a, b) => a.start - b.start || a.end - b.end || p.tasks.indexOf(a) - p.tasks.indexOf(b);
    const chains = [];
    const link = (from, to, bad) => {
      const a = shapes[from], b = shapes[to];
      const x1 = a.x + a.w, y1 = a.y + a.h / 2, x2 = b.x, y2 = b.y + b.h / 2;
      const dx = Math.max(60, Math.abs(x2 - x1) / 2);
      chains.push({ a: from, b: to, bad, d: `M${x1},${y1} C${x1 + dx},${y1} ${x2 - dx},${y2} ${x2},${y2}` });
    };
    for (const cat of p.categories) {
      const chain = p.tasks.filter(t => t.cat === cat.id).sort(ord);
      for (let i = 1; i < chain.length; i++) if (!chain[i].after) link(chain[i - 1].id, chain[i].id, false);
    }
    for (const t of p.tasks) for (const a of t.after || []) if (shapes[a] && a !== t.id) link(a, t.id, t.start < shapes[a].t.end && shapes[a].t.status !== 'done');
    // what feeds each release (shown when the release is pointed at)
    const feeds = [];
    for (const r of rels) {
      for (const t of r.fed) {
        const s = shapes[t.id];
        const x1 = s.x + s.w / 2, y1 = s.y + s.h / 2, x2 = r.cx, y2 = r.cy;
        feeds.push({ a: t.id, b: `rel:${r.m.id}`, d: `M${x1},${y1} C${x1},${(y1 + y2) / 2} ${x2},${(y1 + y2) / 2} ${x2},${y2}` });
      }
    }
    return { chains, feeds };
  }

  // The pipeline layout. Same pieces (circles, cards, spokes, spine) turned on their side: one row per
  // circle going down, one column per kind of work going across; a card sits in its kind's column on
  // its circle's row and fans off the circle on a curve.
  function layoutPipeline(p, M, { shapes, dayCells, rels, seq, GAP, PAD, stackH, sortTs, focusRow }) {
    const COL_GAP = 28, ROW_GAP = 28, SIDE = 56, HEAD = 44;
    // the open row keeps full-size cards and circle; folded rows shrink to a strip the eye can skim
    const open = focusRow == null ? null : clamp(focusRow, 0, seq.length - 1);
    const sc = i => (open == null || i === open ? 1 : FOLD);
    const cats = p.categories.filter(c => p.tasks.some(t => t.cat === c.id));
    for (const s of Object.values(shapes)) { s.w = Math.min(s.w, 236); s.fw = s.w; s.fh = s.h; }
    const colW = {};
    for (const c of cats) colW[c.id] = Math.max(170, ...p.tasks.filter(t => t.cat === c.id).map(t => shapes[t.id].fw));
    for (const c of seq) c.fr = c.r;
    const maxR = Math.max(...seq.map(c => c.fr));
    const cx = PAD + maxR;
    const colX = {};
    let x = cx + maxR + SIDE;
    const cols = cats.map(c => { const o = { id: c.id, name: c.name, color: kindColor(c), x, w: colW[c.id] }; colX[c.id] = x; x += colW[c.id] + COL_GAP; return o; });
    const W = x - COL_GAP + PAD;
    const rows = [];
    let y = PAD + HEAD;
    for (const c of seq) {
      const k = sc(rows.length);
      c.r = Math.round(c.fr * (k === 1 ? 1 : 0.5));
      c.folded = k !== 1;
      const byCol = {};
      if (c.kind === 'day') for (const t of sortTs([...c.ts])) { const s = shapes[t.id]; s.w = Math.round(s.fw * k); s.h = Math.round(s.fh * k); s.folded = k !== 1; (byCol[t.cat] = byCol[t.cat] || []).push(t); }
      const gap = k === 1 ? GAP : 4;
      const stack = list => list.reduce((n, t) => n + shapes[t.id].h, 0) + gap * Math.max(0, list.length - 1);
      const rowH = Math.max(2 * c.r, ...Object.values(byCol).map(stack));
      const mid = y + rowH / 2;
      c.cx = cx; c.cy = mid; c.row = rows.length; c.top = y; c.x = cx - c.r;
      if (c.kind === 'day') {
        for (const [cat, list] of Object.entries(byCol)) {
          let yy = mid - stack(list) / 2;
          for (const t of list) { const s = shapes[t.id]; s.x = Math.round(colX[cat]); s.y = Math.round(yy); s.cell = c; s.side = 'right'; yy += s.h + gap; }
        }
      }
      rows.push({ top: y, mid, h: rowH, open: k === 1 });
      y += rowH + (k === 1 ? ROW_GAP + 12 : ROW_GAP * 0.5);
    }
    const H = y - ROW_GAP + PAD;
    // spokes: circle to each card's left edge, done cards from the lower half of the ring
    const spokes = [];
    for (const c of dayCells) {
      const list = [...c.left, ...c.right];
      list.forEach((t, i) => {
        const s = shapes[t.id];
        const a = -0.7 + (list.length > 1 ? i / (list.length - 1) : 0.5) * 1.4;
        const px = c.cx + c.r * Math.cos(a), py = c.cy + c.r * Math.sin(a);
        const x2 = s.x, y2 = s.y + s.h / 2, dx = Math.max(40, (x2 - px) / 2);
        spokes.push({ a: t.id, b: `day:${c.d}`, d: `M${px},${py} C${px + dx},${py} ${x2 - dx},${y2} ${x2},${y2}`, out: t.status !== 'done' });
      });
    }
    // the spine: straight down the left, circle to circle
    const spine = [];
    for (let i = 0; i + 1 < seq.length; i++) {
      const a = seq[i], b = seq[i + 1];
      spine.push({ d: `M${a.cx},${a.cy + a.r} C${a.cx},${a.cy + a.r + 30} ${b.cx},${b.cy - b.r - 30} ${b.cx},${b.cy - b.r}` });
    }
    const { chains, feeds } = linksOf(p, shapes, rels);
    return { W, H, seq, dayCells, rels, rows, shapes, spokes, spine, chains, feeds, cols, colsTop: PAD, open, pipeline: true };
  }

  // ---------------------------------------------------------------- pieces
  let LEAD = {};
  function leadsOf(p) {
    const out = {};
    for (const c of p.categories) {
      const list = p.tasks.filter(t => t.cat === c.id && t.status !== 'done' && t.status !== 'paused').sort((a, b) => (ORDER[a.id] || 1e9) - (ORDER[b.id] || 1e9) || a.start - b.start);
      const act = list.find(t => t.status === 'active');
      if (act || list[0]) out[(act || list[0]).id] = true;
    }
    return out;
  }
  function shapeHtml(s, M) {
    const t = s.t, m = M.byTask[t.id];
    const col = catOf(t).color;
    // work still to do is light (the lighter, the further from being started); a finished task goes
    // dark, its kind's colour pulled towards the done green, and carries a big mark
    const done = t.status === 'done';
    // done: solid in its kind's colour. In progress: a stronger tint; to do: a light tint, so the kind still reads when zoomed out
    // every card wears its kind's colour at full strength (the tints read as mud); the state is the edge:
    // done solid, in progress a bright ring, to do a dashed edge in a deeper shade, paused greyed
    const fill = done ? col : C.bay;
    const darkInk = false;
    const stamp = done && Pets ? `<i class="fs-stamp" style="color:${mix(fill, darkInk ? '#111318' : '#FFFFFF', 0.34)}">${Pets.stamp(petSet())}</i>` : '';
    let meta;
    if (m.sizeFrom === 'actual') meta = `<b class="pa">+${fmt(m.added)}</b> <b class="pd">−${fmt(m.removed)}</b> lines`;
    else if (m.sizeFrom === 'estimate') meta = `est. ${fmt(m.size)} lines`;
    else meta = `guess ~${fmt(m.size)} lines`;
    const time = t.status === 'done' ? (m.spent ? `${fmtH(m.spent)} spent` : '') : `≈ ${fmtH(m.hoursLeft)}`;
    const small = s.h < 70, tall = s.h >= 100;
    const ord = ORDER[t.id];
    const title = `${t.id} · ${t.name} · ${LABEL[t.status]}${ord ? ` · number ${ord} in the order of work` : ''} · ${m.size.toLocaleString()} lines (${m.sizeFrom}) · ≈ ${fmt(m.tokens)} tokens${m.steps ? ` · ${m.steps.done}/${m.steps.total} steps done` : ''} · click to open it`;
    const planning = S.auto && S.auto.running && S.auto.current.includes(t.id);
    const lead = !!LEAD[t.id];
    return `<button class="fl-shape st-${t.status}${lead ? ' lead' : ''}${m.sizeFrom === 'guess' ? ' guess' : ''}${darkInk ? ' dark' : ''}${small ? ' sm' : ''}${tall ? ' tall' : ''}${ord === 1 ? ' next' : ''}${planning ? ' planning' : ''}${S.ui.flowSel === t.id ? ' sel' : ''}${s.folded ? ' folded' : ''}"
      data-id="${esc(t.id)}" title="${esc(title)}" aria-label="${esc(title)}"
      style="left:${s.x}px;top:${s.y}px;width:${s.w}px;height:${s.h}px;--c:${col};--edge:${col};--fill:${fill};--ink:#FFFFFF;--c2:${mix(col, '#FFFFFF', 0.3)};--c3:${mix(col, '#FFFFFF', 0.5)};--cd:${mix(col, C.bg, 0.32)};border-radius:${Math.round(s.h * 0.28)}px">
      <span class="fs-top">${I.status(t.status)}${I.svg(I.kind(catOf(t)), 'fs-kind')}<span class="fs-id">${esc(t.id)}</span>${ord ? `<span class="fs-ord">${ord === 1 ? 'NEXT' : `#${ord}`}</span>` : ''}</span>
      <span class="fs-name">${esc(t.name)}</span>
      ${small ? '' : `<span class="fs-meta">${meta}${time ? ` · ${time}` : ''} · ${esc(dueLabel(t))}</span>`}
      ${t.subtasks && !small ? `<span class="fs-steps" aria-hidden="true">${t.subtasks.map(x => `<i class="${x.status}"></i>`).join('')}</span>` : ''}
      ${agentsChip(t.id)}
      ${stamp}
    </button>`;
  }

  const ring = (frac, extra = '', colour = C.accent, dashed = false) => {
    const circ = 2 * Math.PI * 46;
    return `<svg viewBox="0 0 100 100" aria-hidden="true"><circle cx="50" cy="50" r="46" fill="none" stroke="${C.track}" stroke-width="5"${dashed ? ' stroke-dasharray="5 6"' : ''}/>
      ${frac > 0 ? `<circle cx="50" cy="50" r="46" fill="none" stroke="${colour}" stroke-width="5" stroke-linecap="round" stroke-dasharray="${(frac * circ).toFixed(1)} ${circ.toFixed(1)}" transform="rotate(-90 50 50)"/>` : ''}${extra}</svg>`;
  };

  // the run of a milestone or stage: every open task's steps go to sub-agents, each in its own
  // worktree; the badge shows the run's state and turns into Merge when branches have passed
  let RUNS = {};
  let AGENTS = {};
  function agentsChip(taskId) {
    const a = AGENTS[taskId];
    if (!a || !a.drafts.length) return '';
    const c = a.counts;
    const live = (c.sent || 0) + (c.running || 0);
    const bits = [];
    if (c.running) bits.push(`${c.running} working`); else if (c.sent) bits.push(`${c.sent} sent`);
    if (c.passed) bits.push(`${c.passed} passed`);
    if (c.merged) bits.push(`${c.merged} merged`);
    const bad = (c.failed || 0) + (c.stopped || 0) + (c.rejected || 0) + (c.denied || 0);
    if (bad) bits.push(`${bad} failed`);
    const title = a.drafts.map(d => `${d.step}: ${d.status}${d.said ? ` · ${d.said}` : ''}`).join('\n');
    return `<span class="fs-agents${live ? ' live' : ''}${bad ? ' bad' : ''}" title="${esc(title)}"><i></i>${a.drafts.length} agent${a.drafts.length === 1 ? '' : 's'} · ${esc(bits.join(' · '))}</span>`;
  }
  function runBtn(id, open) {
    if (!open) return '';
    const st = RUNS[id];
    if (!st) return `<span class="fl-run" data-run="${esc(id)}" role="button" title="Run this milestone: every open task's steps go to sub-agents, each in its own branch">${I.svg('forward')} Run</span>`;
    const passed = st.passed || 0, merged = st.merged || 0, pending = st.pending || 0, failed = (st.failed || 0) + (st.stopped || 0) + (st.rejected || 0) + (st.denied || 0);
    if (passed) return `<span class="fl-run can-merge" data-merge="${esc(id)}" role="button" title="${passed} branch${passed === 1 ? '' : 'es'} passed: merge in order">${I.svg('done')} Merge ${passed}</span>`;
    return `<span class="fl-run running${failed ? ' has-fail' : ''}" data-run="${esc(id)}" role="button" title="${pending} running · ${merged} merged${failed ? ` · ${failed} failed` : ''} · click to send again">${pending ? `${pending} running` : merged ? `${merged} merged` : `${failed} failed`}</span>`;
  }
  async function runTarget(id, { stepsWritten = false } = {}) {
    try {
      const need = stepsWritten ? [] : await call('milestone.unstepped', { id });
      if (need.length) {
        const ok = await new Promise(res => api.dialog(`<h3>Write the steps first</h3><p>${need.length} task${need.length === 1 ? ' has' : 's have'} no steps yet: ${esc(need.join(', '))}. Claude writes them one task at a time (a few minutes and about $1–2 each), then this milestone runs.</p><div class="btns"><button class="btn ghost" type="submit" value="no">Not now</button><button class="btn primary" type="submit" value="yes">Write steps, then run</button></div>`, (f, v) => { res(v === 'yes'); }));
        if (!ok) return;
        S.auto = await call('auto.start', { ids: need });
        S.ui.runAfterSteps = id;
        if (api.checkAuto) api.checkAuto();
        toast(`Writing steps for ${need.length} task${need.length === 1 ? '' : 's'}. The milestone runs when they are in.`);
        return;
      }
      const r = await call('milestone.run', { id });
      const n = r.tasks.reduce((k, t) => k + t.drafts.length, 0);
      toast(n ? `${n} draft${n === 1 ? '' : 's'} written for ${r.tasks.length} task${r.tasks.length === 1 ? '' : 's'} (${r.merge.length} in their own branches). Opening MTOS to send them.` : 'Nothing to run: no open task here has steps yet. Plan the steps first.');
      if (n) await call('host.mtos', {});
      RUNS = await call('milestone.states'); AGENTS = await call('agents.state');
      render();
    } catch (e) { fail(e); }
  }
  async function mergeTarget(id) {
    try {
      const r = await call('milestone.merge', { id });
      if (r.stopped) {
        const st = r.stopped;
        api.dialog(`<h3>Merge stopped at ${esc(st.branch)}</h3><p class="mut">${esc(st.why)}</p>
          ${st.resolver ? `<p>A resolver draft <code>${esc(st.resolver.draft)}</code> was written for MTOS: a sub-agent fixes the conflict in the branch's own worktree${st.resolver.conflicts.length ? ` (${esc(st.resolver.conflicts.join(', '))})` : ''}, then Merge again is clean.</p>` : '<p>No resolver draft could be written; fix it by hand in the worktree.</p>'}
          <div class="btns"><button class="btn ghost" type="submit" value="no">Close</button><button class="btn" type="submit" value="term">Open the worktree in a terminal</button>${st.resolver ? '<button class="btn primary" type="submit" value="mtos">Send the resolver from MTOS</button>' : ''}</div>`,
          async (f, v) => { if (v === 'term') await call('host.terminal', { dir: st.folder, shell: true }); else if (v === 'mtos') await call('host.mtos', {}); });
        if (r.merged.length) toast(`Merged ${r.merged.length} before the stop.`);
      } else toast(r.merged.length ? `Merged ${r.merged.length} branch${r.merged.length === 1 ? '' : 'es'}. Steps that passed are done on the board.` : 'Nothing to merge yet.');
      RUNS = await call('milestone.states'); AGENTS = await call('agents.state');
      await reload();
    } catch (e) { fail(e); }
  }
  function dayHtml(c, today) {
    const isToday = c.d === today;
    const frac = c.ts.length ? c.done / c.ts.length : 0;
    const bits = [];
    if (c.added || c.removed) bits.push(`<b class="pa">+${fmt(c.added)}</b> <b class="pd">−${fmt(c.removed)}</b>`);
    bits.push(c.hoursLeft ? `≈ ${fmtH(c.hoursLeft)} left` : c.ts.length ? 'all done' : 'no tasks');
    const mile = mileOf(c.d);
    const label = mile ? `Milestone ${mile.short}, ${mile.name}: ${c.done} of ${c.ts.length} tasks done. Click to read the decision, the reasons and what it needs.`
      : `${hasSteps() ? `${stepShort(c.d)} ${stepName(c.d)}` : `Day ${c.d}`}: ${c.ts.length} tasks, ${c.done} done. Click to zoom in.`;
    if (mile) return `<button class="fl-day mile${isToday ? ' today' : ''}${c.folded ? ' folded' : ''}" data-day="${c.d}" aria-label="${esc(label)}" title="${esc(label)}"
      style="left:${c.cx - c.r}px;top:${c.cy - c.r}px;width:${2 * c.r}px;height:${2 * c.r}px;--d:${2 * c.r}px">
      ${ring(frac)}
      <span class="mk">${isToday ? 'Now · ' : ''}Milestone ${c.d}</span>
      <span class="ml">${esc(mile.name)}</span>
      <span class="dn">${c.done}/${c.ts.length} done</span>
    </button>`;
    return `<button class="fl-day${isToday ? ' today' : ''}${c.ts.length ? '' : ' empty'}${c.folded ? ' folded' : ''}" data-day="${c.d}" aria-label="${esc(label)}" title="${esc(label)}"
      style="left:${c.cx - c.r}px;top:${c.cy - c.r}px;width:${2 * c.r}px;height:${2 * c.r}px;--d:${2 * c.r}px">
      ${ring(frac)}
      ${isToday ? '<span class="dt">TODAY</span>' : ''}
      ${hasSteps() && stepName(c.d) ? `<span class="dl dl-name">${esc(trunc(stepName(c.d), 24))}</span><span class="ds">${esc(stepShort(c.d))}</span>` : `<span class="dl">${esc(dayName(c.d))}</span>`}
      <span class="dn">${c.done}/${c.ts.length} done</span>
      <span class="dm">${bits.join(' · ')}</span>
      ${runBtn(`day:${c.d}`, c.ts.length - c.done)}
    </button>`;
  }

  function relHtml(r) {
    const frac = r.fed.length ? r.done / r.fed.length : 0;
    const label = `Release ${r.m.name}, ${r.m.when}: ${r.done} of ${r.fed.length} tasks done.`;
    return `<button class="fl-rel${r.m.gate ? ' gate' : ''}${frac === 1 && r.fed.length ? ' ready' : ''}${r.folded ? ' folded' : ''}" data-rel="${esc(r.m.id)}" aria-label="${esc(label)}" title="${esc(label)}"
      style="left:${r.cx - r.r}px;top:${r.cy - r.r}px;width:${2 * r.r}px;height:${2 * r.r}px;--d:${2 * r.r}px">
      ${ring(frac, '', C.ok, true)}
      <span class="rk">release</span>
      <span class="rl">${esc(trunc(r.m.name, 22))}</span>
      <span class="rw">${esc(trunc(r.m.when || '', 24))}</span>
      <span class="rn">${r.done}/${r.fed.length} tasks${r.hoursLeft ? ` · ≈ ${fmtH(r.hoursLeft)} left` : ''}</span>
      ${runBtn(r.m.id, r.fed.length - r.done)}
    </button>`;
  }

  function stageHtml(p, M, g) {
    const today = clamp(p.today, 1, p.days);
    const path = (cls, l) => `<path class="${cls}"${l.a ? ` data-a="${esc(l.a)}"` : ''}${l.b ? ` data-b="${esc(l.b)}"` : ''} d="${l.d}"/>`;
    return `<div class="fl-stage" style="width:${g.W}px;height:${g.H}px">
      <svg class="fl-svg" width="${g.W}" height="${g.H}" viewBox="0 0 ${g.W} ${g.H}" aria-hidden="true">
        <defs>
          <marker id="fl-arr" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto"><path d="M0,1 L9,5 L0,9 z" fill="#6E7178"/></marker>
          <marker id="fl-dot" viewBox="0 0 10 10" refX="5" refY="5" markerWidth="5" markerHeight="5"><circle cx="5" cy="5" r="4" fill="${C.fg}"/></marker>
          <marker id="fl-arr-lit" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto"><path d="M0,1 L9,5 L0,9 z" fill="#EBECEF"/></marker>
          <marker id="fl-arr-bad" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto"><path d="M0,1 L9,5 L0,9 z" fill="#F26464"/></marker>
        </defs>
        ${g.spine.map((l, k) => { const a = g.seq[k]; const ahead = a && ((a.kind === 'day' && a.d >= today) || (a.kind === 'rel' && (a.day == null || a.day >= today))); return path(`fl-spine${l.wrap ? ' wrap' : ''}${ahead ? ' ahead' : ''}`, l); }).join('')}
        ${g.spokes.map(l => path(`fl-spoke${l.out ? ' out' : ''}`, l)).join('')}
        ${g.chains.map(l => path(`fl-chain${l.bad ? ' bad' : ''}`, l)).join('')}
        ${g.feeds.map(l => path('fl-feed', l)).join('')}
      </svg>
      ${g.cols ? g.cols.map(c => `<div class="fl-colhead" style="left:${c.x}px;top:${g.colsTop}px;width:${c.w}px;--c:${c.color}"><b>${esc(c.name)}</b></div>`).join('') : ''}
      ${g.seq.map(c => (c.kind === 'day' ? dayHtml(c, today) : relHtml(c))).join('')}
      ${Object.values(g.shapes).map(s => shapeHtml(s, M)).join('')}
      ${petsHtml(p, g)}
    </div>`;
  }

  // steps for every task, written in the background (core/service.js auto.*)
  // the Now panel: the task being worked on, else the first in the order of work
  function nowHtml(p, M, next) {
    const now = p.tasks.find(x => x.status === 'active') || next[0];
    if (!now) return '';
    const m = M.byTask[now.id] || {};
    const steps = m.steps ? `step ${Math.min(m.steps.done + 1, m.steps.total)} of ${m.steps.total}` : 'no steps yet';
    if (S.ui.sideHidden) return `<button class="fl-hud side-tab" data-fl="side" title="Show Now and Next up"><i></i>Now · ${esc(now.id)} ▸</button>`;
    return `<div class="fl-hud now" aria-label="Now">
      <button class="now-x" data-fl="side" title="Hide Now and Next up" aria-label="Hide the side panels">–</button>
      <span class="now-k">Now · ${esc(now.id)} · ${steps}</span>
      <b class="now-t">${esc(now.name)}</b>
      ${now.detail || now.doneWhen ? `<span class="now-d">${esc(trunc(now.doneWhen ? `Done when: ${now.doneWhen}` : now.detail, 140))}</span>` : ''}
      <button class="btn now-b" data-fl="select" data-id="${esc(now.id)}">${m.steps && m.steps.total ? 'Open the prompt' : 'Open the task'}</button>
    </div>`;
  }

  const lastRunHtml = () => {
    const r = S.auto && S.auto.lastRun;
    if (!r) return '<span class="fl-last">No run yet</span>';
    const secs = Math.round((r.ms || 0) / 1000);
    return `<span class="fl-last" title="Measured from the last run, not an estimate">Last run · ${r.tasks} task${r.tasks === 1 ? '' : 's'}${secs ? ` · ${secs} s` : ''} · $${(r.cost || 0).toFixed(2)}</span>`;
  };

  function autoHtml() {
    const a = S.auto;
    if (!S.st.claude.available || !a) return '';
    if (a.running) {
      const total = a.total || (a.done.length + a.failed.length + a.queue.length + a.current.length);
      return `<span class="fl-chip auto on" title="Claude is writing steps for every unfinished task without them, one at a time. Each task's steps appear as soon as they are written.">${I.svg('sparkle')}<b>Writing steps ${a.done.length + a.failed.length}/${total}</b>${a.current.length ? ` · now ${esc(a.current.join(', '))}` : ''}<button class="btn ghost sm" data-act="auto-stop">Stop</button></span>`;
    }
    if (a.left.length) return `<button class="btn primary fl-autobtn" data-act="auto-start" title="Claude writes steps for each unfinished task without them that starts by tomorrow, in the background, one at a time. Later tasks get theirs when they come up.">${I.svg('sparkle')} Write prompts · ${a.left.length} task${a.left.length === 1 ? '' : 's'} due now</button>${lastRunHtml()}`;
    return `<span class="fl-chip auto">${I.svg('done')} every open task has steps</span>`;
  }
  function updateAuto() {
    const box = $v();
    if (!box) return;
    const el = box.querySelector('.fl-auto');
    if (el) el.innerHTML = autoHtml();
    const cur = (S.auto && S.auto.running && S.auto.current) || [];
    box.querySelectorAll('.fl-shape').forEach(sh => sh.classList.toggle('planning', cur.includes(sh.dataset.id)));
  }

  // the road: every milestone in order, so the whole course of the plan reads in one line
  function roadHtml(p) {
    if (!hasSteps() || !p.steps.some((s, k) => mileOf(k + 1))) return '';
    const today = clamp(p.today, 1, p.days);
    return `<div class="fl-road" role="group" aria-label="The milestones in order">${p.steps.map((s, k) => {
      const d = k + 1, ts = p.tasks.filter(t => t.start === d), done = ts.filter(t => t.status === 'done').length;
      const state = ts.length && done === ts.length ? 'done' : d === today ? 'now' : '';
      return `<button type="button" class="rd ${state}" data-fl="mile" data-day="${d}" title="${esc(`${s.name}: ${s.decision || ''}`)}"><i>${d}</i><span><b>${esc(s.name)}</b><small>${esc(s.when || '')}${s.when ? ' · ' : ''}${done}/${ts.length}</small></span></button>`;
    }).join('<em aria-hidden="true">→</em>')}</div>`;
  }

  // a milestone opened: the decision, why, what it needs, what to know, and its tasks
  function mileDialog(d) {
    const p = plan(), s = mileOf(d);
    if (!s || !dialog) return;
    const ts = p.tasks.filter(t => t.start === d);
    const done = ts.filter(t => t.status === 'done').length;
    const list = xs => `<ul>${xs.map(x => `<li>${esc(x)}</li>`).join('')}</ul>`;
    const sec = (title, body, open) => (body ? `<details class="ms-sec"${open ? ' open' : ''}><summary>${title}</summary><div class="ms-body">${body}</div></details>` : '');
    dialog(`${head(s.name, `Milestone ${d} of ${p.days}${s.when ? ` · ${s.when}` : ''} · ${done}/${ts.length} tasks done`)}
      ${s.decision ? `<div class="ms-dec"><span class="eyebrow">The decision</span><p>${esc(s.decision)}</p></div>` : ''}
      ${sec('Why this decision', s.why ? `<p>${esc(s.why)}</p>` : '', true)}
      ${sec(`What it needs before it counts as passed (${(s.needs || []).length})`, s.needs ? list(s.needs) : '', false)}
      ${sec(`Important to know (${(s.info || []).length})`, s.info ? list(s.info) : '', false)}
      ${sec(`Its tasks (${done} of ${ts.length} done)`, ts.length ? `<div class="ms-tasks">${ts.map(t => `<button type="button" class="ms-t" data-fl="select" data-id="${esc(t.id)}" style="--c:${catOf(t).color}">${I.status(t.status)}<b>${esc(t.id)}</b><span>${esc(t.name)}</span></button>`).join('')}</div>` : '', false)}
      <div class="btns"><span style="flex:1"></span><button class="btn" value="zoom">Show its tasks on the board</button><button class="btn primary" value="cancel" formnovalidate>Close</button></div>`,
    async (f, v) => { if (v === 'zoom') zoomToDay(d); }, { wide: true })
      .addEventListener('click', e => { const b = e.target.closest('[data-fl="select"]'); if (b) { const id = b.dataset.id; b.closest('dialog').close(); selectRow(id); select(id); } });
  }
  function zoomToDay(d) {
    const c = geo && geo.dayCells.find(x => x.d === d);
    if (!c) return;
    if (geo.pipeline) { focusTo(c.row); return; }
    zoomToBox(c.x - 20, c.top - 30, c.w + 40, c.h + 60, `day:${c.d}`);
  }

  function hudHtml(p, M) {
    const t = M.totals, st = S.st.stats;
    const cl = S.st.claude.available;
    const kinds = p.categories.filter(c => p.tasks.some(x => x.cat === c.id))
      .map(c => `<span class="lg-k" style="--c:${kindColor(c)}"><i>${I.svg(I.kind(c))}</i>${esc(c.name)}</span>`).join('');
    const next = p.tasks.filter(x => ORDER[x.id]).sort((a, b) => ORDER[a.id] - ORDER[b.id]).slice(0, 5);
    return `
      <div class="fl-hud tl">
        <button class="fl-daybig" data-fl="bignum" title="Click to switch between the stage and the hours left">${S.ui.bigNum === 'hours'
          ? `<b>${esc(fmtH(t.hoursLeft) || '0 h')}</b><small>left · ${Math.ceil((t.hoursLeft / HOURS_PER_DAY) * 10) / 10} days at ${HOURS_PER_DAY} h</small>`
          : `<b>${hasSteps() ? esc(stepShort(clamp(p.today, 1, p.days))) : clamp(p.today, 1, p.days)}</b><small>of ${p.days} ${hasSteps() ? 'stages' : (p.unit || 'Day').toLowerCase() + 's'} · ${Math.max(0, p.days - clamp(p.today, 1, p.days))} left</small>`}</button>
        <div class="fl-ttl"><b>${esc(p.title)}</b><span class="eyebrow">${esc(p.tag || 'Flow')}</span></div>
        ${roadHtml(p)}
        <div class="fl-chips">
          <span class="fl-chip"><b>${st.done} / ${st.total}</b> done</span>
          <span class="fl-chip">${t.linesDone ? `<b class="pa">+${fmt(t.added)}</b> <b class="pd">−${fmt(t.removed)}</b> lines so far` : `<b>≈ ${fmt(t.doneEst)}</b> lines done (est.)`}</span>
          <span class="fl-auto">${autoHtml()}</span>
          ${cl ? `<button class="btn claude" data-fl="estimate-all"${S.busy.estimate ? ' disabled' : ''}>${S.busy.estimate ? 'Claude is estimating…' : t.unestimated || t.guessed ? 'Estimate with Claude' : 'Re-estimate'}</button>` : ''}
        </div>
      </div>
      <div class="fl-hud tr">
        <button class="btn ghost" data-act="theme" title="Switch between the dark and the light theme">${S.ui.theme === 'light' ? '☾ Dark' : '☀ Light'}</button>
        <button class="btn" data-fl="fit" title="Fit everything on screen (F)">Fit</button>
        <button class="btn ghost" data-fl="zoom" data-z="-1" aria-label="Zoom out (−)">−</button>
        <span class="fl-pct">100%</span>
        <button class="btn ghost" data-fl="zoom" data-z="1" aria-label="Zoom in (+)">+</button>
        <span class="fl-seg" role="group" aria-label="Layout"><button class="${p.layout === 'pipeline' ? '' : 'on'}" data-fl="layout" data-layout="flow">Flow</button><button class="${p.layout === 'pipeline' ? 'on' : ''}" data-fl="layout" data-layout="pipeline">Pipeline</button></span>
        <button class="btn" data-act="new-task">Add a task</button>
      </div>
      ${nowHtml(p, M, next)}
      ${next.length && !S.ui.sideHidden ? `<div class="fl-hud nx" aria-label="Next up, in order">
        <span class="eyebrow">Next up · in order</span>
        ${next.map(x => `<button class="nx-i" data-fl="select" data-id="${esc(x.id)}" style="--c:${catOf(x).color}" title="${esc(`${x.id} · ${x.name}`)}"><b>${ORDER[x.id]}</b>${I.status(x.status)}${I.svg(I.kind(catOf(x)))}<span>${esc(x.name)}</span></button>`).join('')}
      </div>` : ''}
      <div class="fl-hud bl">
        <div class="lg-kinds">${kinds}</div>
        <div class="lg-keys lg-st"><span>${I.status('todo')}not started</span><span>${I.status('active')}in progress</span><span>${I.status('paused')}paused</span><span>${I.status('done')}done</span><span><b class="lg-ord">NEXT</b> <b class="lg-ord">#2</b> order of work</span></div>
        <div class="lg-keys"><span><i class="lg-day"></i>day circle: ring = share done</span><span>◀ done · to do ▶</span><span><i class="lg-guess"></i>dashed = rough guess</span><span><i class="lg-rel"></i>release</span><span>size = lines of work</span></div>
        <div class="lg-keys lg-pet">${petSet() !== 'off' ? `<span><i class="lg-art">${Pets.art(Pets.kindFor(petSet(), 1))}</i>one for each window · playing = working now · asleep = waiting</span>` : ''}<span><i class="lg-light"></i>light = still to do</span><span><i class="lg-dark">${Pets ? Pets.stamp(petSet()) : ''}</i>dark = finished</span></div>
      </div>
      ${petMenuHtml()}
      <div class="fl-hud br" aria-label="How to move around"><span>${I.svg('zoom')}<b>Scroll</b> ${p.layout === 'pipeline' ? 'next milestone · <b>Ctrl</b> zoom' : 'zoom'}</span><span>${I.svg('move')}<b>Drag</b> move</span><span title="Click a task to open it, a circle to zoom into its day">${I.svg('pointer')}<b>Click</b> open</span><span><kbd>F</kbd> fit all</span>${Pets ? `<button class="fl-petbtn" data-fl="pet-menu" aria-haspopup="true" title="Choose who marks the work, and see which windows are on which task">${petSet() === 'off' ? '<span class="pm-none">—</span>' : Pets.art(Pets.kindFor(petSet(), 1))}<b>${petSet() === 'off' ? 'No marker' : Pets.SETS[petSet()].name}</b>${(plan().workers || []).length ? `<i class="pb-n">${plan().workers.length}</i>` : ''}</button>` : ''}</div>`;
  }

  // ---------------------------------------------------------------- camera
  function apply() {
    const st = $stage(), box = $v();
    if (!st || !box) return;
    st.style.transform = `translate(${cam.tx}px, ${cam.ty}px) scale(${cam.s})`;
    box.style.setProperty('--s', cam.s);
    box.classList.toggle('lod-far', cam.s < 0.3);
    box.classList.toggle('lod-mid', cam.s >= 0.3 && cam.s < 0.6);
    const pct = box.querySelector('.fl-pct');
    if (pct) pct.textContent = `${Math.round(cam.s * 100)}%`;
    if (geo && geo.pipeline) {
      // past the first row the title panel folds to one line and the column names ride along the top
      const mini = focusRow > 0;
      box.classList.toggle('pipe-mini', mini);
      const strip = box.querySelector('.fl-colstrip');
      if (strip) {
        strip.hidden = !mini;
        strip.querySelectorAll('.fl-colfix').forEach((el, k) => { const c = geo.cols[k]; if (!c) return; el.style.left = `${cam.tx + c.x * cam.s}px`; el.style.width = `${Math.max(60, c.w * cam.s)}px`; });
      }
    } else box.classList.remove('pipe-mini');
  }
  function area() {
    const vp = $vp(), box = $v();
    if (!vp) return null;
    const tl = box.querySelector('.fl-hud.tl'), bl = box.querySelector('.fl-hud.bl');
    const top = tl ? tl.offsetTop + tl.offsetHeight + 10 : 10;
    const bottom = bl ? bl.offsetHeight + 22 : 10;
    return { w: vp.clientWidth, h: vp.clientHeight - top - bottom, top };
  }
  const minScale = () => Math.min(0.05, cam.fitS * 0.5);
  function go(target, animated) {
    if (tween) cancelAnimationFrame(tween);
    tween = null;
    if (!animated) { Object.assign(cam, target); apply(); return; }
    const from = { s: cam.s, tx: cam.tx, ty: cam.ty };
    const t0 = performance.now(), dur = 340;
    const step = now => {
      const k = Math.min(1, (now - t0) / dur), e = 1 - Math.pow(1 - k, 3);
      cam.s = from.s + (target.s - from.s) * e;
      cam.tx = from.tx + (target.tx - from.tx) * e;
      cam.ty = from.ty + (target.ty - from.ty) * e;
      apply();
      tween = k < 1 ? requestAnimationFrame(step) : null;
    };
    tween = requestAnimationFrame(step);
  }
  function fit(animated = true) {
    const a = area();
    if (!geo || !a || a.w <= 0) return;
    const s = Math.min((a.w - 30) / geo.W, a.h / geo.H, 1.1);
    cam.fitS = s; cam.auto = true; cam.focus = null;
    go({ s, tx: (a.w - geo.W * s) / 2, ty: a.top + (a.h - geo.H * s) / 2 }, animated);
  }
  function zoomToBox(x, y, w, h, key) {
    const a = area();
    if (!a) return;
    const s = clamp(Math.min((a.w * 0.88) / w, (a.h * 0.88) / h), minScale(), 1.5);
    cam.auto = false; cam.focus = key || null;
    go({ s, tx: a.w / 2 - (x + w / 2) * s, ty: a.top + a.h / 2 - (y + h / 2) * s }, true);
  }
  function zoomAt(mx, my, s2) {
    s2 = clamp(s2, minScale(), 2.5);
    cam.tx = mx - (mx - cam.tx) * (s2 / cam.s);
    cam.ty = my - (my - cam.ty) * (s2 / cam.s);
    cam.s = s2; cam.auto = false; cam.focus = null;
    apply();
  }
  // wheel zoom eases toward where the wheel is heading instead of jumping a notch per tick
  let zg = null, zraf = null;
  function smoothZoomAt(mx, my, s2) {
    zg = { mx, my, s: clamp(s2, minScale(), 2.5) };
    if (tween) { cancelAnimationFrame(tween); tween = null; }
    if (zraf) return;
    const step = () => {
      if (!zg) { zraf = null; return; }
      const d = zg.s - cam.s;
      if (Math.abs(d) < 0.0015) { zoomAt(zg.mx, zg.my, zg.s); zg = null; zraf = null; return; }
      zoomAt(zg.mx, zg.my, cam.s + d * 0.28);
      zraf = requestAnimationFrame(step);
    };
    zraf = requestAnimationFrame(step);
  }
  function zoomStep(dir) {
    const a = area();
    if (!a) return;
    const s2 = clamp(cam.s * (dir > 0 ? 1.3 : 1 / 1.3), minScale(), 2.5);
    const mx = a.w / 2, my = a.top + a.h / 2;
    go({ s: s2, tx: mx - (mx - cam.tx) * (s2 / cam.s), ty: my - (my - cam.ty) * (s2 / cam.s) }, true);
    cam.auto = false;
  }
  const toContent = (clientX, clientY) => {
    const r = $vp().getBoundingClientRect();
    return { x: (clientX - r.left - cam.tx) / cam.s, y: (clientY - r.top - cam.ty) / cam.s };
  };

  // ---------------------------------------------------------------- render
  function render() {
    const box = $v();
    if (!box) return;
    readTheme();
    const p = plan(), M = metrics();
    ORDER = workOrder(p);
    LEAD = leadsOf(p);
    if (RUNS.__asked && !RUNS.__busy) { RUNS.__busy = true; call('agents.state').then(a => { const was = JSON.stringify(AGENTS); AGENTS = a || {}; RUNS.__busy = false; if (JSON.stringify(AGENTS) !== was) render(); }).catch(() => { RUNS.__busy = false; }); }
    if (!RUNS.__asked) { RUNS.__asked = true; Promise.all([call('milestone.states'), call('agents.state')]).then(([r, a]) => { RUNS = Object.assign({ __asked: true }, r); AGENTS = a || {}; if (Object.keys(r).length || Object.keys(AGENTS).length) render(); }).catch(() => {}); }
    const w = box.clientWidth || window.innerWidth;
    const h = box.clientHeight || window.innerHeight - 50;
    if (p.layout === 'pipeline') {
      if (focusRow == null) {
        const today = clamp(p.today, 1, p.days);
        const pre = layout(p, M, 1); // once without a focus, to find today's row
        focusRow = Math.max(0, pre.seq.findIndex(c => c.kind === 'day' && c.d === today));
      }
    } else focusRow = null;
    geo = layout(p, M, clamp(w / Math.max(300, h - 160), 0.8, 3));
    box.innerHTML = `<div class="fl-viewport${geo.pipeline ? ' pipe' : ''}" tabindex="0" aria-label="${geo.pipeline ? 'Pipeline. Scroll to move between milestones, drag to move, Ctrl and scroll to zoom.' : 'Flow of the whole plan. Scroll to zoom, drag to move.'}">${stageHtml(p, M, geo)}</div>
      ${hudHtml(p, M)}${geo.pipeline ? `<div class="fl-colstrip" aria-hidden="true">${geo.cols.map(c => `<span class="fl-colfix" data-col="${esc(c.id)}" style="--c:${c.color}">${esc(c.name)}</span>`).join('')}</div>` : ''}`;
    if (S.ui.flowSel && !p.tasks.find(t => t.id === S.ui.flowSel)) S.ui.flowSel = null;
    if (cam.root !== S.st.root) { cam.root = S.st.root; cam.auto = true; }
    if (!box.hidden) { if (geo.pipeline) focusTo(focusRow, false); else if (cam.auto) fit(false); else apply(); }
    if (stepsView) stepsView.refresh();
    watchViewport();
    settlePets();
  }
  // pipeline reader: open row i, folding the others, and bring it to the middle of the screen
  function focusTo(i, animated = true) {
    if (!geo || !geo.pipeline) return;
    const n = geo.seq.length;
    i = clamp(i, 0, n - 1);
    const changed = i !== focusRow;
    focusRow = i;
    if (changed) {
      // re-lay out with the new open row and patch the pieces in place, so they slide rather than jump
      const p = plan(), M = metrics();
      geo = layout(p, M, 1);
      patchGeo(geo);
    }
    const a = area(); if (!a) return;
    const row = geo.rows[i];
    const s = clamp(Math.min(1, (a.w - 40) / geo.W), minScale(), 1.2);
    cam.auto = true; cam.focus = `row:${i}`;
    go({ s, tx: (a.w - geo.W * s) / 2, ty: a.top + a.h * 0.42 - row.mid * s }, animated);
  }
  function patchGeo(g) {
    const st = $stage(); if (!st) return;
    st.style.width = `${g.W}px`; st.style.height = `${g.H}px`;
    const svg = st.querySelector('.fl-svg'); if (svg) { svg.setAttribute('width', g.W); svg.setAttribute('height', g.H); svg.setAttribute('viewBox', `0 0 ${g.W} ${g.H}`); }
    const paths = { spine: st.querySelectorAll('.fl-spine'), spoke: st.querySelectorAll('.fl-spoke'), chain: st.querySelectorAll('.fl-chain'), feed: st.querySelectorAll('.fl-feed') };
    g.spine.forEach((l, k) => paths.spine[k] && paths.spine[k].setAttribute('d', l.d));
    g.spokes.forEach((l, k) => paths.spoke[k] && paths.spoke[k].setAttribute('d', l.d));
    g.chains.forEach((l, k) => paths.chain[k] && paths.chain[k].setAttribute('d', l.d));
    g.feeds.forEach((l, k) => paths.feed[k] && paths.feed[k].setAttribute('d', l.d));
    for (const c of g.seq) {
      const el = st.querySelector(c.kind === 'day' ? `.fl-day[data-day="${c.d}"]` : `.fl-rel[data-rel="${CSS.escape(c.m.id)}"]`);
      if (!el) continue;
      Object.assign(el.style, { left: `${c.cx - c.r}px`, top: `${c.cy - c.r}px`, width: `${2 * c.r}px`, height: `${2 * c.r}px` });
      el.style.setProperty('--d', `${2 * c.r}px`);
      el.classList.toggle('folded', !!c.folded);
    }
    for (const s of Object.values(g.shapes)) {
      const el = st.querySelector(`.fl-shape[data-id="${CSS.escape(s.t.id)}"]`);
      if (!el) continue;
      Object.assign(el.style, { left: `${s.x}px`, top: `${s.y}px`, width: `${s.w}px`, height: `${s.h}px`, borderRadius: `${Math.round(s.h * 0.28)}px` });
      el.classList.toggle('folded', !!s.folded);
    }
    settlePets();
  }
  // fit as soon as the viewport has a size (it has none while hidden), and
  // again when the window changes size, unless the user has zoomed or moved
  let vpObserver = null;
  function watchViewport() {
    const vp = $vp();
    if (!vp || !window.ResizeObserver) return;
    if (vpObserver) vpObserver.disconnect();
    vpObserver = new ResizeObserver(() => {
      if (!vp.clientWidth) return;
      if (cam.auto) fit(false); else apply();
    });
    vpObserver.observe(vp);
  }
  function mount() {
    if (!geo) return;
    if (cam.auto) fit(false); else apply();
  }

  // a task opens over the whole window (ui/steps.js), its related tasks down the left
  function selectRow(id) {
    if (!geo || !geo.pipeline) return false;
    const s = geo.shapes[id]; if (!s || !s.cell) return false;
    focusTo(s.cell.row); return true;
  }
  function select(id) {
    S.ui.flowSel = id || null;
    const box = $v();
    box.querySelectorAll('.fl-shape.sel').forEach(el => el.classList.remove('sel'));
    if (!id) return;
    const el = box.querySelector(`.fl-shape[data-id="${CSS.escape(id)}"]`);
    if (el) el.classList.add('sel');
    if (stepsView) stepsView.open(id, el);
  }

  async function move(id, start) {
    const t = plan().tasks.find(x => x.id === id);
    if (!t || start === t.start) return;
    const end = Math.min(plan().days, start + (t.end - t.start));
    await call('task.upsert', { task: { id, name: t.name, start, end } });
    toast(`${id} moved to ${hasSteps() ? stepShort(start) : `day ${start}`}`);
    await reload();
  }

  // ---------------------------------------------------------------- pointing at things
  function light(pred) {
    const svg = document.querySelector('#flow-view .fl-svg');
    if (!svg) return;
    svg.classList.toggle('dimmed', !!pred);
    svg.querySelectorAll('path[data-a], path[data-b]').forEach(pth => pth.classList.toggle('lit', !!pred && pred(pth.dataset.a, pth.dataset.b)));
  }
  document.addEventListener('mouseover', e => {
    if (drag || !e.target.closest) return;
    const s = e.target.closest('#flow-view .fl-shape, #flow-view .fl-day, #flow-view .fl-rel');
    if (!s) return;
    if (s.dataset.id) { const id = s.dataset.id; light((a, b) => a === id || b === id); }
    else if (s.dataset.day) { const k = `day:${s.dataset.day}`; light((a, b) => b === k); }
    else { const k = `rel:${s.dataset.rel}`; light((a, b) => b === k); }
  });
  document.addEventListener('mouseout', e => {
    const s = e.target.closest && e.target.closest('#flow-view .fl-shape, #flow-view .fl-day, #flow-view .fl-rel');
    if (s && !(e.relatedTarget && s.contains(e.relatedTarget))) light(null);
  });

  // ---------------------------------------------------------------- wheel zoom, drag to pan, drag to move a task
  let wheelAcc = 0, wheelAt = 0;
  document.addEventListener('wheel', e => {
    const vp = e.target.closest && e.target.closest('#flow-view .fl-viewport');
    if (!vp) return;
    e.preventDefault();
    const r = vp.getBoundingClientRect();
    if (geo && geo.pipeline && !e.ctrlKey && !e.shiftKey) {
      wheelAcc += e.deltaY;
      if (Math.abs(wheelAcc) >= 60 && performance.now() - wheelAt > 260) { focusTo(focusRow + (wheelAcc > 0 ? 1 : -1)); wheelAt = performance.now(); wheelAcc = 0; }
      return;
    }
    if (e.shiftKey && !e.ctrlKey) { cam.tx -= e.deltaY || e.deltaX; cam.auto = false; apply(); return; }
    smoothZoomAt(e.clientX - r.left, e.clientY - r.top, (zg ? zg.s : cam.s) * Math.exp(-e.deltaY * (e.ctrlKey ? 0.012 : 0.0016)));
  }, { passive: false });

  const nearestDay = pt => {
    let best = null, bd = Infinity;
    for (const c of geo.dayCells) {
      const d = Math.hypot(c.cx - pt.x, c.cy - pt.y);
      if (d < bd) { bd = d; best = c; }
    }
    return best;
  };
  document.addEventListener('pointerdown', e => {
    if (e.button !== 0 || !geo) return;
    const vp = e.target.closest && e.target.closest('#flow-view .fl-viewport');
    if (!vp) return;
    const sh = e.target.closest('.fl-shape');
    if (sh) drag = { kind: 'shape', el: sh, id: sh.dataset.id, x0: e.clientX, y0: e.clientY, moved: false, day: null };
    else if (e.target.closest('.fl-day, .fl-rel')) return;
    else drag = { kind: 'pan', el: vp, x0: e.clientX, y0: e.clientY, tx: cam.tx, ty: cam.ty, moved: false };
    drag.el.setPointerCapture(e.pointerId);
  });
  document.addEventListener('pointermove', e => {
    if (!drag) return;
    const dx = e.clientX - drag.x0, dy = e.clientY - drag.y0;
    if (!drag.moved && Math.abs(dx) + Math.abs(dy) < 6) return;
    if (!drag.moved) light(null);
    drag.moved = true;
    if (drag.kind === 'pan') {
      cam.tx = drag.tx + dx; cam.ty = drag.ty + dy; cam.auto = false; cam.focus = null;
      apply();
      return;
    }
    drag.el.style.transform = `translate(${dx / cam.s}px, ${dy / cam.s}px)`;
    drag.el.classList.add('dragging');
    const c = nearestDay(toContent(e.clientX, e.clientY));
    drag.day = c ? c.d : null;
    document.querySelectorAll('#flow-view .fl-day.drop').forEach(el => el.classList.remove('drop'));
    if (c) { const el = document.querySelector(`#flow-view .fl-day[data-day="${c.d}"]`); if (el) el.classList.add('drop'); }
  });
  document.addEventListener('pointerup', async () => {
    if (!drag) return;
    const d = drag;
    drag = null;
    document.querySelectorAll('#flow-view .fl-day.drop').forEach(el => el.classList.remove('drop'));
    if (!d.moved) return;
    justDragged = true;
    setTimeout(() => { justDragged = false; }, 0);
    if (d.kind === 'shape') {
      d.el.style.transform = '';
      d.el.classList.remove('dragging');
      const t = geo.shapes[d.id].t;
      if (d.day && d.day !== t.start) { try { await move(d.id, d.day); } catch (err) { fail(err); } }
    }
  });

  // ---------------------------------------------------------------- clicks, keys, forms
  document.addEventListener('click', async e => {
    if (justDragged) { justDragged = false; e.preventDefault(); return; }
    if (!e.target.closest) return;
    const sh = e.target.closest('#flow-view .fl-shape');
    if (sh) { select(sh.dataset.id); return; }
    const rb = e.target.closest('#flow-view .fl-run');
    if (rb) { e.stopPropagation(); if (rb.dataset.merge) mergeTarget(rb.dataset.merge); else runTarget(rb.dataset.run); return; }
    const dayEl = e.target.closest('#flow-view .fl-day');
    if (dayEl) {
      const c = geo.dayCells.find(x => x.d === +dayEl.dataset.day);
      if (mileOf(c.d)) { mileDialog(c.d); return; }
      if (geo.pipeline) { focusTo(c.row); return; }
      if (cam.focus === `day:${c.d}`) fit(true);
      else zoomToBox(c.x - 20, c.top - 30, c.w + 40, c.h + 60, `day:${c.d}`);
      return;
    }
    const relEl = e.target.closest('#flow-view .fl-rel');
    if (relEl && geo.pipeline) { const r = geo.rels.find(x => x.m.id === relEl.dataset.rel); if (r) focusTo(r.row); return; }
    if (relEl) {
      const r = geo.rels.find(x => x.m.id === relEl.dataset.rel);
      const boxes = [{ x: r.cx - r.r, y: r.cy - r.r, w: 2 * r.r, h: 2 * r.r }, ...r.fed.map(t => geo.shapes[t.id])];
      const x0 = Math.min(...boxes.map(b => b.x)), y0 = Math.min(...boxes.map(b => b.y));
      const x1 = Math.max(...boxes.map(b => b.x + b.w)), y1 = Math.max(...boxes.map(b => b.y + b.h));
      if (cam.focus === `rel:${r.m.id}`) fit(true); else zoomToBox(x0 - 30, y0 - 30, x1 - x0 + 60, y1 - y0 + 60, `rel:${r.m.id}`);
      return;
    }
    const b = e.target.closest('[data-fl]');
    if (!b || b.closest('dialog')) return;
    try {
      switch (b.dataset.fl) {
        case 'fit': if (geo && geo.pipeline) focusTo(focusRow); else fit(true); break;
        case 'mile': mileDialog(+b.dataset.day); break;
        case 'bignum': S.ui.bigNum = S.ui.bigNum === 'hours' ? 'stage' : 'hours'; saveUi(); render(); break;
        case 'side': S.ui.sideHidden = !S.ui.sideHidden; saveUi(); render(); break;
        case 'layout': focusRow = null; await call('status.update', { layout: b.dataset.layout }); await reload(); if (!(geo && geo.pipeline)) fit(true); break;
        case 'zoom': zoomStep(+b.dataset.z); break;
        case 'select': selectRow(b.dataset.id); select(b.dataset.id); break;
        case 'pet-menu': { petMenuOpen = !petMenuOpen; const m = $v().querySelector('.fl-hud.pm'); if (m) m.hidden = !petMenuOpen; break; }
        case 'pet': S.ui.pet = b.dataset.pet; saveUi(); render(); break;
        case 'worker-join': {
          const id = ($v().querySelector('.pm-add select') || {}).value;
          const t = plan().tasks.find(x => x.id === id);
          if (!t) break;
          const w = await call('worker.join', { taskId: id });
          if (t.status === 'todo' || t.status === 'paused') await call('task.status', { id, status: 'active' });
          toast(`${w.name} is on ${id}`);
          await reload();
          break;
        }
        case 'worker-leave': await call('worker.leave', { id: b.dataset.id }); await reload(); break;
        case 'estimate-all': {
          S.busy.estimate = true;
          b.disabled = true; b.textContent = 'Claude is estimating…';
          toast('Claude is reading the plan and the code to estimate each task. This can take a minute or two.');
          try {
            const r = await call('claude.estimate', {});
            toast(r.estimates.length ? `Estimated ${r.estimates.length} tasks${r.cost ? ` (≈ $${r.cost.toFixed(2)} of usage)` : ''}` : (r.note || 'Nothing to estimate.'));
          } finally { S.busy.estimate = false; }
          await reload();
          break;
        }
        default: break;
      }
    } catch (err) { fail(err); }
  });

  document.addEventListener('keydown', async e => {
    const box = $v();
    if (!box || box.hidden || document.querySelector('dialog[open]')) return;
    if (stepsView && stepsView.isOpen()) return;
    if (e.target.matches && e.target.matches('input, textarea, select')) return;
    const sh = e.target.closest && e.target.closest('.fl-shape');
    if (sh && e.shiftKey && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
      e.preventDefault();
      const t = plan().tasks.find(x => x.id === sh.dataset.id);
      const to = clamp(t.start + (e.key === 'ArrowRight' ? 1 : -1), 1, plan().days);
      try { await move(t.id, to); const el = document.querySelector(`#flow-view .fl-shape[data-id="${CSS.escape(t.id)}"]`); if (el) el.focus(); } catch (err) { fail(err); }
      return;
    }
    if (e.key === 'Escape' && S.ui.flowSel) { select(null); return; }
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (geo && geo.pipeline && (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'j' || e.key === 'k')) { e.preventDefault(); focusTo(focusRow + (e.key === 'ArrowDown' || e.key === 'j' ? 1 : -1)); return; }
    if (e.key === 'f' || e.key === 'F' || e.key === '0') { e.preventDefault(); if (geo && geo.pipeline) focusTo(focusRow); else fit(true); }
    else if (e.key === '+' || e.key === '=') { e.preventDefault(); zoomStep(1); }
    else if (e.key === '-' || e.key === '_') { e.preventDefault(); zoomStep(-1); }
  });

  document.addEventListener('submit', async e => {
    const f = e.target;
    if (f.dataset.form !== 'fl-estimate') return;
    e.preventDefault();
    const t = plan().tasks.find(x => x.id === f.dataset.id);
    try {
      await call('task.upsert', { task: { id: t.id, name: t.name, estimate: { lines: f.elements.lines.value, hours: f.elements.hours.value, by: 'owner' } } });
      toast(`Estimate saved for ${t.id}`);
      await reload();
    } catch (err) { fail(err); }
  });

  window.addEventListener('resize', () => {
    const box = $v();
    if (!box || box.hidden || !geo) return;
    if (cam.auto) fit(false);
  });

  return { render, mount, fit, steps: stepsView, updateAuto, updatePets, runTarget, agents: () => AGENTS, order: () => workOrder(plan()), leads: () => leadsOf(plan()), kindColor, fmt, fmtH };
};

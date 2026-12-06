'use strict';
// Turns a live-tracker page (the HTML that make_plan.py publishes as a
// claude.ai artifact) into a Throughline plan. It reads the header, status,
// kinds of work, waiting list, decisions, the connection map (task days and
// the release each feeds), the day cards (ids, statuses, details, done-when,
// short labels) and the change notes.

const P = require('./plan');

function fromTrackerHtml(html, { repo } = {}) {
  const decode = s => String(s)
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(+d))
    .replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&');
  const text = s => decode(String(s).replace(/<b>(.*?)<\/b>/g, '**$1**').replace(/<code>(.*?)<\/code>/g, '`$1`').replace(/<[^>]+>/g, '')).replace(/\s+/g, ' ').trim();
  const one = (re, s = html) => { const m = re.exec(s); return m ? m : null; };
  const all = (re, s = html) => [...s.matchAll(re)];
  const section = id => { const m = one(new RegExp(`<section id="${id}"[\\s\\S]*?</section>`)); return m ? m[0] : ''; };

  // header and status
  const title = text((one(/<h1>([\s\S]*?)<\/h1>/) || [])[1] || 'Imported plan');
  const lede = text((one(/<p class="lede">([\s\S]*?)<\/p>/) || [])[1] || '');
  const eyebrow = text((one(/<span class="eyebrow">([\s\S]*?)<\/span>/) || [])[1] || '');
  const tag = (eyebrow.split('·').map(s => s.trim()).find(s => /^v\d/.test(s))) || '';
  const updatedText = (one(/updated ([A-Z][a-z]{2} \d{1,2}, \d{4})/) || [])[1];
  const year = updatedText ? +updatedText.slice(-4) : new Date().getFullYear();
  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const iso = s => {
    const m = /([A-Z][a-z]{2}) (\d{1,2})(?:, (\d{4}))?/.exec(s || '');
    if (!m) return s || '';
    return `${m[3] || year}-${String(MONTHS.indexOf(m[1]) + 1).padStart(2, '0')}-${m[2].padStart(2, '0')}`;
  };
  // the state can be several words ("waiting on you")
  const dayM = one(/Day (\d+) of (\d+) · <em>([^<]+)<\/em>/);
  const dayState = !dayM ? 'active' : /done/i.test(dayM[3]) ? 'done' : /paus|wait|hold/i.test(dayM[3]) ? 'paused' : 'active';
  const latest = text((one(/<p class="latest-text">([\s\S]*?)<\/p>/) || [])[1] || '');

  // kinds of work
  const cats = all(/<div class="cat" style="--c:(#[0-9A-Fa-f]{6})"><span class="cat-name">([\s\S]*?)<\/span><span class="cat-blurb">([\s\S]*?)<\/span>/g)
    .map(m => ({ color: m[1].toUpperCase(), name: text(m[2]), blurb: text(m[3]) }));

  // waiting and decisions
  const askBlock = (one(/<div class="ask">[\s\S]*?<ol>([\s\S]*?)<\/ol>/) || [])[1] || '';
  const waiting = all(/<li>([\s\S]*?)<\/li>/g, askBlock).map(m => text(m[1]));
  const decisions = all(/<div class="decision"><span class="k">([\s\S]*?)<\/span><span class="v">([\s\S]*?)<\/span><span class="n">([\s\S]*?)<\/span><\/div>/g)
    .map(m => ({ label: text(m[1]), value: text(m[2]), note: text(m[3]) }));

  // releases and task rows from the connection map
  const map = section('map');
  const milestones = all(/<rect x="1022" y="(\d+)" width="\d+" height="(\d+)"[^>]*?( stroke-dasharray="[^"]*")?\/>\s*<text class="mt"[^>]*>([\s\S]*?)<\/text>\s*<text class="cs"[^>]*>([\s\S]*?)<\/text>/g, map)
    .map(m => {
      const name = text(m[4]);
      const when = text(m[5]);
      const d = /day (\d+)/i.exec(when);
      return { id: name.split(/\s+/)[0].toLowerCase().replace(/[^a-z0-9]/g, '') || 'release', name, when, day: d ? +d[1] : null, gate: !!m[3], cy: +m[1] + +m[2] / 2 };
    });
  const rows = all(/<circle cx="482" cy="\d+"[^>]*\/>\s*<text class="tl"[^>]*>([\s\S]*?)<\/text>\s*<text class="dy"[^>]*>([\s\S]*?)<\/text>\s*<circle[^>]*\/>\s*<path d="M930,\d+ C975,\d+ 975,(\d+) /g, map)
    .map(m => {
      const days = text(m[2]).replace(/^D/, '').split(/[–-]/).map(Number);
      const ty = +m[3];
      const ms = milestones.reduce((best, x) => (!best || Math.abs(x.cy - ty) < Math.abs(best.cy - ty) ? x : best), null);
      return { name: text(m[1]).replace(/^[✓‖▶]\s*/, ''), start: days[0], end: days[1] || days[0], feeds: ms ? ms.id : '' };
    });
  const rowByName = Object.fromEntries(rows.map(r => [r.name, r]));

  // tasks from the day cards (a task spanning days shows on each; keep one)
  const tasks = [];
  const seen = new Set();
  for (const card of all(/<details class="day[^"]*"[^>]*>([\s\S]*?)<\/details>/g, section('days'))) {
    const chips = all(/<span class="chip"[^>]*>([\s\S]*?)<\/span>/g, card[1]).map(m => text(m[1]).replace(/^[✓‖▶]\s*/, ''));
    const items = all(/<li style="--c:(#[0-9A-Fa-f]{6})"><div class="it-head"><span class="kind">([\s\S]*?)<\/span><span class="st st-(\w+)">[\s\S]*?<\/span><\/div><strong>([\s\S]*?)<\/strong><span class="dim">([\s\S]*?)<\/span>(?:<p>([\s\S]*?)<\/p>)?(?:<p class="dw"><b>Done when<\/b>([\s\S]*?)<\/p>)?<\/li>/g, card[1]);
    items.forEach((m, i) => {
      const id = text(m[5]).split(/\s/)[0];
      if (!id || seen.has(id)) return;
      seen.add(id);
      const name = text(m[4]);
      const row = rowByName[name] || {};
      tasks.push({
        id, kind: text(m[2]), status: m[3], name,
        short: chips.length === items.length ? chips[i] : '',
        start: row.start || 1, end: row.end || row.start || 1, feeds: row.feeds || '',
        detail: text(m[6] || ''), doneWhen: text(m[7] || ''),
      });
    });
  }

  // category ids from the task id prefixes (ART-1 -> art)
  const categories = cats.map(c => {
    const counts = {};
    for (const t of tasks.filter(x => x.kind === c.name)) { const pre = t.id.split('-')[0]; counts[pre] = (counts[pre] || 0) + 1; }
    const prefix = Object.keys(counts).sort((a, b) => counts[b] - counts[a])[0];
    const id = prefix ? prefix.toLowerCase() : c.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
    return { id, name: c.name, color: c.color, blurb: c.blurb, prefix };
  });
  const catByName = Object.fromEntries(categories.map(c => [c.name, c.id]));

  // change notes, newest first
  const changeCards = all(/<details class="change"[^>]*><summary><time>([\s\S]*?)<\/time><span>([\s\S]*?)<\/span><\/summary>([\s\S]*?)<\/details>/g, section('changes'));
  const changes = changeCards.map((m, i) => {
    const parts = {};
    for (const b of all(/<h4>([\s\S]*?)<\/h4>([\s\S]*?)(?=<h4>|<\/div><div>|<\/div><\/div>|$)/g, m[3])) parts[text(b[1]).toLowerCase()] = text(b[2]);
    return {
      id: `CH-${changeCards.length - i}`, date: iso(text(m[1])), title: text(m[2]),
      what: parts['what changed'] || parts.what || '', why: parts.why || '', summary: '',
      tasks: (() => { const dm = /^Day (\d+) done/i.exec(text(m[2])); return dm ? tasks.filter(t => t.status === 'done' && t.end === +dm[1]).map(t => t.id) : []; })(),
    commits: [], files: [], by: 'claude',
    };
  });

  // every other section of the page (figures, comparison tables) becomes a reference note
  const KNOWN = new Set(['status', 'map', 'timeline', 'days', 'changes', 'decisions']);
  const notes = all(/<section id="([\w-]+)"[\s\S]*?<\/section>/g).filter(m => !KNOWN.has(m[1])).map(m => {
    const s = m[0];
    const svg = /<svg[\s\S]*?<\/svg>/.exec(s);
    const tbl = /<table>([\s\S]*?)<\/table>/.exec(s);
    const body = tbl ? ((/<tbody>([\s\S]*?)<\/tbody>/.exec(tbl[1]) || [])[1] || '') : '';
    return {
      id: m[1],
      eyebrow: text((one(/<span class="eyebrow">([\s\S]*?)<\/span>/, s) || [])[1] || ''),
      title: text((one(/<h2>([\s\S]*?)<\/h2>/, s) || [])[1] || ''),
      text: text((one(/<div class="sec-head">[\s\S]*?<p>([\s\S]*?)<\/p>/, s) || [])[1] || ''),
      svg: svg ? svg[0] : undefined,
      caption: text((one(/<figcaption>([\s\S]*?)<\/figcaption>/, s) || [])[1] || ''),
      tableTitle: tbl ? text((one(/<details class="more"><summary>([\s\S]*?)<\/summary>/, s) || [])[1] || '') || undefined : undefined,
      table: tbl ? { head: all(/<th>([\s\S]*?)<\/th>/g, tbl[1]).map(x => text(x[1])), rows: all(/<tr>([\s\S]*?)<\/tr>/g, body).map(r => all(/<td>([\s\S]*?)<\/td>/g, r[1]).map(x => text(x[1]))) } : undefined,
    };
  });

  const plan = P.normalize({
    rev: 0, title, tag, lede, repo,
    days: dayM ? +dayM[2] : 14, today: dayM ? +dayM[1] : 1, dayState,
    updated: updatedText ? iso(updatedText) : P.today(), latest, waiting, decisions, categories,
    milestones: milestones.map(({ cy, ...m }) => m),
    tasks: tasks.map(({ kind, ...t }) => ({ ...t, cat: catByName[kind] })),
    changes, notes,
  });
  const noRow = plan.tasks.filter(t => !rowByName[t.name]).map(t => t.id);
  return { plan, missingDays: noRow };
}

// Re-importing must not lose work done on the board: estimates, links and
// timings carry over by task id, and change notes logged with code are kept.
function mergeKept(old, fresh) {
  if (!old) return fresh;
  const byId = Object.fromEntries(old.tasks.map(t => [t.id, t]));
  for (const t of fresh.tasks) {
    const o = byId[t.id];
    if (!o) continue;
    for (const k of ['estimate', 'after', 'startedAt', 'doneAt', 'subtasks', 'stepsGoal', 'stepsNote']) if (o[k] !== undefined && t[k] === undefined) t[k] = o[k];
  }
  const have = new Set(fresh.changes.map(c => c.id));
  for (const c of old.changes) {
    if (have.has(c.id)) continue;
    if (c.files.length || c.commits.length || c.patch) fresh.changes.unshift(c);
  }
  fresh.rev = old.rev + 1;
  return P.normalize(fresh);
}

module.exports = { fromTrackerHtml, mergeKept };

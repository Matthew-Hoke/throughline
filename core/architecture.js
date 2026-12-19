'use strict';
// Project map: which of ten common kinds of project a folder holds, the layout that kind grows best in, and
// which parts of it are in place. Everything comes from core/architectures.json (sources:
// brain/research/project-architectures.md). No model and no cost: a file list and a few manifests. Facts only:
// whether the goal and the code fit is Claude's call (Make a plan, Check fit with Claude), since a word list
// cannot read a goal. Nothing here moves a file.

const fs = require('fs');
const path = require('path');
const A = require('./architectures.json');

const D = A.detect;
const TYPES = Object.fromEntries(A.types.map(t => [t.id, t]));
const ORDER = A.types.map(t => t.id);
const MAX_FILES = 20000, MAX_WALK = 5000; // a folder with no git is walked, so it gets a smaller cap
const isType = id => Object.hasOwn(TYPES, id); // never 'constructor' and the like
const name = id => (isType(id) ? TYPES[id].name : '');
const reEsc = s => s.replace(/[.+?^${}()|[\]\\]/g, '\\$&');
// a path pattern from the JSON: * is part of one name, **/ is any number of folders
const glob = (p, f = '') => new RegExp(`^${p.split('**/').map(a => a.split('*').map(reEsc).join('[^/]*')).join('(?:[^/]+/)*')}$`, f);
const base = f => f.slice(f.lastIndexOf('/') + 1);
const up = p => p.slice(0, Math.max(0, p.lastIndexOf('/')));
const SKIP = D.skip.map(s => `/${s}/`);
const skipped = p => SKIP.some(s => `/${p}/`.includes(s));
const CODE = new Set(D.codeExts);
const MANIFESTS = D.manifests.map(m => glob(m, 'i'));
const UNIT = new RegExp(`^(?:${D.units.map(u => glob(u).source.slice(1, -1)).join('|')})$`);

// git's file list, or with no git a walk of the folder that stops at MAX_WALK files
function listFiles(dir, files) {
  if (files && files.length) return files.map(f => f.replace(/\\/g, '/')).filter(f => !skipped(f)).slice(0, MAX_FILES);
  const out = [];
  (function walk(rel) {
    let ents = [];
    try { ents = fs.readdirSync(path.join(dir, rel), { withFileTypes: true }); } catch { /* unreadable */ }
    for (const e of ents) {
      const p = rel ? `${rel}/${e.name}` : e.name;
      if (out.length >= MAX_WALK || skipped(p)) continue;
      if (e.isDirectory()) walk(p); else if (e.isFile()) out.push(p);
    }
  })('');
  return out;
}

function scope(dir, files) {
  const dirs = new Set();
  for (const f of files) for (let d = up(f); d && !dirs.has(d); d = up(d)) dirs.add(d);
  return { dir, files, dirs: [...dirs], code: files.filter(f => CODE.has(path.extname(f).toLowerCase())) };
}

// "a/|b|**/*.test.*": the first of these paths in place, or null. A trailing / is a folder. A path with no *
// is also looked for on disk, since data/ and models/ are often ignored by git.
function found(alts, s, disk = true) {
  for (const a of alts.split('|')) {
    const folder = a.endsWith('/'), p = folder ? a.slice(0, -1) : a, r = glob(p, 'i');
    const f = !folder && s.files.find(x => r.test(x)), d = !f && s.dirs.find(x => r.test(x));
    if (f || d) return f || `${d}/`;
    if (disk && !p.includes('*') && fs.existsSync(path.join(s.dir, p))) return a;
  }
  return null;
}

// every type's score from the signals it names, with the lines of evidence behind it
function scoreAll(s) {
  const text = new Map();
  const read = f => {
    if (!text.has(f)) { let t = ''; try { const p = path.join(s.dir, f); if (fs.statSync(p).size < 1e6) t = fs.readFileSync(p, 'utf8'); } catch { /* gone */ } text.set(f, t); }
    return text.get(f);
  };
  const json = f => { try { return JSON.parse(read(f)); } catch { return null; } };
  const near = f => f.split('/').length <= D.manifestDepth + 1;
  const pkg = new Set();
  let other = '';
  for (const f of s.files.filter(x => near(x) && MANIFESTS.some(r => r.test(base(x)))).slice(0, 40)) {
    if (base(f) === 'package.json') { const j = json(f) || {}; for (const k of ['dependencies', 'devDependencies']) Object.keys(j[k] || {}).forEach(d => pkg.add(d)); }
    // a word in a description or a comment is not a dependency
    else other += `${read(f).split(/\r?\n/).filter(l => !/^\s*(#|\/\/|<?(description|summary|keywords|authors|name)\b)/i.test(l)).join('\n')}\n`;
  }
  const find = (list, x) => { const r = glob(x[0] === '/' ? x.slice(1) : `**/${x}`); return list.find(f => r.test(f)); };
  const hit = {
    files: x => { const f = find(s.files, x); return f && `has ${f}`; },
    deps: x => (pkg.has(x) || new RegExp(`(?<![\\w.-])${reEsc(x)}(?![\\w.-])`, 'i').test(other)) && `depends on ${x}`,
    keys: x => {
      const [file, key] = x.split(':');
      const ok = s.files.filter(f => base(f) === file && near(f)).some(f => (/\.json$/i.test(f)
        ? key.split('.').reduce((o, k) => (o && typeof o === 'object' ? o[k] : undefined), json(f)) !== undefined
        : new RegExp(`^\\s*\\[${reEsc(key)}\\]`, 'm').test(read(f))));
      return ok && `${file} has ${key}`;
    },
    folders: x => { const d = find(s.dirs, x); return d && `has a ${d}/ folder`; },
    exts: x => { const m = s.files.filter(f => f.toLowerCase().endsWith(x)), n = m.length; return n && (x[0] === '.' ? `${n} ${x} file${n === 1 ? '' : 's'}` : `has ${m[0]}`); },
  };
  s.hit = hit; // kept for fitOf: a framework's own layout counts as in place (architectures.json conventions)
  const raw = {};
  for (const t of A.types) {
    const r = raw[t.id] = { score: 0, strong: false, evidence: [] };
    for (const [k, list] of Object.entries(t.signals)) for (const line of list.map(x => hit[k](x)).filter(Boolean)) {
      r.score += D.weights[k];
      r.evidence.push(line);
      if (k === 'files' || k === 'deps' || k === 'keys') r.strong = true;
    }
  }
  return raw;
}

// detect.how: drop weak types, let a strong type win over the one it contains, join pairs, keep "last" types
// only when nothing else is left, then rank by score (a tie goes to the type listed first). With nothing left,
// a few files that are mostly shell scripts, or Python files at the top, are a folder of scripts (detect.scripts).
const SCRIPTS = TYPES['cli-scripts'].signals.exts;
const script = f => SCRIPTS.some(e => f.toLowerCase().endsWith(e)) || (!f.includes('/') && D.scripts.top.some(e => f.endsWith(e)));
function decide(s) {
  const raw = scoreAll(s), sc = Object.fromEntries(ORDER.map(id => [id, { ...raw[id] }]));
  let left = ORDER.filter(id => raw[id].score >= D.min);
  for (const [a, b] of D.over) if (left.includes(a) && left.includes(b) && raw[a].strong) left = left.filter(x => x !== b);
  for (const { types: [a, b], is } of D.pairs) if (left.includes(a) && left.includes(b)) {
    const keep = left.includes(is) ? sc[is] : { score: 0, evidence: [] };
    sc[is] = { score: keep.score + sc[a].score + sc[b].score, evidence: [...keep.evidence, ...sc[a].evidence, ...sc[b].evidence] };
    left = [...left.filter(x => x !== a && x !== b && x !== is), is];
  }
  if (left.some(x => !D.last.includes(x))) left = left.filter(x => !D.last.includes(x));
  const n = s.files.filter(script).length;
  if (!left.length && n >= D.scripts.min && 2 * n >= s.code.length && s.code.length <= D.scripts.max) left = ['cli-scripts'];
  left.sort((x, y) => sc[y].score - sc[x].score || ORDER.indexOf(x) - ORDER.indexOf(y));
  return { raw, left, sc };
}

// every layout by id: each type's own, and the monorepo's (for a project whose parts are of different kinds)
const LAYOUTS = { ...Object.fromEntries(A.types.map(t => [t.id, { ...t.layout, tasks: t.tasks, for: t.name }])), monorepo: A.monorepo };
const show = p => p.replace(/^\*\*\//, '').replace(/\*/g, '<name>');
// A framework that lays code out its own way (Django apps, Nest modules, Rails, Spring packages, Next.js
// routes...) already has the "modules by feature" item, so it is never asked for src/modules/. The first
// convention whose framework the files or manifests name, for this layout type.
function convention(id, s) {
  if (!s.hit) return null;
  for (const c of (A.conventions && A.conventions.list) || []) {
    if (!c.types.includes(id)) continue;
    if ((c.deps || []).some(d => s.hit.deps(d)) || (c.files || []).some(f => s.hit.files(f))) return c;
  }
  return null;
}
function fitOf(id, s) {
  const lay = LAYOUTS[id];
  if (!lay) return null;
  const items = lay.must.map(m => ({ need: show(m.split('|')[0]), found: found(m, s) }));
  const c = items.length && /modules|features|feature|Source|Assets/.test(lay.must[0]) ? convention(id, s) : null;
  if (c && !items[0].found) items[0].found = `${c.says} (${c.framework}'s own layout)`;
  return { type: id, layout: lay.name, items, missing: items.filter(i => !i.found).map(i => i.need), convention: c ? c.framework : undefined };
}

// the board is sure of the code's kind: medium or high confidence, or set by the owner. Only then are its
// layout and restructure tasks offered, so a guess is never sent as a fact.
const known = m => !!m.override || m.confidence === 'high' || m.confidence === 'medium';

// The whole map of one folder. `files` is git's list (paths from dir) or null for a walk; `override` is the
// type the owner says it is. The whole project is scored at once; each part under apps/, packages/, services/
// or libs/ is also scored alone.
function map(dir, { files = null, override = null } = {}) {
  const s = scope(dir, listFiles(dir, files));
  const { left, sc } = decide(s);
  const detected = left[0] || null;
  const own = isType(override) ? override : null, code = own || detected;
  const parts = s.dirs.filter(d => UNIT.test(d)).sort().slice(0, 12).map(u => {
    const r = decide(scope(path.join(dir, u), s.files.filter(f => f.startsWith(`${u}/`)).map(f => f.slice(u.length + 1)))).left[0] || null;
    return { path: u, type: r, name: name(r) };
  });
  // parts of two or more kinds: a monorepo, named by its parts, unless the owner says what it is
  const kinds = own ? [] : [...new Set(parts.map(p => p.type).filter(Boolean))], multi = kinds.length > 1;
  const top = detected ? sc[detected].score : 0, second = left[1] ? sc[left[1]].score : 0;
  const confidence = !detected ? 'none' : top >= 9 && top >= 2 * second ? 'high' : top >= 5 && top > second ? 'medium' : 'low';
  const lay = multi ? 'monorepo' : code, layout = LAYOUTS[lay];
  const m = {
    type: code, name: multi ? kinds.map(name).join(' + ') : name(code),
    category: multi ? 'Monorepo' : code ? A.categories.find(c => c.id === TYPES[code].category).name : '',
    detected, override: own, confidence,
    score: top, evidence: detected ? sc[detected].evidence.slice(0, 8) : [],
    runnerUp: left[1] ? { type: left[1], name: name(left[1]), score: second } : null,
    parts, fit: fitOf(lay, s),
    layout: layout ? { type: lay, name: layout.name, why: layout.why, tree: layout.tree } : null,
    files: s.files.length, code: s.code.length, checkedAt: new Date().toISOString(), version: A.version,
  };
  m.restructure = tasksFor(m).map(t => t.name);
  return m;
}

// the restructure tasks toward the map's layout: one for each part of it that is missing, when the board is sure
// The tests task (architectures.json `first`) comes first when tests are missing; every other task says so,
// because moving folders without tests is the riskiest change on the list (review issue 5).
function tasksFor(m) {
  const lay = m && m.fit && known(m) && LAYOUTS[m.fit.type];
  if (!lay) return [];
  const open = lay.tasks.filter(t => !m.fit.items[t.must].found);
  const tests = open.find(t => t.first);
  return [...(tests ? [tests] : []), ...open.filter(t => !t.first)].map(t => ({
    name: t.name, doneWhen: t.doneWhen,
    detail: t.first ? t.detail : `From the project map: builds ${m.fit.items[t.must].need}, a part of "${lay.name}"${lay.for ? `, the proven layout for ${lay.for}` : ''}. ${tests ? 'After "Add tests before moving anything". ' : ''}Check what the code needs before moving files.`,
  }));
}

// the map as lines for Claude, so a plan starts from it (core/service.js projectFacts); the proven layout only
// when the board is sure of the code
function facts(m) {
  if (!m) return '';
  const out = [`Project map (the board's own check of the files and manifests, no model): ${m.type ? `${m.name} (${m.category}), ${m.override ? 'set by the owner' : `${m.confidence} confidence`}${m.evidence.length ? `. Evidence: ${m.evidence.join('; ')}` : ''}` : 'no clear project type'}.`];
  if (m.runnerUp) out.push(`Runner-up: ${m.runnerUp.name}.`);
  if (m.parts.length) out.push(`Parts: ${m.parts.map(p => `${p.path} (${p.name || 'unclear'})`).join(', ')}.`);
  if (m.fit && known(m)) {
    out.push(`Proven layout: ${m.fit.layout}. In place: ${m.fit.items.filter(i => i.found).map(i => i.found).join(', ') || 'none'}. Missing: ${m.fit.missing.join(', ') || 'none'}.${m.fit.convention ? ` ${m.fit.convention} lays modules out its own way; do not ask for src/modules/.` : ''}`);
    if (m.layout) out.push(m.layout.tree.map(l => `  ${l}`).join('\n'));
  }
  return out.join('\n');
}

// for the board: each kind's name, what it is, what sets it apart (with its family's line), what it is for, its usual mistakes
const list = A.types.map(({ id, name: n, category, blurb, differs, outcomes, mistakes }) =>
  ({ id, name: n, blurb, differs, outcomes, mistakes, family: A.categories.find(c => c.id === category).blurb }));
// a saved map made with these rules; one from older rules is read again
const current = m => (m && m.version === A.version ? m : null);
module.exports = { isType, list, map, facts, tasksFor, current };

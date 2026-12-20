'use strict';
// Repos and skills that can raise the quality of a task's output: a search of GitHub, a
// recommendation built from the task, what is already installed, and a shallow clone to
// install one. Repos land in .throughline/repos/<name>; skills in .claude/skills/<name>.
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

const REPOS = '.throughline/repos';
const SKILLS = '.claude/skills';
const STOP = new Set('a an and the of to in for with on at by from or as is are be this that it its into via shell switch add set up setup build make new first run runner class classes data mock synthetic'.split(' '));

function words(s) { return String(s || '').toLowerCase().replace(/[^a-z0-9+#. -]/g, ' ').split(/\s+/).filter(w => w.length > 2 && !STOP.has(w)); }

// the query for a task: its name's keywords, the languages its steps use, the plan's tag
function queryFor(plan, task, kind) {
  const langs = [...new Set((task.subtasks || []).map(s => s.lang).filter(Boolean))].slice(0, 2);
  const base = [...new Set(words(task.name))].slice(0, 4);
  const q = [...base, ...langs.map(l => l.toLowerCase())].join(' ');
  return kind === 'skills' ? `${q} claude skill` : q;
}

async function search(q, kind, { fetchFn = globalThis.fetch, limit = 8 } = {}) {
  const query = kind === 'skills' ? `${q} (SKILL.md OR "claude skills" OR agent-skills)` : q;
  const url = `https://api.github.com/search/repositories?q=${encodeURIComponent(query)}&sort=stars&order=desc&per_page=${limit}`;
  const r = await fetchFn(url, { headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'throughline' } });
  if (!r.ok) throw new Error(`GitHub search failed (${r.status})${r.status === 403 ? ': rate limit, try again in a minute' : ''}`);
  const j = await r.json();
  return (j.items || []).map(it => ({
    name: it.full_name, about: String(it.description || '').slice(0, 160), stars: it.stargazers_count, lang: it.language || '',
    url: it.html_url, updated: it.pushed_at, topics: (it.topics || []).slice(0, 5),
  }));
}

function installed(root, helpers) {
  const repos = [];
  try {
    for (const d of fs.readdirSync(path.join(root, REPOS), { withFileTypes: true })) {
      if (!d.isDirectory()) continue;
      let remote = '';
      try { remote = fs.readFileSync(path.join(root, REPOS, d.name, '.git', 'config'), 'utf8').match(/url = (.+)/)?.[1] || ''; } catch { /* no git */ }
      repos.push({ name: remote.replace(/^https?:\/\/github\.com\//, '').replace(/\.git$/, '') || d.name, dir: `${REPOS}/${d.name}`, url: remote });
    }
  } catch { /* none yet */ }
  const skills = (helpers && helpers.skills || []).map(s => ({ name: s.name, about: s.about, where: s.where }));
  return { repos, skills };
}

function safeName(full) { return String(full).split('/').pop().replace(/[^A-Za-z0-9._-]/g, '-').slice(0, 60); }

function install(root, full, kind) {
  if (!/^[\w-][\w.-]*\/[\w-][\w.-]*$/.test(full) || full.includes('..')) return Promise.reject(new Error('That is not a GitHub repo name.'));
  const base = path.join(root, kind === 'skills' ? SKILLS : REPOS);
  const dir = path.join(base, safeName(full));
  if (fs.existsSync(dir)) return Promise.resolve({ dir: path.relative(root, dir), already: true });
  fs.mkdirSync(base, { recursive: true });
  return new Promise((resolve, reject) => {
    const ch = spawn('git', ['clone', '--depth', '1', `https://github.com/${full}.git`, dir], { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] });
    let err = '';
    ch.stderr.on('data', d => { err += d; });
    ch.on('error', reject);
    ch.on('close', code => code === 0 ? resolve({ dir: path.relative(root, dir), already: false }) : reject(new Error(err.trim().split('\n').pop() || `git clone exited ${code}`)));
  });
}

module.exports = { REPOS, SKILLS, queryFor, search, installed, install, words };

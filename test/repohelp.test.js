'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const RH = require('../core/repohelp');

test('the query for a task comes from its name and its steps\' languages', () => {
  const t = { name: 'Shell + mock-data switch', subtasks: [{ lang: 'TypeScript' }, { lang: 'JSON' }, { lang: 'TypeScript' }] };
  const q = RH.queryFor({}, t, 'repos');
  assert.match(q, /mock-data/);
  assert.match(q, /typescript/);
  assert.doesNotMatch(q, /\bshell\b|\bswitch\b/);
  assert.match(RH.queryFor({}, t, 'skills'), /claude skill$/);
});

test('search maps GitHub results and reports a failed call', async () => {
  const fetchFn = async url => ({ ok: true, json: async () => ({ items: [{ full_name: 'a/b', description: 'x'.repeat(300), stargazers_count: 1500, language: 'JS', html_url: 'https://github.com/a/b', pushed_at: 't', topics: ['one'] }] }) });
  const r = await RH.search('q', 'repos', { fetchFn });
  assert.equal(r[0].name, 'a/b'); assert.equal(r[0].about.length, 160); assert.equal(r[0].stars, 1500);
  await assert.rejects(RH.search('q', 'repos', { fetchFn: async () => ({ ok: false, status: 403 }) }), /rate limit/);
});

test('installed lists cloned repos and the skills found; a bad name is refused', async () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'tl-rh-'));
  fs.mkdirSync(path.join(d, RH.REPOS, 'thing', '.git'), { recursive: true });
  fs.writeFileSync(path.join(d, RH.REPOS, 'thing', '.git', 'config'), '[remote "origin"]\n\turl = https://github.com/x/thing.git\n');
  const i = RH.installed(d, { skills: [{ name: 'review', about: 'a', where: 'proj' }] });
  assert.deepEqual(i.repos.map(r => r.name), ['x/thing']);
  assert.equal(i.skills[0].name, 'review');
  await assert.rejects(RH.install(d, '../evil', 'repos'), /not a GitHub repo/);
  assert.equal((await RH.install(d, 'x/thing', 'repos')).already, true);
});

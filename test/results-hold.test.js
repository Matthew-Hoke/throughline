'use strict';
// results-hold/ keeps review findings aside until the owner acts on them (see its README).
// Two rules are checked here: nothing that writes prompts reads the folder, and held files are add-only.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ROOT = path.join(__dirname, '..');
const HOLD = path.join(ROOT, 'results-hold');

function walk(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out); else out.push(p);
  }
  return out;
}

test('no skill, lab, core or MCP file points at results-hold', () => {
  const files = [...walk(path.join(ROOT, 'core')), ...walk(path.join(ROOT, 'mcp')), ...walk(path.join(ROOT, 'skills')),
    path.join(ROOT, 'tools', 'skill-lab.js'), path.join(ROOT, 'tools', 'make-vsix.js')].filter(f => fs.existsSync(f));
  const hits = files.filter(f => /results-hold/.test(fs.readFileSync(f, 'utf8')));
  assert.deepEqual(hits.map(f => path.relative(ROOT, f)), [], 'these files name the held folder');
});

// the held folder is local-only: a fresh copy of the repo has none, so there is nothing to check
test('held files are still there and unchanged (add only)', { skip: !fs.existsSync(HOLD) && 'results-hold/ is not in this copy' }, () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(HOLD, 'MANIFEST.json'), 'utf8'));
  const names = Object.keys(manifest.files);
  assert.ok(names.length > 0, 'the manifest lists the held files');
  for (const name of names) {
    const full = path.join(HOLD, name);
    assert.ok(fs.existsSync(full), `${name} was removed from results-hold`);
    const sha = crypto.createHash('sha256').update(fs.readFileSync(full)).digest('hex');
    assert.equal(sha, manifest.files[name].sha256, `${name} was changed; add a new file instead`);
  }
});

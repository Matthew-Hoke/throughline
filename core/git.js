'use strict';
// Read-only git access: commits, the files and lines each one touched, and the
// uncommitted working tree. Nothing here writes to the repository.

const { execFile } = require('child_process');
const fs = require('fs');
const path = require('path');
const { parseDiff, fileSummaries } = require('./diff');

const MAX_BUFFER = 64 * 1024 * 1024;
const DIFF_FLAGS = ['--no-color', '--no-ext-diff', '-M'];

function git(cwd, args, { okCodes = [0], input } = {}) {
  return new Promise((resolve, reject) => {
    const child = execFile('git', ['-c', 'core.quotepath=off', ...args], {
      cwd, maxBuffer: MAX_BUFFER, windowsHide: true, encoding: 'utf8',
    }, (err, stdout, stderr) => {
      const code = err ? (typeof err.code === 'number' ? err.code : -1) : 0;
      if (!okCodes.includes(code)) {
        const e = new Error((stderr || (err && err.message) || 'git failed').trim());
        e.code = code;
        return reject(e);
      }
      resolve(stdout);
    });
    if (input !== undefined) { child.stdin.end(input); }
  });
}

async function info(cwd) {
  try {
    const top = (await git(cwd, ['rev-parse', '--show-toplevel'])).trim();
    let branch = '', head = '';
    try { branch = (await git(cwd, ['rev-parse', '--abbrev-ref', 'HEAD'])).trim(); } catch { /* unborn */ }
    try { head = (await git(cwd, ['rev-parse', '--short', 'HEAD'])).trim(); } catch { /* no commits */ }
    return { isRepo: true, top: path.resolve(top), branch, head };
  } catch {
    return { isRepo: false };
  }
}

async function hasHead(cwd) {
  try { await git(cwd, ['rev-parse', '--verify', '-q', 'HEAD']); return true; } catch { return false; }
}

// Recent commits with their shortstat. No author names: the board is meant to
// be shown to other people, so it carries no personal details.
async function log(cwd, { limit = 40, paths = [] } = {}) {
  if (!(await hasHead(cwd))) return [];
  const fmt = '%x1e%H%x1f%h%x1f%aI%x1f%s%x1f%b%x1d';
  const out = await git(cwd, ['log', `-n${limit}`, `--pretty=format:${fmt}`, '--shortstat', '--', ...paths]);
  return out.split('\x1e').filter(Boolean).map(chunk => {
    const [meta, stat = ''] = chunk.split('\x1d');
    const [sha, short, date, subject, body] = meta.split('\x1f');
    const num = re => { const m = re.exec(stat); return m ? +m[1] : 0; };
    return {
      sha, short, date, subject, body: (body || '').trim(),
      files: num(/(\d+) files? changed/), added: num(/(\d+) insertions?/), removed: num(/(\d+) deletions?/),
    };
  });
}

function parseNumstat(out) {
  // -z format: "added\tremoved\tpath\0" or for renames "added\tremoved\t\0old\0new\0"
  const parts = out.split('\0');
  const files = [];
  for (let i = 0; i < parts.length; i++) {
    const rec = parts[i];
    if (!rec) continue;
    const m = /^(-|\d+)\t(-|\d+)\t(.*)$/s.exec(rec);
    if (!m) continue;
    let p = m[3], oldPath;
    if (p === '') { oldPath = parts[++i]; p = parts[++i]; }
    const binary = m[1] === '-';
    files.push({
      path: p, oldPath, status: oldPath ? 'renamed' : 'modified', binary: binary || undefined,
      added: binary ? 0 : +m[1], removed: binary ? 0 : +m[2],
    });
  }
  return files;
}

async function commitFiles(cwd, sha) {
  const out = await git(cwd, ['show', '--format=', '--numstat', '-z', '-M', sha]);
  const files = parseNumstat(out);
  // mark added / deleted
  const st = await git(cwd, ['show', '--format=', '--name-status', '-z', '-M', sha]);
  const sp = st.split('\0');
  const status = {};
  for (let i = 0; i < sp.length; i++) {
    const code = sp[i];
    if (!code) continue;
    if (code[0] === 'R' || code[0] === 'C') { i++; status[sp[++i]] = 'renamed'; }
    else status[sp[++i]] = { A: 'added', D: 'deleted', M: 'modified', T: 'modified' }[code[0]] || 'modified';
  }
  for (const f of files) if (status[f.path]) f.status = status[f.path];
  return files;
}

async function commitFilePatch(cwd, sha, file) {
  const out = await git(cwd, ['show', '--format=', ...DIFF_FLAGS, sha, '--', file]);
  return parseDiff(out)[0] || null;
}

async function commitPatchText(cwd, sha) {
  return git(cwd, ['show', '--format=', ...DIFF_FLAGS, sha]);
}

async function untracked(cwd) {
  const out = await git(cwd, ['ls-files', '--others', '--exclude-standard', '-z']);
  return out.split('\0').filter(Boolean);
}

function countLines(abs) {
  try {
    const st = fs.statSync(abs);
    if (!st.isFile()) return { added: 0, binary: true };
    if (st.size > 2 * 1024 * 1024) return { added: 0, binary: true, large: true };
    const buf = fs.readFileSync(abs);
    if (buf.includes(0)) return { added: 0, binary: true };
    let n = 0;
    for (const b of buf) if (b === 10) n++;
    if (buf.length && buf[buf.length - 1] !== 10) n++;
    return { added: n };
  } catch { return { added: 0, binary: true }; }
}

// The board's own files are not project work: keep them out of the list and
// out of change snapshots.
const OWN = /(^|\/)\.throughline\//;

// Everything that differs from the last commit, tracked and new files alike.
// `only` (a Set of paths) narrows the new files before the maxUntracked cap,
// so a named file is never lost behind hundreds of other untracked ones.
async function workingFiles(cwd, { maxUntracked = 400, only = null } = {}) {
  const top = (await info(cwd)).top || cwd;
  const files = [];
  if (await hasHead(cwd)) {
    files.push(...parseNumstat(await git(cwd, ['diff', 'HEAD', '--numstat', '-z', '-M'])));
    const st = await git(cwd, ['diff', 'HEAD', '--name-status', '-z', '-M']);
    const sp = st.split('\0');
    const status = {};
    for (let i = 0; i < sp.length; i++) {
      const code = sp[i];
      if (!code) continue;
      if (code[0] === 'R') { i++; status[sp[++i]] = 'renamed'; }
      else status[sp[++i]] = { A: 'added', D: 'deleted' }[code[0]] || 'modified';
    }
    for (const f of files) if (status[f.path]) f.status = status[f.path];
  } else {
    files.push(...parseNumstat(await git(cwd, ['diff', '--cached', '--numstat', '-z'])).map(f => ({ ...f, status: 'added' })));
  }
  const fresh = (await untracked(cwd)).filter(p => !OWN.test(p) && (!only || only.has(p)));
  for (const p of fresh.slice(0, maxUntracked)) {
    const c = countLines(path.join(top, p));
    files.push({ path: p, status: 'added', untracked: true, added: c.added, removed: 0, binary: c.binary || undefined });
  }
  return { files: files.filter(f => !OWN.test(f.path)), untrackedHidden: Math.max(0, fresh.length - maxUntracked), top };
}

async function workingFilePatch(cwd, file, { untracked: isNew } = {}) {
  if (isNew) {
    const out = await git(cwd, ['diff', '--no-index', ...DIFF_FLAGS, '--', '/dev/null', file], { okCodes: [0, 1] });
    const f = parseDiff(out)[0];
    if (f) { f.path = file; f.newPath = file; f.status = 'added'; }
    return f || null;
  }
  const base = (await hasHead(cwd)) ? ['diff', 'HEAD'] : ['diff', '--cached'];
  const out = await git(cwd, [...base, ...DIFF_FLAGS, '--', file]);
  return parseDiff(out)[0] || null;
}

// The full text patch of the working tree (or just `paths`), new files
// included, for snapshotting into a change note. Binary and huge files are
// listed but their bodies are left out.
async function workingPatchText(cwd, paths = [], { maxBytes = 8 * 1024 * 1024 } = {}) {
  const want = paths.length ? new Set(paths.map(p => p.replace(/\\/g, '/'))) : null;
  const { files } = await workingFiles(cwd, { only: want });
  const chosen = files.filter(f => !want || want.has(f.path));
  let text = '';
  const tracked = chosen.filter(f => !f.untracked).map(f => f.path);
  if (tracked.length) {
    const base = (await hasHead(cwd)) ? ['diff', 'HEAD'] : ['diff', '--cached'];
    // chunk the path list to stay under Windows' command-line limit
    for (let i = 0; i < tracked.length; i += 100) {
      text += await git(cwd, [...base, ...DIFF_FLAGS, '--', ...tracked.slice(i, i + 100)]);
    }
  }
  for (const f of chosen.filter(f => f.untracked && !f.binary)) {
    text += await git(cwd, ['diff', '--no-index', ...DIFF_FLAGS, '--', '/dev/null', f.path], { okCodes: [0, 1] });
    if (text.length > maxBytes) break;
  }
  const truncated = text.length > maxBytes;
  if (truncated) text = text.slice(0, maxBytes);
  return { text, files: chosen, truncated };
}

// Files committed to after `since` (an ISO time), each once, newest first; `paths` narrows the search.
// git keeps whole seconds, so a commit made in the same second as `since` would look newer: each commit's
// own time is read and only commits in a later second count. The board's own files are left out.
// null when `since` is not a time or git cannot answer (not a repository, no commits).
async function committedSince(cwd, since, paths = []) {
  const ms = Date.parse(since);
  if (!Number.isFinite(ms)) return null;
  const cut = Math.floor(ms / 1000);
  let out;
  try { out = await git(cwd, ['log', `--since=${cut}`, '--name-only', '--pretty=format:@%ct', '--', ...paths]); } catch { return null; }
  const files = new Set();
  let newer = false;
  for (const line of out.split('\n').map(s => s.trim()).filter(Boolean)) {
    if (/^@\d+$/.test(line)) newer = +line.slice(1) > cut;
    else if (newer && !OWN.test(line)) files.add(line);
  }
  return [...files];
}

module.exports = {
  git, info, log, commitFiles, commitFilePatch, commitPatchText,
  workingFiles, workingFilePatch, workingPatchText, parseNumstat, fileSummaries, committedSince,
};

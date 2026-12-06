'use strict';
// Parses `git diff` / `git show` unified output into files -> hunks -> lines,
// with old and new line numbers on every line, so a viewer can say exactly
// which lines a change touched.

const HUNK_RE = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@(.*)$/;

function unquote(p) {
  // git quotes paths with unusual characters: "a/dir/caf\303\251.txt"
  if (!p.startsWith('"')) return p;
  const inner = p.slice(1, -1);
  const bytes = [];
  for (let i = 0; i < inner.length; i++) {
    const c = inner[i];
    if (c === '\\' && i + 1 < inner.length) {
      const n = inner[i + 1];
      if (/[0-7]/.test(n)) { bytes.push(parseInt(inner.substr(i + 1, 3), 8)); i += 3; continue; }
      const map = { n: 10, t: 9, '"': 34, '\\': 92 };
      bytes.push(map[n] !== undefined ? map[n] : n.charCodeAt(0)); i += 1; continue;
    }
    bytes.push(...Buffer.from(c, 'utf8'));
  }
  return Buffer.from(bytes).toString('utf8');
}

function stripPrefix(p) {
  p = unquote(p.trim());
  if (p === '/dev/null') return null;
  return p.replace(/^[ab]\//, '');
}

function parseDiff(text, opts = {}) {
  const maxLinesPerFile = opts.maxLinesPerFile || 4000;
  const files = [];
  let file = null;
  let hunk = null;
  let o = 0, n = 0;
  const lines = String(text || '').split(/\r?\n/);

  const finish = () => {
    if (file) {
      if (!file.path) file.path = file.newPath || file.oldPath || '(unknown)';
      files.push(file);
    }
    file = null; hunk = null;
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (line.startsWith('diff --git ')) {
      finish();
      const m = /^diff --git (".*?"|\S+) (".*?"|\S+)$/.exec(line);
      file = {
        oldPath: m ? stripPrefix(m[1]) : null,
        newPath: m ? stripPrefix(m[2]) : null,
        path: null, status: 'modified', binary: false,
        added: 0, removed: 0, hunks: [], truncated: false, shown: 0,
      };
      file.path = file.newPath || file.oldPath;
      continue;
    }
    if (!file) continue;
    if (!hunk || !/^[ +\-\\]/.test(line)) {
      if (line.startsWith('new file mode')) { file.status = 'added'; continue; }
      if (line.startsWith('deleted file mode')) { file.status = 'deleted'; continue; }
      if (line.startsWith('rename from ')) { file.status = 'renamed'; file.oldPath = unquote(line.slice(12)); continue; }
      if (line.startsWith('rename to ')) { file.newPath = unquote(line.slice(10)); file.path = file.newPath; continue; }
      if (line.startsWith('Binary files ') || line.startsWith('GIT binary patch')) { file.binary = true; continue; }
      if (line.startsWith('--- ')) { const p = stripPrefix(line.slice(4)); if (p) file.oldPath = p; else file.status = 'added'; continue; }
      if (line.startsWith('+++ ')) { const p = stripPrefix(line.slice(4)); if (p) { file.newPath = p; file.path = p; } else { file.status = 'deleted'; file.path = file.oldPath; } continue; }
    }
    const hm = HUNK_RE.exec(line);
    if (hm) {
      o = +hm[1]; n = +hm[3];
      hunk = {
        oldStart: o, oldLines: hm[2] === undefined ? 1 : +hm[2],
        newStart: n, newLines: hm[4] === undefined ? 1 : +hm[4],
        context: hm[5].trim(), lines: [],
      };
      file.hunks.push(hunk);
      continue;
    }
    if (!hunk) continue;
    const t = line[0];
    const body = line.slice(1);
    let entry = null;
    if (t === '+') { entry = { t: '+', o: null, n: n++, s: body }; file.added++; }
    else if (t === '-') { entry = { t: '-', o: o++, n: null, s: body }; file.removed++; }
    else if (t === ' ') { entry = { t: ' ', o: o++, n: n++, s: body }; }
    else if (t === '\\') { continue; } // "\ No newline at end of file"
    else continue;
    if (file.shown < maxLinesPerFile) { hunk.lines.push(entry); file.shown++; }
    else file.truncated = true;
  }
  finish();
  for (const f of files) delete f.shown;
  return files;
}

// "L12–30, L88" on the new side (or the old side for deletions): where a
// file's changed lines are, for one-line summaries.
function changedRanges(file) {
  const ranges = [];
  for (const h of file.hunks) {
    let start = null, end = null;
    const flush = () => { if (start !== null) ranges.push([start, end]); start = end = null; };
    for (const l of h.lines) {
      if (l.t === ' ') { flush(); continue; }
      const at = l.n !== null ? l.n : l.o;
      if (start === null) { start = end = at; } else { end = Math.max(end, at); }
    }
    flush();
  }
  // merge touching ranges
  const merged = [];
  for (const r of ranges) {
    const last = merged[merged.length - 1];
    if (last && r[0] <= last[1] + 1) last[1] = Math.max(last[1], r[1]);
    else merged.push([r[0], r[1]]);
  }
  return merged;
}

function rangesLabel(file, max = 4) {
  const r = changedRanges(file);
  if (!r.length) return file.binary ? 'binary' : '';
  const parts = r.slice(0, max).map(([a, b]) => (a === b ? `L${a}` : `L${a}–${b}`));
  if (r.length > max) parts.push(`+${r.length - max} more`);
  return parts.join(', ');
}

// Compact per-file summary without line bodies, for plan.json.
function fileSummaries(files) {
  return files.map(f => ({
    path: f.path, status: f.status, added: f.added, removed: f.removed,
    binary: f.binary || undefined, ranges: rangesLabel(f) || undefined,
  }));
}

module.exports = { parseDiff, changedRanges, rangesLabel, fileSummaries };

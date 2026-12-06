'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { parseDiff, changedRanges, rangesLabel, fileSummaries } = require('../core/diff');

const SAMPLE = `diff --git a/src/sim.js b/src/sim.js
index 1111111..2222222 100644
--- a/src/sim.js
+++ b/src/sim.js
@@ -10,6 +10,7 @@ function step() {
   const a = 1;
-  const b = 2;
+  const b = 3;
+  const c = 4;
   return a;
 }

@@ -40,3 +41,2 @@ function end() {
-  old();
   keep();
 }
diff --git a/docs/new.md b/docs/new.md
new file mode 100644
index 0000000..3333333
--- /dev/null
+++ b/docs/new.md
@@ -0,0 +1,2 @@
+hello
+world
\\ No newline at end of file
diff --git a/gone.txt b/gone.txt
deleted file mode 100644
--- a/gone.txt
+++ /dev/null
@@ -1 +0,0 @@
-bye
diff --git a/a.png b/a.png
index 1..2 100644
Binary files a/a.png and b/a.png differ
diff --git a/old name.txt b/new name.txt
similarity index 100%
rename from old name.txt
rename to new name.txt
`;

test('parses files, statuses and counts', () => {
  const files = parseDiff(SAMPLE);
  assert.deepEqual(files.map(f => [f.path, f.status, f.added, f.removed, f.binary]), [
    ['src/sim.js', 'modified', 2, 2, false],
    ['docs/new.md', 'added', 2, 0, false],
    ['gone.txt', 'deleted', 0, 1, false],
    ['a.png', 'modified', 0, 0, true],
    ['new name.txt', 'renamed', 0, 0, false],
  ]);
});

test('gives every line its old and new number', () => {
  const [sim] = parseDiff(SAMPLE);
  const h = sim.hunks[0];
  assert.equal(h.context, 'function step() {');
  assert.deepEqual(h.lines.slice(0, 4), [
    { t: ' ', o: 10, n: 10, s: '  const a = 1;' },
    { t: '-', o: 11, n: null, s: '  const b = 2;' },
    { t: '+', o: null, n: 11, s: '  const b = 3;' },
    { t: '+', o: null, n: 12, s: '  const c = 4;' },
  ]);
  assert.deepEqual(sim.hunks[1].lines[0], { t: '-', o: 40, n: null, s: '  old();' });
});

test('summarises changed line ranges', () => {
  const [sim, added, gone, png] = parseDiff(SAMPLE);
  assert.deepEqual(changedRanges(sim), [[11, 12], [40, 40]]);
  assert.equal(rangesLabel(sim), 'L11–12, L40');
  assert.equal(rangesLabel(added), 'L1–2');
  assert.equal(rangesLabel(gone), 'L1');
  assert.equal(rangesLabel(png), 'binary');
  const sums = fileSummaries([sim]);
  assert.deepEqual(sums[0], { path: 'src/sim.js', status: 'modified', added: 2, removed: 2, binary: undefined, ranges: 'L11–12, L40' });
});

test('caps very long files and says so', () => {
  const body = Array.from({ length: 50 }, (_, i) => `+line ${i}`).join('\n');
  const [f] = parseDiff(`diff --git a/x b/x\n--- a/x\n+++ b/x\n@@ -0,0 +1,50 @@\n${body}\n`, { maxLinesPerFile: 10 });
  assert.equal(f.added, 50);
  assert.equal(f.hunks[0].lines.length, 10);
  assert.equal(f.truncated, true);
});

test('handles quoted paths with unusual characters', () => {
  const [f] = parseDiff('diff --git "a/caf\\303\\251.txt" "b/caf\\303\\251.txt"\n--- "a/caf\\303\\251.txt"\n+++ "b/caf\\303\\251.txt"\n@@ -1 +1 @@\n-a\n+b\n');
  assert.equal(f.path, 'café.txt');
});

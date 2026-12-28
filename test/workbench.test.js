'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const W = require('../core/workbench');
const MT = require('../core/mtos');

const plan = () => ({
  title: 'P', goal: 'ship', milestones: [{ id: 'm1', name: 'Shell', when: 'Fri' }],
  tasks: [
    { id: 'A-1', name: 'Build the shell', feeds: 'm1', status: 'todo', doneWhen: 'opens', subtasks: [
      { id: 's1', name: 'Write the shell', status: 'todo', prompt: 'do it', files: ['src/shell.js'], verify: 'node -e 1' },
      { id: 's2', name: 'Read the docs', status: 'todo', prompt: 'look', files: [] },
    ] },
    { id: 'B-1', name: 'Done one', feeds: 'm1', status: 'done', subtasks: [] },
  ],
});

test('a task gets one Claude Code session: new the first time, resumed after', () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'tl-wb-'));
  const a = W.terminalArgs(d, { id: 'A-1' });
  assert.equal(a.args[0], '--session-id'); assert.ok(a.first);
  const b = W.terminalArgs(d, { id: 'A-1' });
  assert.deepEqual(b.args, ['--resume', a.session]); assert.ok(!b.first);
  assert.equal(W.sessionFor(d, { id: 'A-1' }).runs, 2);
});

test('the transcript is read into a log of what was said and which tools ran', () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'tl-wb-'));
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'tl-home-'));
  const s = W.sessionFor(d, { id: 'A-1' }).session;
  const f = W.transcriptPath(d, s, { home });
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, [
    JSON.stringify({ type: 'user', timestamp: '2026-01-01T00:00:00Z', message: { content: 'start' } }),
    JSON.stringify({ type: 'assistant', timestamp: '2026-01-01T00:00:01Z', message: { content: [{ type: 'text', text: 'Thinking it through' }, { type: 'tool_use', name: 'Edit', input: { file_path: 'src/shell.js' } }] } }),
    'not json',
  ].join('\n'));
  const h = W.history(d, { id: 'A-1' }, { home });
  assert.equal(h.session, s);
  assert.deepEqual(h.entries.map(e => e.kind), ['say', 'say', 'tool']);
  assert.match(h.entries[2].text, /Edit · src\/shell.js/);
});

test('a milestone run writes every open task\'s drafts, each editing draft in its own worktree, and merges passed ones in order', () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'tl-wb-'));
  const g = a => execFileSync('git', a, { cwd: d, stdio: 'pipe' });
  // autocrlf off: Git for Windows turns it on system-wide, and a merge would then write \r\n
  g(['init', '-q', '-b', 'main']); g(['config', 'user.email', 't@t']); g(['config', 'user.name', 't']); g(['config', 'core.autocrlf', 'false']);
  fs.mkdirSync(path.join(d, 'src')); fs.writeFileSync(path.join(d, 'src', 'shell.js'), '1\n'); g(['add', '.']); g(['commit', '-qm', 'init']);
  const p = plan();
  const run = W.runMilestone(d, p, 'm1');
  assert.deepEqual(run.tasks.map(t => t.task), ['A-1']);
  assert.equal(run.merge.length, 1, 'only the editing draft gets a worktree');
  const b = run.merge[0];
  assert.ok(fs.existsSync(path.join(d, b.folder, '.git')));
  const draft = JSON.parse(fs.readFileSync(path.join(d, MT.DRAFTS, `${b.draft}.json`), 'utf8'));
  assert.equal(draft.folder, b.folder); assert.equal(draft.branch, b.branch); assert.ok(draft.worktree);
  assert.ok(fs.readFileSync(path.join(d, MT.DIR, 'milestone-m1.md'), 'utf8').includes('own git worktree'));
  // the sub-agent commits on its branch; the owner merges once the result passed
  fs.writeFileSync(path.join(d, b.folder, 'src', 'shell.js'), '2\n');
  execFileSync('git', ['commit', '-qam', 'shell'], { cwd: path.join(d, b.folder), stdio: 'pipe' });
  let m = W.mergeMilestone(d, 'm1', { results: [] });
  assert.deepEqual(m.merged, []); assert.equal(m.skipped[0].why, 'no passed result');
  m = W.mergeMilestone(d, 'm1', { results: [{ name: b.draft, status: 'passed' }] });
  assert.deepEqual(m.merged, [b.branch]);
  assert.equal(fs.readFileSync(path.join(d, 'src', 'shell.js'), 'utf8'), '2\n');
  assert.equal(W.milestoneState(d, 'm1').drafts[0].status, 'merged');
  assert.deepEqual(W.pruneWorktrees(d, 'm1'), [b.folder]);
});

test('steps that share a file run in one branch per task; a conflict writes a resolver draft in the branch worktree', () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'tl-wb-'));
  const g = (a, cwd = d) => execFileSync('git', a, { cwd, stdio: 'pipe' }).toString().trim();
  g(['init', '-q', '-b', 'main']); g(['config', 'user.email', 't@t']); g(['config', 'user.name', 't']); g(['config', 'core.autocrlf', 'false']);
  fs.mkdirSync(path.join(d, 'src')); fs.writeFileSync(path.join(d, 'src', 'a.js'), 'base\n'); fs.mkdirSync(path.join(d, 'node_modules')); g(['add', '.']); g(['commit', '-qm', 'init']);
  const p = { title: 'P', milestones: [{ id: 'm1', name: 'One' }], tasks: [
    { id: 'T-1', name: 'Shared', feeds: 'm1', status: 'todo', subtasks: [
      { id: 's1', name: 'first', status: 'todo', prompt: 'x', files: ['src/a.js'] },
      { id: 's2', name: 'second', status: 'todo', prompt: 'y', files: ['src/a.js'] },
    ] },
    { id: 'T-2', name: 'Disjoint', feeds: 'm1', status: 'todo', subtasks: [
      { id: 's1', name: 'one', status: 'todo', prompt: 'x', files: ['src/b.js'] },
      { id: 's2', name: 'two', status: 'todo', prompt: 'y', files: ['src/c.js'] },
    ] },
  ] };
  const run = W.runMilestone(d, p, 'm1');
  const shared = run.merge.find(b => b.task === 'T-1');
  assert.ok(shared.perTask && shared.drafts.length === 2 && shared.branch === 'tl/T-1');
  assert.equal(run.merge.filter(b => b.task === 'T-2').length, 2, 'disjoint steps keep their own branches');
  const d1 = JSON.parse(fs.readFileSync(path.join(d, MT.DRAFTS, `${shared.drafts[0]}.json`), 'utf8'));
  assert.ok(d1.inOrder && d1.folder === shared.folder);
  assert.ok(fs.existsSync(path.join(d, shared.folder, 'node_modules')), 'packages are shared into the worktree');
  // the branch and main both change src/a.js: a conflict
  fs.writeFileSync(path.join(d, shared.folder, 'src', 'a.js'), 'branch\n'); g(['commit', '-qam', 'branch'], path.join(d, shared.folder));
  fs.writeFileSync(path.join(d, 'src', 'a.js'), 'main\n'); g(['commit', '-qam', 'main']);
  const m = W.mergeMilestone(d, 'm1', { results: shared.drafts.map(n => ({ name: n, status: 'passed' })) });
  assert.equal(m.stopped.branch, 'tl/T-1');
  assert.deepEqual(m.stopped.resolver.conflicts, ['src/a.js']);
  const r = JSON.parse(fs.readFileSync(path.join(d, m.stopped.resolver.file), 'utf8'));
  assert.ok(r.resolver && r.folder === shared.folder && r.task.includes('src/a.js'));
  assert.equal(fs.readFileSync(path.join(d, 'src', 'a.js'), 'utf8'), 'main\n', 'main is untouched');
});

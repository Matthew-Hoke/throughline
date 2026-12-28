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
  g(['init', '-q', '-b', 'main']); g(['config', 'user.email', 't@t']); g(['config', 'user.name', 't']);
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

'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const P = require('../core/plan');
const { repo, cleanup, mcpClient: client } = require('./helpers');

test('MCP server: handshake, tools, and a full Claude-style update', async t => {
  const dir = repo('mcp');
  const c = client(dir);
  t.after(() => { c.close(); cleanup(dir); });

  const init = await c.rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '0' } });
  assert.equal(init.result.protocolVersion, '2025-06-18');
  assert.equal(init.result.serverInfo.name, 'throughline');
  assert.ok(init.result.capabilities.tools);
  c.notify('notifications/initialized');

  const list = await c.rpc('tools/list', {});
  const names = list.result.tools.map(x => x.name);
  assert.deepEqual(names, ['throughline_read', 'throughline_working', 'throughline_log_change', 'throughline_set_task', 'throughline_add_task', 'throughline_read_task', 'throughline_plan_steps', 'throughline_next_step', 'throughline_set_step', 'throughline_run_milestone', 'throughline_task_history', 'throughline_set_status']);
  for (const tl of list.result.tools) assert.equal(tl.inputSchema.type, 'object');

  let r = await c.tool('throughline_read', {});
  assert.match(r.text, /No Throughline plan/);
  r = await c.tool('throughline_add_task', { cat: 'build', name: 'Wall jump', start: 2 });
  assert.equal(r.isError, true, 'no plan yet');

  P.init(dir, { title: 'MCP game' });
  r = await c.tool('throughline_add_task', { cat: 'build', name: 'Wall jump', start: 2, end: 3 });
  assert.equal(r.text, 'Added BUILD-1.');
  r = await c.tool('throughline_set_task', { id: 'BUILD-1', status: 'active', detail: 'Kick off walls.' });
  assert.equal(r.isError, false);
  r = await c.tool('throughline_set_task', { id: 'NOPE-1', status: 'done' });
  assert.equal(r.isError, true);

  fs.writeFileSync(path.join(dir, 'game.js'), 'function jump() {\n  return 1;\n}\nfunction wallJump() {\n  return 5;\n}\n');
  r = await c.tool('throughline_working', {});
  assert.match(r.text, /game\.js/);
  r = await c.tool('throughline_log_change', { title: 'Wall jump', what: 'Added wallJump().', why: 'Players asked for it.', complete: ['BUILD-1'], files: ['game.js'] });
  assert.match(r.text, /^Logged CH-1: Wall jump/);
  assert.match(r.text, /game\.js \+\d+ -\d+ \(L\d/);

  r = await c.tool('throughline_set_status', { today: 2, dayState: 'done', latest: 'Wall jump in.', waiting: ['Try it'] });
  assert.equal(r.isError, false);
  r = await c.tool('throughline_read', {});
  assert.match(r.text, /Day 2 of 14 · done · 1\/1 tasks done/);
  assert.match(r.text, /BUILD-1 \[done\]/);
  assert.match(r.text, /CH-1 .*Wall jump/);

  const plan = P.load(dir);
  assert.equal(plan.changes[0].by, 'claude');
  assert.equal(plan.tasks[0].detail, 'Kick off walls.');

  const bad = await c.rpc('nope/method', {});
  assert.equal(bad.error.code, -32601);
});

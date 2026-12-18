'use strict';
// Test scratch space lives inside the project (test/.tmp), never in the
// system temp folder.
const fs = require('fs');
const path = require('path');
const { execFileSync, spawn } = require('child_process');

const TMP = path.join(__dirname, '.tmp');
// Throughline's own folder is a git repo: stop git (in tests and in the code they run) from finding it
// above test/.tmp, so a scratch folder that is not a repo is seen as not a repo.
fs.mkdirSync(TMP, { recursive: true });
process.env.GIT_CEILING_DIRECTORIES = TMP;

// a new folder each call: the count keeps two calls with one name in the same millisecond apart, even when a
// Windows lock stopped the cleanup of the first
let made = 0;
function freshDir(name) {
  const d = path.join(TMP, `${name}-${process.pid}-${Date.now()}-${++made}`);
  fs.mkdirSync(d, { recursive: true });
  return d;
}

function git(cwd, ...args) {
  return execFileSync('git', ['-c', 'user.name=test', '-c', 'user.email=test@example.invalid', '-c', 'core.autocrlf=false', '-c', 'commit.gpgsign=false', ...args], { cwd, encoding: 'utf8' });
}

function repo(name) {
  const d = freshDir(name);
  git(d, 'init', '-q', '-b', 'main');
  fs.writeFileSync(path.join(d, 'game.js'), ['function jump() {', '  return 1;', '}', '', 'function land() {', '  return 2;', '}', ''].join('\n'));
  fs.writeFileSync(path.join(d, 'README.md'), '# demo\n');
  git(d, 'add', '-A');
  git(d, 'commit', '-q', '-m', 'first commit');
  return d;
}

function cleanup(d) { try { fs.rmSync(d, { recursive: true, force: true }); } catch { /* windows locks */ } }

// A client for the MCP server over stdio.
function client(root) {
  const child = spawn(process.execPath, [path.join(__dirname, '..', 'mcp', 'server.js'), '--root', root], { stdio: ['pipe', 'pipe', 'pipe'] });
  let buf = '';
  let seq = 0;
  const waiting = new Map();
  child.stdout.on('data', d => {
    buf += d;
    let nl;
    while ((nl = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, nl); buf = buf.slice(nl + 1);
      const msg = JSON.parse(line);
      if (waiting.has(msg.id)) { waiting.get(msg.id)(msg); waiting.delete(msg.id); }
    }
  });
  let stderr = '';
  child.stderr.on('data', d => { stderr += d; });
  // a crashed server fails the test at once instead of hanging it
  child.on('exit', code => { for (const [, reject] of failing) reject(new Error(`server exited ${code}: ${stderr}`)); });
  const failing = new Map();
  const rpc = (method, params) => new Promise((resolve, reject) => {
    const id = ++seq; waiting.set(id, resolve); failing.set(id, reject);
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
  });
  const notify = (method, params) => child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method, params }) + '\n');
  const tool = async (name, args) => {
    const r = await rpc('tools/call', { name, arguments: args });
    return { text: r.result.content[0].text, isError: !!r.result.isError };
  };
  return { rpc, notify, tool, close: () => child.stdin.end(), child };
}

module.exports = { TMP, freshDir, git, repo, cleanup, mcpClient: client };

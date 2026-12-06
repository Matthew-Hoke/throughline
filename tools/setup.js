#!/usr/bin/env node
'use strict';
// Installs or updates the Throughline extension in VS Code from this folder. Uses only Node and git.
//
//   npm run setup      build the extension package and install it in VS Code
//   npm run update     get the newest Throughline (git pull), then build and install it again
//
// Add --build-only to make dist/throughline-<version>.vsix without installing it.
// The desktop app needs `npm install` once (it downloads Electron); this script never runs it.

const fs = require('fs');
const path = require('path');
const { execFileSync, spawnSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const args = process.argv.slice(2);
const UPDATE = args.includes('--update');
const BUILD_ONLY = args.includes('--build-only');

const say = line => console.log(line);
function stop(line) { console.error(`\n${line}`); process.exit(1); }
const git = (...a) => execFileSync('git', a, { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();

// ------------------------------------------------------------------ update: newest code first
if (UPDATE) {
  try { git('rev-parse', '--git-dir'); } catch { stop('This folder is not a git clone, so there is nothing to pull. Clone it with:\n  git clone https://github.com/Matthew-Hoke/throughline.git'); }
  if (git('status', '--porcelain', '--untracked-files=no')) {
    stop('Files in this folder were changed by hand, so the update would mix them with the new code.\nSee them with `git status`; undo them with `git checkout -- .`, then run `npm run update` again.');
  }
  const before = git('rev-parse', 'HEAD');
  say('Getting the newest Throughline...');
  try { git('pull', '--ff-only', '--quiet'); } catch (e) { stop(`git pull failed:\n${String(e.stderr || e.message).trim()}`); }
  const after = git('rev-parse', 'HEAD');
  if (before === after) say('Already up to date.');
  else {
    const changed = git('diff', '--name-only', before, after).split('\n').filter(Boolean);
    say(`Updated: ${git('log', '--oneline', `${before}..${after}`).split('\n').length} new commit(s), ${changed.length} file(s).`);
    if (changed.some(f => f === 'package.json' || f === 'package-lock.json') && fs.existsSync(path.join(ROOT, 'node_modules'))) {
      say('The desktop app\'s dependencies changed: run `npm install` before `npm run app`.');
    }
  }
}

// ------------------------------------------------------------------ build the package
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
const vsix = path.join(ROOT, 'dist', `throughline-${pkg.version}.vsix`);
execFileSync(process.execPath, [path.join(ROOT, 'tools', 'make-vsix.js')], { cwd: ROOT, stdio: ['ignore', 'ignore', 'inherit'] });
if (!fs.existsSync(vsix)) stop(`The package was not made (${vsix}).`);
say(`Built ${path.relative(ROOT, vsix)} (version ${pkg.version}).`);

// ------------------------------------------------------------------ install it in VS Code
// The `code` command, or VS Code's usual install places when it is not on PATH
function findCode() {
  const win = process.platform === 'win32';
  try {
    const hits = execFileSync(win ? 'where' : 'which', ['code'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).split(/\r?\n/).map(s => s.trim()).filter(Boolean);
    const hit = win ? hits.find(h => /\.cmd$/i.test(h)) : hits[0];
    if (hit) return hit;
  } catch { /* not on PATH */ }
  const places = win
    ? [process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'Programs', 'Microsoft VS Code', 'bin', 'code.cmd'),
      process.env.ProgramFiles && path.join(process.env.ProgramFiles, 'Microsoft VS Code', 'bin', 'code.cmd')]
    : ['/Applications/Visual Studio Code.app/Contents/Resources/app/bin/code', '/usr/bin/code', '/usr/local/bin/code', '/snap/bin/code'];
  return places.find(p => p && fs.existsSync(p)) || null;
}

const manual = `In VS Code: open the Extensions view, click "..." at its top, choose "Install from VSIX..." and pick\n  ${vsix}`;
const code = findCode();
// a .cmd file runs through the Windows shell; the paths are quoted whole (they never hold a quote)
const command = code && `"${code}" --install-extension "${vsix}" --force`;

if (BUILD_ONLY) {
  say(code ? `To install it: ${command}` : `VS Code's command line was not found. ${manual}`);
  process.exit(0);
}
if (!code) {
  say(`\nVS Code's command line was not found, so install it by hand.\n${manual}`);
  process.exit(0);
}
say('Installing it in VS Code...');
const r = process.platform === 'win32'
  ? spawnSync(command, { shell: true, stdio: 'inherit' })
  : spawnSync(code, ['--install-extension', vsix, '--force'], { stdio: 'inherit' });
if (r.status !== 0) stop(`VS Code did not install it (exit ${r.status}). ${manual}`);
say('\nDone. In any VS Code window that is already open, run "Developer: Reload Window" (Ctrl+Shift+P) to load it.');
say('Then open a folder that has a .throughline/plan.json, and the board opens by itself.');

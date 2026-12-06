'use strict';
// Adds new files in results-hold/ to its MANIFEST.json. Add only: a file already listed keeps its recorded
// hash, so a changed or missing held file still fails `npm test`. It never removes an entry.
//
//   node tools/hold-manifest.js

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const DIR = path.join(__dirname, '..', 'results-hold');
const FILE = path.join(DIR, 'MANIFEST.json');
const SKIP = new Set(['MANIFEST.json', 'README.md']);

let manifest = { files: {} };
try { manifest = JSON.parse(fs.readFileSync(FILE, 'utf8')); } catch { /* first run */ }

const added = [];
for (const name of fs.readdirSync(DIR).sort()) {
  if (SKIP.has(name) || manifest.files[name]) continue;
  const full = path.join(DIR, name);
  if (!fs.statSync(full).isFile()) continue;
  manifest.files[name] = {
    sha256: crypto.createHash('sha256').update(fs.readFileSync(full)).digest('hex'),
    added: new Date().toISOString().slice(0, 10),
  };
  try { fs.chmodSync(full, 0o444); } catch { /* read-only is a second layer */ }
  added.push(name);
}
fs.writeFileSync(FILE, JSON.stringify(manifest, null, 1) + '\n');
console.log(added.length ? `Added to the hold: ${added.join(', ')}` : 'Nothing new to add.');

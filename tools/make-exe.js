// Makes dist/Throughline/Throughline.exe: Electron's own runtime renamed, with a stub app that loads this
// repo's app/main.js. Nothing is downloaded and the source is not copied, so edits to the repo show up on
// the next launch. Run: node tools/make-exe.js  (again after npm install updates Electron)
const fs = require('fs'), path = require('path');
const ROOT = path.join(__dirname, '..');
const SRC = path.join(ROOT, 'node_modules', 'electron', 'dist');
const OUT = path.join(ROOT, 'dist', 'Throughline');
if (!fs.existsSync(path.join(SRC, 'electron.exe'))) { console.error('No Electron runtime in node_modules; run npm install first.'); process.exit(1); }
try { fs.rmSync(OUT, { recursive: true, force: true }); } catch { /* a stale copy is overwritten below */ }
fs.cpSync(SRC, OUT, { recursive: true, filter: (p) => path.basename(p) !== 'default_app.asar' });
fs.copyFileSync(path.join(OUT, 'electron.exe'), path.join(OUT, 'Throughline.exe'));
try { fs.unlinkSync(path.join(OUT, 'electron.exe')); } catch { /* leftover copy is harmless */ }
const APP = path.join(OUT, 'resources', 'app');
fs.mkdirSync(APP, { recursive: true });
const version = require(path.join(ROOT, 'package.json')).version || '0.0.0';
fs.writeFileSync(path.join(APP, 'package.json'), JSON.stringify({ name: 'throughline', productName: 'Throughline', version, main: 'main.js' }, null, 2));
fs.writeFileSync(path.join(APP, 'main.js'), `// stub: the real app lives in the repo\nprocess.chdir(${JSON.stringify(ROOT)});\nrequire(${JSON.stringify(path.join(ROOT, 'app', 'main.js'))});\n`);
fs.copyFileSync(path.join(ROOT, 'app', 'icon.ico'), path.join(OUT, 'Throughline.ico'));
console.log('Made ' + path.join(OUT, 'Throughline.exe'));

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
// the blue T goes into the program itself, so the taskbar, Alt-Tab and Explorer all show it
const { spawnSync } = require('child_process');
const py = ['python', 'python3', 'py'].find(c => spawnSync(c, ['-c', 'import PIL'], { stdio: 'ignore' }).status === 0);
if (py) {
  const r = spawnSync(py, [path.join(__dirname, 'set-exe-icon.py'), path.join(OUT, 'Throughline.exe'), path.join(ROOT, 'app', 'icon.ico')], { stdio: 'inherit' });
  if (r.status !== 0) console.warn('Could not write the icon into the program (the shortcut still shows it).');
} else console.warn('Python with Pillow not found: the program keeps the Electron icon; the shortcut still shows the blue T.');
console.log('Made ' + path.join(OUT, 'Throughline.exe'));

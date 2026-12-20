'use strict';
// Draws the logos into the picture files that can't be SVGs:
//   vscode/icon.svg -> vscode/icon.png  256 px, the extension's icon in VS Code's Extensions view
//                      (since 0.16.2 the Throughline x mtos mark on mtos's black tile: concept D's
//                      shapes at D's size, the ">" prompt running into the flat top line of a blue T,
//                      the T standing on mtos's orange cursor line, which curves up into the stem and runs off the edge)
//   app/icon.svg    -> app/icon.png 256 px, and app/icon.ico (16 to 256 px), the desktop app's window
//                      and taskbar icon (the Bent T on its lime tile)
// Run from the project folder after changing either SVG:
//   node_modules\.bin\electron tools/make-icons.js
const { app, BrowserWindow } = require('electron');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const ICO_SIZES = [16, 20, 24, 32, 40, 48, 64, 128, 256];

// Draws the SVG at one size and returns the PNG's bytes.
async function draw(win, svg, size) {
  const png = await win.webContents.executeJavaScript(`new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = ${size};
      const g = canvas.getContext('2d');
      g.imageSmoothingQuality = 'high';
      g.drawImage(img, 0, 0, ${size}, ${size});
      resolve(canvas.toDataURL('image/png'));
    };
    img.onerror = () => reject(new Error('could not draw icon.svg'));
    img.src = 'data:image/svg+xml;base64,${svg.toString('base64')}';
  })`);
  return Buffer.from(png.split(',')[1], 'base64');
}

// An .ico file is a small table of contents followed by the images; Windows (Vista and later)
// accepts PNG images inside it at every size.
function ico(images) {
  const header = Buffer.alloc(6 + 16 * images.length);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(images.length, 4);
  let offset = header.length;
  images.forEach(({ size, png }, i) => {
    const e = 6 + 16 * i;
    header.writeUInt8(size >= 256 ? 0 : size, e);
    header.writeUInt8(size >= 256 ? 0 : size, e + 1);
    header.writeUInt16LE(1, e + 4);
    header.writeUInt16LE(32, e + 6);
    header.writeUInt32LE(png.length, e + 8);
    header.writeUInt32LE(offset, e + 12);
    offset += png.length;
  });
  return Buffer.concat([header, ...images.map(i => i.png)]);
}

app.whenReady().then(async () => {
  const win = new BrowserWindow({ show: false, webPreferences: { sandbox: true, contextIsolation: true } });
  await win.loadURL('data:text/html,<meta charset="utf-8">');
  const extension = fs.readFileSync(path.join(ROOT, 'vscode', 'icon.svg'));
  fs.writeFileSync(path.join(ROOT, 'vscode', 'icon.png'), await draw(win, extension, 256));
  const svg = fs.readFileSync(path.join(ROOT, 'app', 'icon.svg'));
  const images = [];
  for (const size of ICO_SIZES) images.push({ size, png: await draw(win, svg, size) });
  const big = images.find(i => i.size === 256).png;
  fs.writeFileSync(path.join(ROOT, 'app', 'icon.png'), big);
  fs.writeFileSync(path.join(ROOT, 'app', 'icon.ico'), ico(images));
  console.log(`wrote vscode/icon.png, app/icon.png and app/icon.ico (${ICO_SIZES.join(', ')} px)`);
  app.quit();
});

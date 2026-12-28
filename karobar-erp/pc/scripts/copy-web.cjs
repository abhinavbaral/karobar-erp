// Copies the built screens (../web/dist) into this folder's dist/, which Electron loads and the installer packs.
const fs = require('fs');
const path = require('path');
const from = path.join(__dirname, '..', '..', 'web', 'dist');
const to = path.join(__dirname, '..', 'dist');
if (!fs.existsSync(path.join(from, 'index.html'))) { console.error('No web build found. Run "npm run build" in ../web first.'); process.exit(1); }
fs.rmSync(to, { recursive: true, force: true });
fs.cpSync(from, to, { recursive: true });
console.log('Copied the screens from web/dist into pc/dist');

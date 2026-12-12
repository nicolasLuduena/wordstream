// Copies the web app into www/ for the iOS build and adds Capacitor's runtime + plugins.
// The web version (index.html at the repo root) stays free of native code.
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';

const out = 'www';
rmSync(out, { recursive: true, force: true });
mkdirSync(`${out}/vendor`, { recursive: true });
for (const p of ['index.html', 'styles.css', 'src', 'icons', 'vendor/jszip.min.js']) cpSync(p, `${out}/${p}`, { recursive: true });

const runtime = {
  'capacitor.js': 'node_modules/@capacitor/core/dist/capacitor.js',
  'capacitor-app.js': 'node_modules/@capacitor/app/dist/plugin.js',
  'capacitor-haptics.js': 'node_modules/@capacitor/haptics/dist/plugin.js',
};
for (const [name, src] of Object.entries(runtime)) cpSync(src, `${out}/vendor/${name}`);

let html = readFileSync(`${out}/index.html`, 'utf8');
const tags = Object.keys(runtime).map((n) => `  <script src="vendor/${n}"></script>`).join('\n');
const marker = '<script type="module" src="src/app.js"></script>';
if (!html.includes(marker)) throw new Error('app.js script tag not found in index.html');
html = html
  .replace(/\s*<link rel="manifest"[^>]*>/, '') // no web-app manifest or service worker inside the native app
  .replace(marker, `${tags.trimStart()}\n  ${marker}`);
writeFileSync(`${out}/index.html`, html);
console.log('Built www/ for iOS');

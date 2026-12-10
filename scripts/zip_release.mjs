// Zips dist/ (index.html at the zip root) into release/ for the CrazyGames HTML5 upload.
import { execSync } from 'child_process';
import { mkdirSync, rmSync, statSync, readdirSync } from 'fs';
import { join } from 'path';
const pkg = JSON.parse((await import('fs')).readFileSync('package.json', 'utf8'));
mkdirSync('release', { recursive: true });
const out = join('release', `chroma-frontier-web-v${pkg.version}.zip`);
rmSync(out, { force: true });
execSync(`cd dist && zip -X -r -9 ../${out} . -x '.*'`, { stdio: 'inherit' });
let total = 0, files = 0;
const walk = d => readdirSync(d, { withFileTypes: true }).forEach(e => { const p = join(d, e.name); if (e.isDirectory()) walk(p); else { total += statSync(p).size; files++; } });
walk('dist');
console.log(`dist: ${files} files, ${(total / 1024).toFixed(1)} KB; zip: ${(statSync(out).size / 1024).toFixed(1)} KB -> ${out}`);

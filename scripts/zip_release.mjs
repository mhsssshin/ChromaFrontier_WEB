// Zips dist/ (index.html at the zip root) into release/ for the CrazyGames HTML5 upload.
// v1.2: uses python's zipfile instead of the `zip` CLI (not installed in this sandbox).
import { mkdirSync, rmSync, statSync, readdirSync, readFileSync } from 'fs';
import { execFileSync } from 'child_process';
import { join } from 'path';
import { findPython } from './py.mjs';
const pkg = JSON.parse(readFileSync('package.json', 'utf8'));
mkdirSync('release', { recursive: true });
const out = join('release', `chroma-frontier-web-v${pkg.version}.zip`);
rmSync(out, { force: true });
execFileSync(findPython(), ['-c', `
import os, sys, zipfile
out = sys.argv[1]
with zipfile.ZipFile(out, 'w', zipfile.ZIP_DEFLATED, compresslevel=9) as z:
    for root, dirs, files in os.walk('dist'):
        dirs.sort(); files.sort()
        for f in files:
            if f.startswith('.'): continue
            p = os.path.join(root, f)
            z.write(p, os.path.relpath(p, 'dist'))
`, out], { stdio: 'inherit' });
let total = 0, files = 0;
const walk = d => readdirSync(d, { withFileTypes: true }).forEach(e => { const p = join(d, e.name); if (e.isDirectory()) walk(p); else { total += statSync(p).size; files++; } });
walk('dist');
console.log(`dist: ${files} files, ${(total / 1024).toFixed(1)} KB; zip: ${(statSync(out).size / 1024).toFixed(1)} KB -> ${out}`);

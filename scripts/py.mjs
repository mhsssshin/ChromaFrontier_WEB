// Runs a Python script with the first interpreter that actually works (python3 / python / py).
// v1.3: on Windows `python3` is often the Microsoft Store stub, so `npm run font` / `npm run build` failed there.
import { spawnSync } from 'child_process';
export function findPython() {
  for (const cmd of ['python3', 'python', 'py']) {
    const r = spawnSync(cmd, ['-c', 'import sys; print(sys.version_info[0])'], { encoding: 'utf8' });
    if (r.status === 0 && r.stdout.trim() === '3') return cmd;
  }
  throw new Error('Python 3 not found (tried python3, python, py)');
}
if (process.argv[1] && process.argv[1].endsWith('py.mjs') && process.argv.length > 2) {
  const r = spawnSync(findPython(), process.argv.slice(2), { stdio: 'inherit' });
  process.exit(r.status ?? 1);
}

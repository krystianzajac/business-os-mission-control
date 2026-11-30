// Temporary folders for tests and the layout check: all in one folder per process, removed when the process ends.
import { mkdtempSync as make, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';

let root;
export function mkdtempSync(prefix) {
  if (!root) { root = make(join(tmpdir(), 'mc-run-')); const gone = () => rmSync(root, { recursive: true, force: true }); process.on('exit', gone); for (const s of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(s, () => process.exit(1)); }
  return make(join(root, basename(prefix)));
}

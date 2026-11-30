import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const here = new URL('.', import.meta.url).pathname;
test('the whole suite leaves nothing in the temporary folder', (t) => {
  const d = mkdtempSync(join(tmpdir(), 'proof-')); t.after(() => rmSync(d, { recursive: true, force: true }));
  const env = { ...process.env, TMPDIR: d, NODE_DISABLE_COMPILE_CACHE: '1' }; delete env.NODE_TEST_CONTEXT;
  const r = spawnSync('node', ['--test', ...readdirSync(here).filter((f) => f.endsWith('.test.mjs') && f !== 'temp.test.mjs').map((f) => join(here, f))], { env, encoding: 'utf8', maxBuffer: 1e8 });
  assert.match(r.stdout, /(pass|# pass) [1-9]/); assert.deepEqual(readdirSync(d), []);
});

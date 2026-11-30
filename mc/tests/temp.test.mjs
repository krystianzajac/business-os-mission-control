import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { mkdtempSync } from '../tools/temp.mjs';

const here = new URL('.', import.meta.url).pathname; const TOOL = new URL('../tools/temp.mjs', import.meta.url).href;
const env = (t) => { const e = { ...process.env, TMPDIR: t, NODE_DISABLE_COMPILE_CACHE: '1' }; delete e.NODE_TEST_CONTEXT; return e; };
const fresh = () => mkdtempSync(join(tmpdir(), 'proof-'));
const others = readdirSync(here).filter((f) => f.endsWith('.test.mjs') && f !== 'temp.test.mjs').map((f) => join(here, f));

test('the whole suite leaves nothing in the temporary folder', () => {
  const t = fresh(); const r = spawnSync('node', ['--test', ...others], { env: env(t), encoding: 'utf8', maxBuffer: 1e8 });
  assert.match(r.stdout, /(pass|# pass) [1-9]/); assert.deepEqual(readdirSync(t), []);
});
const script = (body) => { const f = join(fresh(), 'x.test.mjs'); writeFileSync(f, `import { mkdtempSync } from ${JSON.stringify(TOOL)}; import { readdirSync, writeFileSync } from 'node:fs'; import { tmpdir } from 'node:os'; import { join } from 'node:path';\nconst d = mkdtempSync(join(tmpdir(), 'a-')); mkdtempSync(join(tmpdir(), 'b-')); writeFileSync(join(d, 'f'), 'x'); console.log('MADE', readdirSync(tmpdir()).length);\n${body}`); return f; };
test('a failing test, a crash and an early exit leave nothing either', () => {
  for (const body of ["import test from 'node:test'; test('x', () => { throw new Error('no'); });", "throw new Error('crash');", "setTimeout(() => { throw new Error('late'); }, 5);", "Promise.reject(new Error('rejected'));", 'process.exit(3);', 'process.exitCode = 4;']) {
    const t = fresh(); const r = spawnSync('node', [script(body)], { env: env(t), encoding: 'utf8' }); assert.notEqual(r.status, 0, body); assert.match(r.stdout, /MADE 1\b/, body); assert.deepEqual(readdirSync(t), [], body);
  }
});
// Declared limit: a suite that is interrupted, or killed outright, may leave the folder of each test file that was in flight,
// at most one per process. A file busy in synchronous work is ended before its handler can run, and nothing cleans up later.
const started = (t, args, o) => { const p = spawn('node', args, { stdio: ['ignore', 'pipe', 'ignore'], ...o }); t.after(() => p.kill('SIGKILL')); return p; };
const within = (promise, ms, what) => { let timer; return Promise.race([promise, new Promise((_, no) => { timer = setTimeout(() => no(new Error(`${what}: not within ${ms} ms`)), ms); })]).finally(() => clearTimeout(timer)); };
for (const s of ['SIGTERM', 'SIGINT', 'SIGHUP']) test(`an idle file stopped by ${s} leaves nothing`, { timeout: 20000 }, async (t) => {
  const d = fresh(); const p = started(t, [script('setInterval(() => {}, 1000);')], { env: env(d) }); await within(once(p.stdout, 'data'), 8000, 'start'); assert.equal(readdirSync(d).length, 1);
  p.kill(s); const [code, by] = await within(once(p, 'exit'), 8000, 'stop'); assert.ok(code !== 0 || by); assert.deepEqual(readdirSync(d), []);
});
for (const s of ['SIGTERM', 'SIGINT', 'SIGHUP']) test(`the layout check stopped by ${s} ends promptly, fails, leaves nothing and no browser`, { timeout: 20000 }, async (t) => {
  const d = fresh(); const b = join(fresh(), 'browser'); const pid = join(fresh(), 'pid'); writeFileSync(b, `#!/bin/sh\necho $$ > ${pid}\nexec sleep 60\n`, { mode: 0o755 });
  const p = started(t, [join(here, '../tools/layout-check.mjs')], { env: { ...env(d), MC_BROWSER: b } }); p.stdout.resume();
  const running = async () => { while (!existsSync(pid) || !readFileSync(pid, 'utf8').trim()) await new Promise((r) => setTimeout(r, 50)); return +readFileSync(pid, 'utf8'); };
  const child = await within(running(), 8000, 'browser'); t.after(() => { try { process.kill(child, 'SIGKILL'); } catch { /* already gone */ } });
  const at = Date.now(); p.kill(s); const [code] = await within(once(p, 'exit'), 5000, 'stop'); assert.ok(code > 0, `exit ${code}`); assert.ok(Date.now() - at < 3000); assert.deepEqual(readdirSync(d), []);
  const gone = async () => { for (;;) { try { process.kill(child, 0); } catch { return; } await new Promise((r) => setTimeout(r, 50)); } }; await within(gone(), 3000, 'browser end');
});
test('the layout check still fails when the browser fails', () => { const b = join(fresh(), 'browser'); writeFileSync(b, '#!/bin/sh\nexit 1\n', { mode: 0o755 }); const d = fresh(); const r = spawnSync('node', [join(here, '../tools/layout-check.mjs')], { env: { ...env(d), MC_BROWSER: b }, encoding: 'utf8', timeout: 15000 }); assert.notEqual(r.status, 0); assert.ok(r.status !== null); assert.deepEqual(readdirSync(d), []); });

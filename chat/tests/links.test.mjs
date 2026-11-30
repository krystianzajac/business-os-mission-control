// A tool that is reached through a symbolic link does its work: doing nothing would end as a success.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const TOOLS = fileURLToPath(new URL('../tools', import.meta.url)); const ROOT = fileURLToPath(new URL('..', import.meta.url));
const go = (f, args, flags = []) => { const r = spawnSync(process.execPath, [...flags, f, ...args], { encoding: 'utf8', env: { PATH: process.env.PATH }, stdio: ['ignore', 'pipe', 'pipe'] }); return { status: r.status, out: r.stdout, err: r.stderr }; };
const CASES = { 'settings.mjs': [['/dev/null', 'x'], 1, /^NOT READY/], 'stopped.mjs': [[], 2, /is not set/], 'new-agent-key.mjs': [['nothing'], 2, /usage/] };
for (const [name, [args, status, says]] of Object.entries(CASES)) test(`${name} through a link does the same as directly, and never silently succeeds`, (t) => {
  const d = mkdtempSync(join(tmpdir(), 'chat-links-')); t.after(() => rmSync(d, { recursive: true, force: true })); mkdirSync(join(d, 'a b%20c'));
  symlinkSync(join(TOOLS, name), join(d, name)); symlinkSync(join(TOOLS, name), join(d, 'a b%20c', name)); symlinkSync(TOOLS, join(d, 'tools')); symlinkSync(ROOT, join(d, 'chat')); symlinkSync(join(d, name), join(d, 'twice.mjs'));
  const direct = go(join(TOOLS, name), args); assert.equal(direct.status, status, direct.err); assert.match(direct.out + direct.err, says);
  for (const f of [join(d, name), join(d, 'a b%20c', name), join(d, 'tools', name), join(d, 'chat', 'tools', name), join(d, 'twice.mjs')]) assert.deepEqual(go(f, args), direct, f);
});
// With these, node takes the link's own name for the file, so its imports may not be found: an error, never a success.
const FLAGS = [['--preserve-symlinks-main'], ['--preserve-symlinks'], ['--preserve-symlinks', '--preserve-symlinks-main']];
for (const [name, [args, status, says]] of Object.entries(CASES)) test(`${name} never ends well having done nothing, also when node keeps the link's name`, (t) => {
  const d = mkdtempSync(join(tmpdir(), 'chat-links-')); t.after(() => rmSync(d, { recursive: true, force: true })); symlinkSync(join(TOOLS, name), join(d, name)); symlinkSync(TOOLS, join(d, 'tools')); symlinkSync(ROOT, join(d, 'chat')); symlinkSync(join(d, name), join(d, 'twice.mjs'));
  for (const flags of FLAGS) for (const f of [join(TOOLS, name), join(d, name), join(d, 'tools', name), join(d, 'chat', 'tools', name), join(d, 'twice.mjs')]) { const r = go(f, args, flags); assert.notEqual(r.status, 0, `${flags} ${f}`); assert.match(r.out + r.err, /\S/); }
  for (const flags of FLAGS) for (const f of [join(TOOLS, name), join(d, 'chat', 'tools', name)]) { const r = go(f, args, flags); assert.equal(r.status, status, `${flags} ${f} ${r.err}`); assert.match(r.out + r.err, says); }
});
test('imported, they do nothing by themselves', async () => { for (const name of Object.keys(CASES)) for (const flags of [[], ...FLAGS]) { const r = spawnSync(process.execPath, [...flags, '--input-type=module', '-e', `await import(${JSON.stringify(new URL(`../tools/${name}`, import.meta.url).href)}); console.log('only imported')`], { encoding: 'utf8', env: { PATH: process.env.PATH } }); assert.deepEqual([r.status, r.stdout, r.stderr], [0, 'only imported\n', ''], name); } });
test('loaded by what is no file (standard input, node -e), whatever its first argument: the caller goes on', () => { for (const name of Object.keys(CASES)) { const code = `await import(${JSON.stringify(new URL(`../tools/${name}`, import.meta.url).href)}); console.log('caller goes on')`; for (const args of [['-e', code], ['-e', code, 'x'], ['-e', code, '-'], ['-e', code, '/no/such/file'], ['-e', code, ''], [], ['-'], ['-', 'x'], ['-', '-']]) { const r = spawnSync(process.execPath, ['--input-type=module', ...args], { encoding: 'utf8', env: { PATH: process.env.PATH }, input: args[0] === '-e' ? '' : code }); assert.deepEqual([r.status, r.stdout, r.stderr], [0, 'caller goes on\n', ''], `${name} ${JSON.stringify(args.filter((x) => x !== code))}`); } } });
test('every tool here that asks whether it is the main program asks the one function that does it right', () => { for (const f of readdirSync(TOOLS).filter((x) => x.endsWith('.mjs') && x !== 'main.mjs')) for (const l of readFileSync(join(TOOLS, f), 'utf8').split('\n').filter((x) => /^if \((?:process\.argv\[1\]|isMain)/.test(x))) assert.equal(l, 'if (isMain(import.meta.url)) {', f); assert.match(readFileSync(join(TOOLS, 'main.mjs'), 'utf8'), /realpathSync\(fileURLToPath\(url\)\) === realpathSync\(process\.argv\[1\]\)/); });

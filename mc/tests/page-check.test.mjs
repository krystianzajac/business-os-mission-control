// The browser check is never a pass when it did not run.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { mkdtempSync } from '../tools/temp.mjs';
const FILE = new URL('../tools/page-check.mjs', import.meta.url); const d = mkdtempSync(join(tmpdir(), 'mcpc-')); const put = (n, s, mode = 0o644) => { const f = join(d, n); writeFileSync(f, s, { mode }); return f; };
const run = (env, ...args) => { const { PLAYWRIGHT, AXE, CHROME, ...rest } = process.env; return spawnSync('node', [FILE.pathname, ...args], { env: { ...rest, TMPDIR: d, ...env }, encoding: 'utf8', timeout: 30000 }); };
const playwright = put('pw.cjs', 'module.exports = { chromium: { launch: async () => { throw new Error("no browser here"); } } };'); const axe = put('axe.js', 'window.axe = {};'); const chrome = put('chrome', '#!/bin/sh\nexit 1\n', 0o755); const all = { PLAYWRIGHT: playwright, AXE: axe, CHROME: chrome };
test('without any one of the three settings, or with one that is not there, it says not run and fails', () => { const none = []; for (const k of Object.keys(all)) none.push({ ...all, [k]: undefined }, { ...all, [k]: '' }, { ...all, [k]: join(d, 'gone') }); for (const env of [{}, ...none]) { const r = run(Object.fromEntries(Object.entries(env).filter(([, v]) => v !== undefined))); assert.equal(r.status, 1, JSON.stringify(env)); assert.match(r.stderr, /^page check not run: set (PLAYWRIGHT|AXE|CHROME) to a path that is there/); assert.doesNotMatch(r.stdout, /passed/); } });
test('a setting that is there but is not what it should be: not run', () => { for (const [env, why] of [[{ PLAYWRIGHT: put('bad.cjs', 'throw new Error("x")') }, /could not be loaded/], [{ PLAYWRIGHT: put('other.cjs', 'module.exports = {};') }, /is not Playwright/], [{ AXE: put('empty.js', '') }, /is not axe-core/], [{}, /CHROME did not start/]]) { const r = run({ ...all, ...env }); assert.equal(r.status, 1, String(why)); assert.match(r.stderr, why); assert.match(r.stderr, /page check not run/); assert.doesNotMatch(r.stdout, /passed/); } });
test('a part that does not exist: not run', () => { for (const part of ['x', '', 'states,x', 'constructor']) { const r = run(all, '-', part || ' '); assert.equal(r.status, 1, part); assert.match(r.stderr, /not run: no part is called/); } });
test('it names no path of any machine, and loads nothing from anywhere else', () => { const s = readFileSync(FILE, 'utf8'); assert.doesNotMatch(s, /\/Users\/|\/home\/|\/private\/|process\.env\.HOME|https?:\/\/(?!127\.0\.0\.1|x\b)/); });

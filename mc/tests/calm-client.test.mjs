import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { mkdtempSync } from '../tools/temp.mjs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { calmClient } from '../tools/calm-client.mjs';
import { buildModel } from '../tools/model.mjs';
import { build } from '../tools/build.mjs';

const T = Date.parse('2026-01-10T12:00:00Z');
function run(now, limit = 30) {
  const say = { hidden: true }; const wait = { hidden: false }; const on = {}; let every; const env = { now: () => env.t, t: now, builtAt: '2026-01-10T12:00:00Z', limitMinutes: limit, all: (s) => (s === '.calm' ? [say] : [wait]), on: (t, f) => { on[t] = f; }, setInterval: (f) => { every = f; } };
  calmClient(env); return { say, wait, on, env, every: () => every() };
}
test('a calm line shows only while its sources are within the age limit in the reader\'s browser', () => {
  for (const [t, shown] of [[T, true], [T + 30 * 60e3, true], [T + 30 * 60e3 + 1, false], [T + 864e5, false], [T - 60e3, true], [T - 60e3 - 1, false], [NaN, false]]) { const r = run(t); assert.equal(r.say.hidden, !shown, String(t - T)); assert.equal(r.wait.hidden, shown); }
  for (const limit of [NaN, null, 0, -1]) assert.equal(run(T, limit).say.hidden, true);
});
test('a page left open stops being calm, by itself and when it is looked at again', () => {
  const a = run(T); a.env.t = T + 31 * 60e3; a.every(); assert.equal(a.say.hidden, true); assert.equal(a.wait.hidden, false);
  for (const ev of ['visibilitychange', 'pageshow', 'focus']) { const b = run(T); b.env.t = T + 31 * 60e3; b.on[ev](); assert.equal(b.say.hidden, true, ev); }
});
test('the page ships every calm line hidden, measured from its oldest source, with this function', () => {
  const fx = (f) => JSON.parse(readFileSync(new URL(`../${f}`, import.meta.url), 'utf8')); const at = '2026-01-10T11:58:00Z'; const oldest = '2026-01-10T11:40:00Z';
  const snap = { observed_at: at, repos: [{ name: 'r', issues: [], comments: [], closed: [], merged: [] }] }; const out = mkdtempSync(join(tmpdir(), 'mccc-'));
  build(Object.assign(buildModel(snap, fx('kpis/functions.example.json'), fx('fixtures/directory.json'), '2026-01-10T12:00:00Z'), { commitments: { from: at, to: '2026-01-24T12:00:00Z', items: [], ready_open: [], exceptions: [] }, asks: { generated_at: oldest, asks: [] } }), out);
  const h = readFileSync(join(out, 'index.html'), 'utf8');
  const lines = [...h.matchAll(/<(?:p|span) class="calm ([^>]*)>/g)].map((m) => m[1]); assert.ok(lines.length >= 3); for (const l of lines) assert.match(l, / hidden/);
  assert.equal((h.match(/class="calmwait/g) || []).length, lines.length); assert.match(h, /Not confirmed as current/);
  assert.ok(h.includes(calmClient.toString())); assert.match(h, new RegExp(`builtAt:"${oldest}"`)); assert.match(h, /\[hidden\]\{display:none!important\}/);
});

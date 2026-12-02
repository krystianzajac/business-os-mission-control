import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { mkdtempSync } from '../tools/temp.mjs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { calmClient } from '../tools/calm-client.mjs';
import { files } from './pages.mjs';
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
test('the pages ship every claim hidden, each measured from the oldest source of its own part, with this function', () => {
  const fx = (f) => JSON.parse(readFileSync(new URL(`../${f}`, import.meta.url), 'utf8')); const at = '2026-01-10T11:58:00Z'; const oldest = '2026-01-10T11:40:00Z'; const road = '2026-01-10T11:35:00Z';
  const make = (o = {}) => files(Object.assign(buildModel({ observed_at: at, repos: [{ name: 'r', issues: [], comments: [], closed: [], merged: [] }] }, fx('kpis/functions.example.json'), fx('fixtures/directory.json'), '2026-01-10T12:00:00Z'), { functions: [], commitments: { from: at, to: '2026-01-24T12:00:00Z', items: [], ready_open: [], exceptions: [] }, asks: { generated_at: oldest, answers_read_at: at, asks: [] }, roadmap: { generated_at: road, views: {}, exceptions: [] }, ...o }));
  const f = make(); for (const page of ['index.html', 'records.html']) { const h = f[page]; const say = [...h.matchAll(/<\w+ class="[^"]*\bcalm(?!wait)\b[^>]*>/g)].map((x) => x[0]); assert.ok(say.length, page); for (const t of say) assert.match(t, / hidden>$/, t); for (const t of h.matchAll(/<\w+ class="[^"]*\bcalmwait\b[^>]*>/g)) assert.doesNotMatch(t[0], / hidden/); }
  const i = f['index.html']; assert.equal((i.match(/<a class="row[^"]* calm"/g) || []).length, 3); assert.equal((i.match(/<a class="row[^"]* calmwait"/g) || []).length, 3);
  const body = /<body[^>]*>/.exec(i)[0]; assert.match(body, new RegExp(`data-waiting="${oldest}"`)); assert.match(body, new RegExp(`data-problems="${road}"`)); assert.match(body, new RegExp(`data-roadmap="${road}"`)); assert.match(body, /data-limit="30"/);
  // Every claim stands in a part that is measured.
  for (const x of i.matchAll(/\bcalm(?!wait)\b/g)) { const before = i.slice(0, x.index); const src = before.lastIndexOf('data-src="'); assert.ok(src > 0 && ['waiting', 'problems', 'roadmap'].includes(before.slice(src + 10).split('"')[0])); }
  for (const t of [{ asks: { generated_at: oldest, asks: [] } }, { commitments: null }]) assert.match(/<body[^>]*>/.exec(make(t)['index.html'])[0], /data-waiting=""/);
  assert.ok(f['mc.js'].includes(calmClient.toString())); assert.match(f['mc.js'], /builtAt:document\.body\.dataset\[k\]/); assert.match(f['mc.js'], /\[data-src="'\+k\+'"\] /);
  assert.match(readFileSync(new URL('../../chat/lib/look.css', import.meta.url), 'utf8'), /\[hidden\] \{ display: none !important; \}/);
});

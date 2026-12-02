import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { mkdtempSync } from '../tools/temp.mjs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildModel } from '../tools/model.mjs';
import { build } from '../tools/build.mjs';

const NOW = '2026-01-10T12:00:00Z';
const fx = (f) => JSON.parse(readFileSync(new URL(`../${f}`, import.meta.url), 'utf8'));
const pages = (change = () => {}) => {
  const m = buildModel(fx('fixtures/snapshot.json'), fx('kpis/functions.example.json'), fx('fixtures/directory.json'), NOW); change(m);
  const out = mkdtempSync(join(tmpdir(), 'mca11-')); build(m, out);
  return Object.fromEntries(readdirSync(out, { recursive: true }).filter((f) => String(f).endsWith('.html')).map((f) => [f, readFileSync(join(out, f), 'utf8')]));
};
const ask = (o) => ({ n: 1, id: 'RR-CMT-001', kind: 'decision', question: 'Q', why: 'W', recommendation: 'Yes, do it', options: ['Yes', 'No'], due_at: '2026-01-12T17:00:00Z', ...o });
const card = (o) => pages((m) => { m.asks = [ask(o)]; })['index.html'];
const primary = (h) => [...h.matchAll(/class="btn pri" data-answer="([^"]*)"/g)].map((x) => x[1]);

test('a main button appears only where the record names one, and never on a task', () => {
  assert.deepEqual(primary(card({})), [], 'never guessed from the recommendation');
  assert.deepEqual(primary(card({ primary: 'Yes' })), ['Yes']);
  for (const p of ['yes', 'Maybe', '', null, 5, ['Yes'], 'Discuss']) assert.deepEqual(primary(card({ primary: p })), [], String(p));
  assert.deepEqual(primary(card({ kind: 'task', primary: 'Yes' })), []);
});
test('a task says Suggested, a decision says Recommended', () => {
  assert.match(card({}), /Recommended: <b>/); assert.doesNotMatch(card({}), /Suggested:/);
  const t = card({ kind: 'task' }); assert.match(t, /Suggested: <b>/); assert.doesNotMatch(t, /Recommended:/);
});
test('unmeasured is stated in muted words, never in the weight of a measured value', () => {
  for (const h of Object.values(pages())) { assert.doesNotMatch(h, />Not connected</);  }
  assert.match(pages()['records.html'].slice(pages()['records.html'].indexOf('id="area-finance"')), /Not set up yet/);
});
test('status is in words, and there is no coloured dot', () => {
  const h = pages((m) => { m.functions[0].kpis = ['ok', 'attention', 'info', 'not_connected', 'unknown'].map((status, n) => ({ id: `k${n}`, name: `K${n}.`, value: n, status, source: 'x' })); m.functions[0].attention = 1; });
  for (const [n, w] of [[0, 'On target'], [1, 'Needs attention'], [2, 'Tracking'], [3, 'Not set up yet'], [4, 'Unknown']]) assert.match(h['records.html'], new RegExp(`K${n}\\.</td>(?:(?!</tr>)[\\s\\S])*data-label="Status">${w}<`));
  for (const x of [h['index.html'], h['records.html']]) assert.doesNotMatch(x, /class="dot/);
});
test('structure: one h1, a skip link to real content, column scopes, visible focus, recorded answers announced, nothing faded', () => {
  const all = pages((m) => { m.asks = [ask({ closes: ['Yes'], answered: { answer: 'Yes', at: NOW } })]; m.schedule = new Map([['RR-CMT-001', { kind: 'one_off' }]]); }); const look = readFileSync(new URL('../../chat/lib/look.css', import.meta.url), 'utf8');
  for (const [f, h] of Object.entries(all)) {
    assert.equal((h.match(/<h1\b/g) || []).length, 1, f); assert.equal((h.match(/<main\b/g) || []).length, 1, f); for (const th of h.matchAll(/<th\b[^>]*>/g)) assert.match(th[0], /scope="col"/);
    assert.match(h, /<a class="skip" href="#(\w+)"/, f); const to = /<a class="skip" href="#(\w+)"/.exec(h)[1]; assert.ok(h.includes(`id="${to}"`), f); assert.ok(h.indexOf('class="skip"') < h.indexOf('<main'), f);
    if (f === 'index.html') assert.match(h, /<p class="st" role="status">Saved:/);
  }
  assert.match(look, /:focus-visible \{ outline: 3px/); assert.doesNotMatch(readFileSync(new URL('../tools/mc.css', import.meta.url), 'utf8'), /\.done[^{]*\{[^}]*opacity/);
});

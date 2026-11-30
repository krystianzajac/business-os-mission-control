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
const primary = (h) => [...h.matchAll(/data-answer="([^"]*)" class="pri"/g)].map((x) => x[1]);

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
  for (const h of Object.values(pages())) { assert.doesNotMatch(h, />Not connected</); for (const m of h.matchAll(/<(span|td) class="([^"]*)"[^>]*>Not set up yet</g)) assert.match(m[2], /\bunset\b/); }
  assert.match(pages()[join('f', 'finance', 'index.html')], /Not set up yet/);
});
test('status is in words, not only in a coloured dot', () => {
  const h = pages((m) => { m.functions[0].kpis = ['ok', 'attention', 'info', 'not_connected', 'unknown'].map((status, n) => ({ id: `k${n}`, name: `K${n}.`, value: n, status, source: 'x' })); m.functions[0].attention = 1; });
  const t = h[join('f', 'executive', 'index.html')];
  for (const [n, w] of [[0, 'On target'], [1, 'Needs attention'], [2, 'Tracking'], [3, 'Not set up yet'], [4, 'Unknown']]) assert.match(t, new RegExp(`K${n}\\.[\\s\\S]*?${w}`));
  for (const m of h['index.html'].matchAll(/class="dot (\w+)"[^>]*><\/span>(?:(?!class="dot).)*/gs)) assert.match(m[0], /On target|Needs attention|Tracking|Not set up yet|Unknown/);
});
test('structure: one h1, a skip link to real content, column scopes, visible focus, recorded answers announced, nothing faded', () => {
  for (const [f, h] of Object.entries(pages((m) => { m.asks = [ask({ closes: ['Yes'], answered: { answer: 'Yes', at: NOW } })]; m.schedule = new Map([['RR-CMT-001', { kind: 'one_off' }]]); }))) {
    assert.equal((h.match(/<h1\b/g) || []).length, 1, f); assert.match(h, /<body>\s*<a class="skip" href="#main">/); assert.match(h, /<main[^>]* id="main"/);
    for (const th of h.matchAll(/<th\b[^>]*>/g)) assert.match(th[0], /scope="col"/); assert.match(h, /:focus-visible\{outline:/); assert.doesNotMatch(h, /\.ask\.done\{[^}]*opacity/);
    if (f === 'index.html') assert.match(h, /<p class="st" role="status">Recorded:/);
  }
});

// Contrast from the real tokens, both themes (WCAG: 4.5 for text, 3 for the edge that makes a button a button).
const lum = (hex) => { const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)); return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]; };
const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
test('contrast holds in both themes', () => {
  const css = pages()['index.html']; const full = (v) => (v.length === 4 ? `#${[...v.slice(1)].map((c) => c + c).join('')}` : v);
  const tokens = (s) => Object.fromEntries([...s.matchAll(/--(\w+):(#[0-9a-fA-F]{3,6})/g)].map((m) => [m[1], full(m[2])]));
  for (const block of [css.match(/:root\{[^}]*\}/)[0], css.match(/:root\[data-theme="light"\]\{[^}]*\}/)[0], css.match(/:root:not\(\[data-theme="dark"\]\)\{[^}]*\}/)[0]]) {
    const t = tokens(block);
    for (const [a, b, min] of [['text', 'bg', 4.5], ['text', 'card', 4.5], ['muted', 'bg', 4.5], ['muted', 'card', 4.5], ['warn', 'bg', 4.5], ['warn', 'card', 4.5], ['ok', 'card', 4.5], ['text', 'btn', 4.5], ['edge', 'card', 3], ['edge', 'btn', 3], ['edge', 'bg', 3]]) assert.ok(ratio(t[a], t[b]) >= min, `${a} on ${b}: ${ratio(t[a], t[b]).toFixed(2)}`);
  }
  assert.match(css, /\.opts button\{[^}]*border:1px solid var\(--edge\)/);
});

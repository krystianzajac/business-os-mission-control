import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { mkdtempSync } from '../tools/temp.mjs';
import { buildModel } from '../tools/model.mjs';
import { build } from '../tools/build.mjs';

const NOW = '2026-01-10T12:00:00Z'; const AT = '2026-01-10T11:58:00Z';
const j = (f) => JSON.parse(readFileSync(new URL(`../${f}`, import.meta.url), 'utf8'));
const issue = (n) => ({ number: n, title: `Decision ${n}.`, html_url: `https://github.com/o/r/issues/${n}`, created_at: '2026-01-08T12:00:00Z', updated_at: AT, labels: ['founder-decision'], draft: false, pull_request: false, author: { id: 1 }, assignees: [] });
const page = (n, change = () => {}) => { const m = buildModel({ observed_at: AT, repos: [{ name: 'r', issues: Array.from({ length: n }, (_, i) => issue(i + 1)), comments: [], closed: [], merged: [] }] }, j('kpis/functions.example.json'), j('fixtures/directory.json'), NOW); m.commitments = { from: AT, to: '2026-01-24T12:00:00Z', items: [], ready_open: [], exceptions: [] }; m.asks = { generated_at: AT, asks: [] }; for (const f of m.functions) f.kpis = f.kpis.filter((k) => k.id.startsWith('decision')); for (const a of m.agents) a.tasks = []; change(m); const out = mkdtempSync(join(tmpdir(), 'mcdd-')); build(m, out); return { h: readFileSync(join(out, 'index.html'), 'utf8'), exec: readFileSync(join(out, 'f', 'executive', 'index.html'), 'utf8') }; };
const part = (h, id) => { const i = h.indexOf(`<section id="${id}"`); return h.slice(i, h.indexOf('</section>', i)); };
const inProblems = ({ h }) => /Decisions raised in GitHub|Oldest decision raised/.test(part(h, 'problems'));
const kpi = (m, id) => m.functions.flatMap((f) => f.kpis).find((k) => k.id === id);

test('open decisions that are all shown in For you are not problems as well, and the page can read calm', () => {
  for (const n of [1, 2, 5]) { const p = page(n); assert.equal(inProblems(p), false, String(n)); assert.match(p.h, />Problems \(0\)</); for (let i = 1; i <= n; i++) assert.match(part(p.h, 'for-you'), new RegExp(`Decision ${i}\\.`)); assert.match(p.h, new RegExp(`<h1>${n} thing`)); assert.match(p.h, /No commitments are late/); }
});
test('a decision covered by an open card that names it is shown there, so it is not a problem', () => {
  const C = 'https://github.com/o/r/issues/1#issuecomment-5'; const p = page(1, (m) => { m.attention = [{ title: 'Asked.', source: 'envelope', message_id: 'X-Y-1', url: C, since: AT }]; m.asks.asks = [{ n: 1, id: 'RR-CMT-001', kind: 'decision', question: 'Carded.', options: ['Yes'], ref: 'X-Y-1', due_at: '2026-01-12T17:00:00Z' }]; }); assert.equal(inProblems(p), false); assert.match(part(p.h, 'for-you'), /Carded\./);
});
test('the numbers stay on the Executive page', () => { const { exec } = page(2); assert.match(exec, /Decisions raised in GitHub for the founder/); assert.match(exec, /Oldest decision raised in GitHub/); });
test('any decision that is overdue, unverified, unreadable or missing keeps both numbers in Problems', () => {
  const cases = { overdue: (m) => { m.attention[1].overdue = true; }, unverified: (m) => { m.attention[1].verified = false; }, 'no title': (m) => { m.attention[1].title = ''; }, 'title not text': (m) => { m.attention[1].title = 5; }, 'no link': (m) => { m.attention[1].url = null; }, 'unsafe link': (m) => { m.attention[1].url = 'javascript:alert(1)'; }, 'no date': (m) => { m.attention[1].since = undefined; }, 'one missing': (m) => { m.attention.pop(); }, 'all missing': (m) => { m.attention = []; }, 'list not read': (m) => { m.attention = null; }, 'not an object': (m) => { m.attention[1] = null; }, 'one too many': (m) => { m.attention.push({ ...m.attention[0], title: 'Extra.' }); }, 'the same one twice': (m) => { m.attention[1] = m.attention[0]; }, 'GitHub in doubt': (m) => { m.sources.snapshot = ['x']; }, 'GitHub old': (m) => { m.fresh = false; }, 'count unknown': (m) => { kpi(m, 'decisions_waiting').value = null; } };
  for (const [n, f] of Object.entries(cases)) { const p = page(2, (m) => { f(m); for (const k of m.functions.flatMap((x) => x.kpis)) k.status = 'attention'; }); assert.equal(inProblems(p), true, n); assert.doesNotMatch(p.h, />Problems \(0\)</, n); }
});
test('other numbers that need attention are problems as before', () => { const p = page(1, (m) => { m.functions[1].kpis = [{ id: 'stalled_items', name: 'Stalled.', value: 3, status: 'attention', source: 'x' }]; }); assert.match(part(p.h, 'problems'), /Stalled\./); assert.equal(inProblems(p), false); assert.match(p.h, />Problems \(1\)</); });

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { mkdtempSync } from '../tools/temp.mjs';
import { section, cards, row, line, text as words } from './pages.mjs';
import { buildModel } from '../tools/model.mjs';
import { build } from '../tools/build.mjs';

const NOW = '2026-01-10T12:00:00Z'; const AT = '2026-01-10T11:58:00Z';
const j = (f) => JSON.parse(readFileSync(new URL(`../${f}`, import.meta.url), 'utf8'));
const ask = (n, o) => ({ n, id: `RR-CMT-0${10 + n}`, kind: 'task', question: `Q${n}.`, why: `W${n}.`, options: ['Done'], closes: ['Done'], due_at: `2026-01-${12 + n}T17:00:00Z`, ...o });
const page = (asks, o = {}) => { const m = buildModel({ observed_at: AT, repos: [{ name: 'r', issues: [], comments: [], closed: [], merged: [] }] }, j('kpis/functions.example.json'), j('fixtures/directory.json'), NOW); Object.assign(m, { asks: { generated_at: AT, answers_read_at: AT, asks }, commitments: { from: AT, to: '2026-01-24T12:00:00Z', items: [], ready_open: [], exceptions: [] }, schedule: new Map(asks.map((a) => [a.id, { kind: 'one_off' }])) }, o); const out = mkdtempSync(join(tmpdir(), 'mcql-')); build(m, out); return readFileSync(join(out, 'index.html'), 'utf8'); };
const you = (h) => section(h, 'waiting');
/** The rows of Waiting for you, in order: the question and the line under it. */
const list = (h) => [...you(h).matchAll(/<b class="q">([^<]*)<\/b><span class="row-preview whole">([\s\S]*?)<\/span>/g)].map((m) => [line(m[1]), line(m[2])]); const qs = (h) => list(h).map((x) => x[0]);
const answered = (h) => { const s = you(h); const i = s.indexOf('Saved answers'); return i < 0 ? [] : [...s.slice(i).matchAll(/<b class="q">([^<]*)/g)].map((m) => m[1]); };

test('every open item is one row with its question and date, in order, and each leads to its card', () => { const h = page([ask(3), ask(1), ask(2)]); assert.deepEqual(list(h), [['Q1.', 'By 17:00 Tue 13 Jan'], ['Q2.', 'By 17:00 Wed 14 Jan'], ['Q3.', 'By 17:00 Thu 15 Jan']]); assert.equal(row(h, 'waiting').claim.count, '3'); for (const c of cards(h)) assert.ok(you(h).includes(`href="#${c.id}"`)); assert.equal(new Set(cards(h).map((c) => c.id)).size, 3); });
test('late, missed or marked as a problem is said in the row and first in its card; a date that cannot be read is not called late', () => {
  for (const [due_at, words] of [['2026-01-09T17:00:00Z', 'Late. It was due Fri 9 Jan.'], ['2026-01-10T11:59:00Z', 'Late. It was due today.'], ['2026-01-10T17:00:00Z', 'By 17:00 today'], ['2026-01-10', 'By today'], [undefined, 'No date given.'], ['x', 'No date given.'], [5, 'No date given.']]) { const h = page([ask(2, { due_at })]); assert.deepEqual(list(h), [['Q2.', words]], String(due_at)); const c = line(cards(h)[0].html); assert.equal(/Late\./.test(c), words.startsWith('Late'), String(due_at)); }
  const item = (o) => ({ occurrence_id: 'F@2026-01-20', responsibility_id: 'F', title: 'Flagged.', state: 'scheduled', due_at: '2026-01-20T17:00:00Z', ready_at: AT, acting_owner: 'human:founder', ...o }); const c = (items, exceptions = []) => ({ commitments: { from: AT, to: '2026-01-24T12:00:00Z', items, ready_open: [], exceptions } });
  assert.deepEqual(list(page([], c([item()]))), [['Flagged.', 'By 17:00 Tue 20 Jan']]); assert.deepEqual(list(page([], c([item()], [{ level: 'action', kind: 'silent_change', occurrence_id: 'F@2026-01-20', responsibility_id: 'F', acting_owner: 'human:founder' }]))), [['Flagged.', 'Marked as a problem.']]); assert.deepEqual(list(page([], c([item({ state: 'missed' })]))), [['Flagged.', 'Late. It was missed.']]);
});
test('tomorrow is not today, in London', () => { assert.deepEqual(list(page([ask(1, { due_at: '2026-01-11T00:00:00Z' })])), [['Q1.', 'By 00:00 tomorrow']]); });
test('an answered card is a row under You answered, after everything open, with its answer', () => { const h = page([ask(1, { answered: { answer: 'Done', at: AT } }), ask(2)]); assert.deepEqual(list(h), [['Q2.', 'By 17:00 Wed 14 Jan'], ['Q1.', 'Saved: Done']]); assert.deepEqual(answered(h), ['Q1.']); assert.equal(row(h, 'waiting').claim.count, '1'); const only = page([ask(1, { answered: { answer: 'Done', at: AT } })]); assert.deepEqual(answered(only), ['Q1.']); assert.equal(row(only, 'waiting').claim.mark, 'zero'); });
test('nothing is lost: every item is in the page, reachable without a script, with its buttons, note and result line', () => {
  const asks = Array.from({ length: 12 }, (_, n) => ask(n + 1, { due_at: `2026-01-${12 + n}T17:00:00Z` })); const h = page(asks); const all = cards(h); assert.equal(all.length, 12); assert.equal(list(h).length, 12); assert.equal(row(h, 'waiting').claim.count, '12');
  for (const c of all) { assert.equal((c.html.match(/data-answer="Done"/g) || []).length, 1); assert.equal((c.html.match(/Add a note/g) || []).length, 1); assert.equal((c.html.match(/class="st" role="status"/g) || []).length, 1); assert.doesNotMatch(/<section[^>]*>/.exec(c.html)[0], /hidden|tabindex/); assert.ok(h.includes(`<a class="row" href="#${c.id}"`)); }
});
test('a card keeps its address when the page is built again, and no two share one', () => { const id = (xs) => Object.fromEntries(cards(page(xs)).map((c) => [/<b id="[^"]*">(Q\d+\.)<\/b>/.exec(c.html)[1], c.id])); const one = id([ask(2, { occurrence_id: 'RR-CMT-012@2026-01-14' })]); const two = id([ask(1), ask(2, { occurrence_id: 'RR-CMT-012@2026-01-14' }), ask(3)]); assert.equal(two['Q2.'], one['Q2.']); const same = cards(page([ask(1, { id: 'RR-CMT-011' }), ask(2, { id: 'RR-CMT-011' }), ask(3, { id: '<x>' })])).map((c) => c.id); assert.equal(new Set(same).size, 3); for (const x of same) assert.match(x, /^card-[A-Za-z0-9-]+$/); });
test('a row is escaped text, never markup or a link inside it', () => { const h = page([ask(1), ask(2, { question: '<img src=x onerror=1>&"' })]); assert.match(h, /<b class="q">&lt;img src=x onerror=1&gt;&amp;&quot;/); for (const m of you(h).matchAll(/<a class="row"[^>]*>([\s\S]*?)<\/a>/g)) assert.doesNotMatch(m[1], /<(a|img|button)\b/); });
const plainText = (s) => s.replace(/<[^>]*>/g, '').replace(/\s+/g, ' ');
test('words: shorter, and no caveat dropped', () => {
  const open = plainText(cards(page([ask(1, { closes: [], answered: { answer: 'Discuss', at: AT } })]))[0].html); assert.match(open, /Saved: Discuss, Sat 10 Jan 2026\. Still open: no record that this answer closes it/); assert.doesNotMatch(open, /You said/);
  assert.match(plainText(cards(page([ask(1, { answered: { answer: 'Done', note: 'n', at: AT } })]))[0].html), /Saved: Done \(n\), Sat 10 Jan 2026\./);
});
test('a row and its card say the same date', () => { const h = page([ask(1), ask(2), ask(3, { due_at: '2026-01-11T09:00:00Z' }), ask(4, { due_at: '2027-02-01T09:00:00Z' })]); const c = cards(h).map((x) => line(x.html)); const l = list(h); assert.equal(l.length, 4); l.forEach(([q, d]) => assert.ok(c.find((x) => x.includes(q)).includes(d), `${q} ${d}`)); assert.match(l[3][1], /2027/); });
test('an answered card due today is under You answered; an answer cannot close an overdue one, which stays open', () => {
  const two = (due_at) => page([ask(1, { due_at: '2026-01-20T17:00:00Z' }), ask(2, { due_at, answered: { answer: 'Done', at: AT } })]);
  const today = two('2026-01-10T17:00:00Z'); assert.deepEqual(answered(today), ['Q2.']); assert.match(cards(today).find((c) => /Q2\./.test(c.html)).html, /Saved: <b>Done/); const late = two('2026-01-01T17:00:00Z'); assert.deepEqual(answered(late), []); assert.equal(list(late)[0][0], 'Q2.');
});
const world = (items, exceptions = [], ready_open = []) => ({ commitments: { from: AT, to: '2026-01-24T12:00:00Z', items, ready_open, exceptions } });
test('whatever its commitment says, an unanswered card is open, listed and counted', () => {
  const own = (o) => ({ occurrence_id: 'RR-CMT-012@2026-01-14', responsibility_id: 'RR-CMT-012', title: 'T.', state: 'scheduled', due_at: '2026-01-14T17:00:00Z', ready_at: AT, acting_owner: 'agent:eng', ...o });
  for (const o of [{}, { occurrence_id: 'RR-CMT-012@2026-01-14' }]) for (const state of ['scheduled', 'due', 'running', 'blocked', 'missed', 'unknown', 'awaiting_authority', 'stalled', 'completed', '', undefined, 5]) for (const w of [world([own({ state })]), world([], [], [own({ state })])]) { const h = page([ask(1), ask(2, o)], w); assert.deepEqual(answered(h), [], String(state)); assert.ok(qs(h).includes('Q2.'), String(state)); assert.ok(cards(h).some((c) => /Q2\./.test(c.html) && /data-answer="Done"/.test(c.html))); }
});
test('nothing is ever nameless: a blank title or question says so, and is listed', () => {
  const item = (o) => ({ occurrence_id: 'F@2026-01-20', responsibility_id: 'F', title: 'x', state: 'scheduled', due_at: '2026-01-20T17:00:00Z', ready_at: AT, acting_owner: 'human:founder', ...o });
  for (const blank of ['', ' ', '\n\t', ' ', '​‍', '⁠', 'ㅤ', '⠀', '­', '́', undefined, null, 5, {}]) {
    for (const h of [page([ask(1), ask(2, { question: blank })]), page([ask(1)], world([item({ title: blank, responsibility_id: blank })])), page([ask(1, { question: blank })])]) {
      assert.ok(qs(h).length); for (const q of qs(h)) assert.match(q, /[A-Za-z]/, JSON.stringify(blank)); for (const c of cards(h)) assert.match(line(/<b id="[^"]*-q">([^<]*)/.exec(c.html)[1]), /[A-Za-z]/);
    }
  }
  assert.match(you(page([ask(1), ask(2, { question: ' ' })])), /Title not recorded/);
  for (const named of ['?', '7', 'Ä', '決定', '✅', 'a​b']) assert.ok(qs(page([ask(1), ask(2, { question: named })])).some((q) => q.includes(named.replace(/[\u200b]/g, '')) || q === named), named);
});

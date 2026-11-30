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
const ask = (n, o) => ({ n, id: `RR-CMT-0${10 + n}`, kind: 'task', question: `Q${n}.`, why: `W${n}.`, options: ['Done'], closes: ['Done'], due_at: `2026-01-${12 + n}T17:00:00Z`, ...o });
const page = (asks, o = {}) => { const m = buildModel({ observed_at: AT, repos: [{ name: 'r', issues: [], comments: [], closed: [], merged: [] }] }, j('kpis/functions.example.json'), j('fixtures/directory.json'), NOW); Object.assign(m, { asks: { generated_at: AT, asks }, commitments: { from: AT, to: '2026-01-24T12:00:00Z', items: [], ready_open: [], exceptions: [] }, schedule: new Map(asks.map((a) => [a.id, { kind: 'one_off' }])) }, o); const out = mkdtempSync(join(tmpdir(), 'mcql-')); build(m, out); return readFileSync(join(out, 'index.html'), 'utf8'); };
const you = (h) => h.slice(h.indexOf('<section id="for-you"'), h.indexOf('</section>', h.indexOf('<section id="for-you"')));
const closed = (s) => [...s.matchAll(/<details class="one"><summary>([\s\S]*?)<\/summary>/g)].map((m) => m[1].replace(/<[^>]*>/g, ''));
const full = (s) => s.replace(/<details class="one">[\s\S]*?<\/article><\/details>/g, '');
const qs = (s) => [...s.matchAll(/<p class="q">(?:<a[^>]*>)?([^<]*)/g)].map((m) => m[1]);

test('the first item is a full card; every other is one line with its question and date, in the same order', () => {
  const s = you(page([ask(3), ask(1), ask(2)])); assert.deepEqual(qs(full(s)), ['Q1.']); assert.deepEqual(closed(s), ['Q2. Due Wednesday 14 Jan', 'Q3. Due Thursday 15 Jan']); assert.match(s, /<h1>3 things need you<\/h1>/); assert.deepEqual(qs(s), ['Q1.', 'Q2.', 'Q3.']);
});
test('anything overdue, due today, undated, flagged or unreadable is always a full card', () => {
  for (const due_at of ['2026-01-09T17:00:00Z', '2026-01-10T11:59:00Z', '2026-01-10T17:00:00Z', '2026-01-10', undefined, 'x', 5]) { const s = you(page([ask(1, { due_at: '2026-01-01T00:00:00Z' }), ask(2, { due_at })])); assert.deepEqual(closed(s), [], String(due_at)); assert.deepEqual(qs(full(s)).sort(), ['Q1.', 'Q2.']); }
  const item = (o) => ({ occurrence_id: 'F@2026-01-20', responsibility_id: 'F', title: 'Flagged.', state: 'scheduled', due_at: '2026-01-20T17:00:00Z', ready_at: AT, acting_owner: 'human:founder', ...o });
  const c = (items, exceptions = []) => ({ commitments: { from: AT, to: '2026-01-24T12:00:00Z', items, ready_open: [], exceptions } });
  assert.deepEqual(closed(you(page([ask(1)], c([item()])))), ['Flagged. Due Tuesday 20 Jan']); assert.deepEqual(closed(you(page([ask(1)], c([item()], [{ level: 'action', kind: 'silent_change', occurrence_id: 'F@2026-01-20', responsibility_id: 'F', acting_owner: 'human:founder' }])))), []);
  for (const state of ['blocked', 'missed', 'unknown', 'awaiting_authority']) assert.deepEqual(closed(you(page([ask(1)], c([item({ state })])))), [], state);
  const d = (o) => ({ attention: [{ title: 'Raised.', source: 'label', url: 'https://github.com/o/r/issues/5', since: AT, verified: true, ...o }] }); assert.deepEqual(closed(you(page([ask(1)], d({})))), ['Raised. On GitHub']); assert.deepEqual(closed(you(page([ask(1)], d({ overdue: true })))), []);
});
test('tomorrow is not today, in London', () => { const s = you(page([ask(1, { due_at: '2026-01-01T00:00:00Z' }), ask(2, { due_at: '2026-01-11T00:00:00Z' })])); assert.deepEqual(closed(s), ['Q2. Due tomorrow, Sunday 11 Jan']); });
test('an answered card is one line that says so, after everything open, and is not the first', () => { const s = you(page([ask(1, { answered: { answer: 'Done', at: AT } }), ask(2)])); assert.deepEqual(qs(full(s)), ['Q2.']); assert.deepEqual(closed(s), ['Q1. Recorded']); const only = you(page([ask(1, { answered: { answer: 'Done', at: AT } })])); assert.deepEqual(closed(only), ['Q1. Recorded']); });
test('nothing is lost: every item is in the page, reachable without a script, with its buttons, note and result line', () => {
  const asks = Array.from({ length: 12 }, (_, n) => ask(n + 1, { due_at: `2026-01-${12 + n}T17:00:00Z` })); const s = you(page(asks)); assert.equal(closed(s).length, 11); assert.equal((s.match(/<article/g) || []).length, 12); assert.equal((s.match(/<details class="one"><summary>/g) || []).length, (s.match(/<\/article><\/details>/g) || []).length);
  assert.equal((s.match(/data-answer="Done"/g) || []).length, 12); assert.equal((s.match(/Add a note/g) || []).length, 12); assert.equal((s.match(/class="st" role="status"/g) || []).length, 12); assert.doesNotMatch(s, /<details class="one"[^>]*(hidden|tabindex|onclick)/); assert.match(page(asks), /For you \(12\)/);
});
test('a closed line is escaped text, never markup or a link', () => { const s = you(page([ask(1), ask(2, { question: '<img src=x onerror=1>&"' })])); assert.match(s, /<summary>[^<]*<span[^>]*>&lt;img src=x onerror=1&gt;&amp;&quot;/); for (const m of s.matchAll(/<summary>([\s\S]*?)<\/summary>/g)) assert.doesNotMatch(m[1], /<(a|img|button)\b/); });
test('orange is only for overdue or due today: badges and recommendations are plain', () => { const h = page([ask(1, { recommendation: 'Yes' })]); assert.match(h, /\.askn\{[^}]*background:var\(--btn\)/); assert.doesNotMatch(h, /\.rec b\{[^}]*var\(--(ok|warn)\)/); });
const plainText = (s) => s.replace(/<[^>]*>/g, '').replace(/\s+/g, ' ');
const raisedPage = (o) => you(page([ask(1)], { attention: [{ title: 'Raised.', source: 'label', url: 'https://github.com/o/r/issues/5', since: '2026-01-08T12:00:00Z', ...o }] }));
test('words: shorter, and no caveat dropped', () => {
  const open = plainText(you(page([ask(1, { closes: [], answered: { answer: 'Discuss', at: AT } })]))); assert.match(open, /Recorded: Discuss, Sat 10 Jan 2026\. Still open: no record that this answer closes it/); assert.doesNotMatch(open, /You said/);
  assert.match(plainText(you(page([ask(1, { answered: { answer: 'Done', note: 'n', at: AT } })]))), /Recorded: Done \(n\), Sat 10 Jan 2026\. Who tapped is not verified\./);
  assert.match(plainText(raisedPage({})), /On GitHub since Thu 8 Jan/);
});
test('an overdue raised decision stays a full card and says overdue', () => { const s = raisedPage({ overdue: true }); assert.deepEqual(closed(s), []); assert.match(plainText(s), /On GitHub since Thu 8 Jan[^.]*overdue/i); });
test('a closed line uses the same due words as its card', () => {
  const s = you(page([ask(1), ask(2), ask(3, { due_at: '2026-01-11T09:00:00Z' }), ask(4, { due_at: '2027-02-01T09:00:00Z' })])); let n = 0;
  for (const m of s.matchAll(/<details class="one"><summary><span class="oneq">[^<]*<\/span> <span class="small">([\s\S]*?)<\/span><\/summary>[\s\S]*?<p class="due[^>]*>([\s\S]*?)<\/p>/g)) { assert.equal(plainText(m[1]), plainText(m[2])); n++; } assert.equal(n, 3);
});
test('an answered card due today is a closed line; an answer cannot close an overdue one, which stays full', () => {
  const two = (due_at) => you(page([ask(1, { due_at: '2026-01-20T17:00:00Z' }), ask(2, { due_at, answered: { answer: 'Done', at: AT } })]));
  const today = two('2026-01-10T17:00:00Z'); assert.deepEqual(qs(full(today)), ['Q1.']); assert.deepEqual(closed(today), ['Q2. Recorded']); assert.match(today, /Recorded: <b>Done/);
  const late = two('2026-01-01T17:00:00Z'); assert.ok(qs(full(late)).includes('Q2.')); assert.ok(!closed(late).some((x) => x.startsWith('Q2.')));
});
const world = (items, exceptions = [], ready_open = []) => ({ commitments: { from: AT, to: '2026-01-24T12:00:00Z', items, ready_open, exceptions } });
test('a card whose commitment is not plainly fine stays a full card', () => {
  const own = (o) => ({ occurrence_id: 'RR-CMT-012@2026-01-14', responsibility_id: 'RR-CMT-012', title: 'T.', state: 'scheduled', due_at: '2026-01-14T17:00:00Z', ready_at: AT, acting_owner: 'agent:eng', ...o });
  const two = (w, o) => closed(you(page([ask(1), ask(2, o)], w))); const line = ['Q2. Due Wednesday 14 Jan'];
  for (const o of [{}, { occurrence_id: 'RR-CMT-012@2026-01-14' }]) {
    for (const state of ['scheduled', 'due', 'running']) assert.deepEqual(two(world([own({ state })]), o), line, state);
    for (const state of ['blocked', 'missed', 'unknown', 'awaiting_authority', 'stalled', '', undefined, 5]) { assert.deepEqual(two(world([own({ state })]), o), [], String(state)); assert.deepEqual(two(world([], [], [own({ state })]), o), [], `ready ${state}`); }
    for (const kind of ['stalled', 'unnamed_blocker', 'duplicate', 'silent_change']) assert.deepEqual(two(world([own()], [{ level: 'action', kind, occurrence_id: 'RR-CMT-012@2026-01-14', responsibility_id: 'RR-CMT-012', acting_owner: 'agent:eng' }]), o), [], kind);
    assert.deepEqual(two(world([], [{ level: 'action', kind: 'stalled', responsibility_id: 'RR-CMT-012', acting_owner: 'agent:eng' }]), o), [], 'flagged without an occurrence');
  }
  assert.deepEqual(two(world([own()], [{ level: 'info', kind: 'not_automated', occurrence_id: 'RR-CMT-012@2026-01-14', responsibility_id: 'RR-CMT-012', acting_owner: 'agent:eng' }])), line, 'information is not a problem');
  for (const due_at of ['2026-01-09T17:00:00Z', undefined, 'soon']) assert.deepEqual(two(world([own({ due_at })]), { occurrence_id: 'RR-CMT-012@2026-01-14' }), [], `its record: ${due_at}`);
  assert.deepEqual(two(world([own({ occurrence_id: 'OTHER@2026-01-14', responsibility_id: 'OTHER', state: 'blocked' })])), line, 'another commitment is not this card');
});
test('a raised decision that is not plainly fine stays a full card', () => {
  const at = (o) => closed(raisedPage(o)); assert.deepEqual(at({}), ['Raised. On GitHub']); assert.deepEqual(at({ verified: true, overdue: false }), ['Raised. On GitHub']);
  for (const o of [{ verified: false }, { verified: null }, { verified: 'true' }, { verified: 1 }, { since: undefined }, { since: 'x' }, { since: 5 }, { url: undefined }, { url: '' }, { url: 'javascript:alert(1)' }, { overdue: true }, { overdue: 'true' }, { overdue: 'no' }, { overdue: 1 }, { overdue: null }]) assert.deepEqual(at(o), [], JSON.stringify(o));
});
test('nothing is ever nameless: a blank title or question says so, and stays a full card', () => {
  const item = (o) => ({ occurrence_id: 'F@2026-01-20', responsibility_id: 'F', title: 'x', state: 'scheduled', due_at: '2026-01-20T17:00:00Z', ready_at: AT, acting_owner: 'human:founder', ...o });
  for (const blank of ['', ' ', '\n\t', ' ', '​‍', '⁠', 'ㅤ', '⠀', '­', '́', undefined, null, 5, {}]) {
    for (const h of [you(page([ask(1), ask(2, { question: blank })])), raisedPage({ title: blank }), you(page([ask(1)], world([item({ title: blank, responsibility_id: blank })]))), you(page([ask(1, { question: blank })]))]) {
      assert.doesNotMatch(h, /class="oneq">(?:<\/|\s*<)/); for (const q of qs(h)) assert.match(q, /[A-Za-z]/, JSON.stringify(blank)); assert.deepEqual(closed(h), [], JSON.stringify(blank));
    }
  }
  assert.match(you(page([ask(1), ask(2, { question: ' ' })])), /Title not recorded/); assert.match(raisedPage({ title: '' }), /Title not recorded/);
  for (const named of ['?', '7', 'Ä', '決定', '✅', 'a​b']) assert.equal(closed(raisedPage({ title: named })).length, 1, named);
});

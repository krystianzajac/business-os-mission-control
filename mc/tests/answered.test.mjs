// The Answered list under Waiting for you: what the founder already answered, folded away, and a card that leaves the list at once when its answer closes it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildModel } from '../tools/model.mjs';
import { answerClient } from '../tools/answers-client.mjs';
import { files, section, cards, row, line } from './pages.mjs';

const NOW = '2026-01-10T12:00:00Z'; const j = (f) => JSON.parse(readFileSync(new URL(`../${f}`, import.meta.url), 'utf8'));
const card = (n, o) => ({ id: `RR-CMT-0${10 + n}`, n, kind: 'decision', question: `Question ${n}`, why: 'Because.', recommendation: 'Yes', options: ['Yes', 'Not now'], closes: ['Yes'], due_at: '2026-01-12T17:00:00Z', occurrence_id: `RR-CMT-0${10 + n}@2026-01-12`, turn: 'founder', you_do: 'Say yes.', next_step: 'Claude books it', next_by: 'none', answered: null, ...o });
const world = (o = {}) => { const m = buildModel({ observed_at: NOW, repos: [{ name: 'os', issues: [], comments: [], closed: [], merged: [] }] }, j('kpis/functions.example.json'), j('fixtures/directory.json'), NOW); for (const f of m.functions) f.kpis = []; return Object.assign(m, { asks: { generated_at: NOW, answers_read_at: NOW, asks: o.cards || [], ...(o.answered !== undefined ? { answered: o.answered } : {}) }, commitments: { from: NOW, to: '2026-01-24T12:00:00Z', items: [], ready_open: [], exceptions: [] }, roadmap: { generated_at: NOW, views: {}, exceptions: [] } }); };
const page = (o) => files(world(o))['index.html'];
const past = (id, at, o) => ({ id, question: `Asked ${id}`, answer: 'Yes', answered_at: at, outcome: '', ...o });

test('without an answered list the page is exactly as before: no Answered part, no closing answers on the cards', () => {
  const o = { cards: [card(1), card(2)] }; const a = files(world(o)); const b = files(world(o));
  assert.deepEqual(a, b); assert.doesNotMatch(a['index.html'], /answered-past|Answered \(|data-closes/);
  assert.match(page({ ...o, answered: [] }), /<details class="answered" id="answered-past"><summary>Answered \(<span class="answered-n">0<\/span>\)<\/summary>/);
});

test('several answered rows: folded away, newest first, the day in the page\'s style, the outcome only when there is one', () => {
  const h = section(page({ cards: [card(1)], answered: [past('A', '2026-01-08T09:00:00Z', { outcome: 'Booked for Monday.' }), past('B', '2026-01-10T08:00:00Z', { answer: 'Not now' }), past('C', 'not a date'), past('D', '2026-01-09T10:00:00Z'), { id: 'E', question: 'No answer' }, null, 'junk']}), 'waiting');
  const box = h.slice(h.indexOf('<details class="answered"'), h.indexOf('</details>', h.indexOf('<details class="answered"')));
  assert.match(box, /^<details class="answered" id="answered-past"><summary>Answered \(<span class="answered-n">4<\/span>\)<\/summary>/, 'collapsed: no open attribute, and only real answers counted');
  const order = [...box.matchAll(/Asked (\w)/g)].map((m) => m[1]); assert.deepEqual(order, ['B', 'D', 'A', 'C']);
  assert.match(line(box), /Asked B You answered: Not now , Today \./);
  assert.match(box, /You answered: <b>Yes<\/b>, <time datetime="2026-01-09">Fri 9 Jan<\/time>\./);
  assert.match(box, /<p class="quiet">Booked for Monday\.<\/p>/); assert.equal((box.match(/class="quiet"/g) || []).length, 1);
  assert.match(box, /You answered: <b>Yes<\/b>, date not recorded\./); assert.doesNotMatch(box, /No answer/);
});

test('hostile text is escaped and stripped like everything else', () => {
  const evil = '<img src=x onerror=alert(1)>"\'&‮'; const h = page({ answered: [past('X', NOW, { question: evil, answer: evil, outcome: evil })] });
  const box = section(h, 'waiting'); assert.doesNotMatch(box, /<img/); assert.doesNotMatch(box, /‮/);
  assert.equal((box.match(/&lt;img src=x onerror=alert\(1\)&gt;&quot;&#39;&amp;/g) || []).length, 3);
});

test('answered rows are never counted as waiting', () => {
  const answered = [past('A', NOW), past('B', NOW), past('C', NOW)];
  assert.equal(row(page({ cards: [card(1)], answered }), 'waiting').claim.count, row(page({ cards: [card(1)] }), 'waiting').claim.count);
  assert.equal(row(page({ answered }), 'waiting').claim.count, row(page({}), 'waiting').claim.count);
  const c = cards(page({ cards: [card(1)], answered }))[0].html; assert.match(c, /data-closes="\[&quot;Yes&quot;\]"/);
});

// ---- the page's own script: a tap that closes the card moves its row to Answered at once
class Node {
  constructor(o = {}) { Object.assign(this, { dataset: {}, hidden: false, textContent: '', disabled: false, value: '', kids: [], parentNode: null, classes: new Set() }, o); this.classList = { add: (c) => this.classes.add(c), remove: (c) => this.classes.delete(c) }; }
  get firstChild() { return this.kids[0] || null; }
  get nextSibling() { const p = this.parentNode; return p ? p.kids[p.kids.indexOf(this) + 1] || null : null; }
  appendChild(k) { return this.insertBefore(k, null); }
  insertBefore(k, ref) { if (k.parentNode) k.parentNode.kids.splice(k.parentNode.kids.indexOf(k), 1); const i = ref ? this.kids.indexOf(ref) : -1; this.kids.splice(i < 0 ? this.kids.length : i, 0, k); k.parentNode = this; return k; }
  setAttribute() {} focus() {} addEventListener() {}
}
const tick = async () => { for (let i = 0; i < 12; i++) await Promise.resolve(); await new Promise((r) => setImmediate(r)); };
const resp = (status, body) => ({ status, redirected: false, json: async () => body });
function stage({ closes = '["Yes"]', post = async () => resp(201, { ok: true }), empty = false, answeredList = true, store = new Map(), occ = 'RR-CMT-011@2026-01-12' } = {}) {
  let clock = 1000; const on = {};
  const waitList = new Node(); const other = new Node({ name: 'other' }); const li = new Node(); waitList.appendChild(li); waitList.appendChild(other);
  const preview = new Node({ textContent: 'By Mon' }); const btn = new Node({ textContent: 'Answer' }); const rowEl = new Node({ querySelector: (s) => (s === '.row-preview' ? preview : s === '.btn' ? btn : null), closest: (s) => (s === 'li' ? li : null) });
  const list = new Node(); if (!empty) list.appendChild(new Node({ name: 'older' })); const n = new Node({ textContent: empty ? '0' : '1' });
  const view = new Node({ id: 'card-RR-CMT-011-2026-01-12' }); const parts = { '.opts': new Node(), '.change': new Node({ hidden: true }), '.askonce': new Node({ hidden: true }), '.askq': new Node(), '.replace': new Node(), '.keep': new Node(), '.tap': new Node(), '.st': new Node(), textarea: new Node(), '.sendnote': new Node(), '.notest': new Node() };
  const card = new Node({ dataset: { id: 'RR-CMT-011', n: '1', occ, occurrence: occ, ...(closes ? { closes } : {}) }, querySelector: (s) => parts[s] || null, closest: (s) => (s === '.view' ? view : s === '.ask' ? card : null) });
  const buttons = ['Yes', 'Not now', 'Discuss'].map((a) => new Node({ dataset: { answer: a }, closest: (s) => (s === '.opts button' ? buttons.find((b) => b.dataset.answer === a) : s === '.ask' ? card : null) }));
  card.querySelectorAll = () => buttons; for (const [k, e] of Object.entries(parts)) e.closest = (s) => (s === k ? e : s === '.ask' ? card : null);
  const doc = { activeElement: null, getElementById: (k) => (k === 'answered-past-list' && answeredList ? list : k === 'sendstate' ? new Node() : null), querySelector: (s) => (s === `#waiting a.row[href="#${view.id}"]` ? rowEl : s === '#answered-past .answered-n' && answeredList ? n : null), querySelectorAll: (s) => (s === '.ask' ? [card] : []), createElement: () => new Node(), addEventListener: (t, f) => { on[t] = f; } };
  answerClient({ document: doc, fetch: (u, o = {}) => (o.method === 'POST' ? post(u, o) : Promise.resolve(resp(200, { ready: true }))), setTimeout: () => ({}), clearTimeout() {}, now: () => clock, crypto: { getRandomValues: (a) => { for (let i = 0; i < a.length; i++) a[i] = (i * 37 + clock) & 255; clock++; return a; } }, storage: { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: (k) => store.delete(k) }, onShow() {}, AbortController, navigator: {} });
  const tap = async (a) => { on.click({ target: buttons.find((b) => b.dataset.answer === a) }); await tick(); };
  const press = async (k) => { on.click({ target: parts[k] }); await tick(); };
  return { tap, press, wait: (ms) => { clock += ms; }, waitList, li, list, n, preview, btn, rowEl, parts };
}

test('a tap on an answer that closes the card moves its row out of the list, to the top of Answered, at once', async () => {
  const s = stage(); await s.tap('Yes');
  assert.equal(s.li.parentNode, s.list); assert.equal(s.list.firstChild, s.li); assert.ok(!s.waitList.kids.includes(s.li));
  assert.equal(s.n.textContent, '2'); assert.equal(s.preview.textContent, 'Just answered: Yes.'); assert.equal(s.btn.textContent, 'Open'); assert.equal(s.rowEl.dataset.moved, 'yes');
  const e = stage({ empty: true }); await e.tap('yes'.replace('y', 'Y')); assert.equal(e.n.textContent, '1'); assert.deepEqual(e.list.kids, [e.li]);
});

test('it stays in the list when the answer does not close it, was not stored, or the page has no Answered part', async () => {
  for (const [o, a] of [[{}, 'Not now'], [{}, 'Discuss'], [{ post: async () => resp(400, { error: 'id' }) }, 'Yes'], [{ post: async () => { throw new TypeError('network'); } }, 'Yes'], [{ closes: '' }, 'Yes'], [{ closes: '{' }, 'Yes'], [{ answeredList: false }, 'Yes']]) {
    const s = stage(o); await s.tap(a); assert.equal(s.li.parentNode, s.waitList, JSON.stringify([o.closes, a])); assert.notEqual(s.preview.textContent, `Just answered: ${a}.`);
  }
});

test('another answer later that does not close it puts the row back where it was', async () => {
  const s = stage({ empty: true }); await s.tap('Yes'); assert.equal(s.li.parentNode, s.list);
  await s.press('.change'); await s.tap('Not now'); assert.equal(s.parts['.askonce'].hidden, false); s.wait(700); await s.press('.replace');
  assert.equal(s.li.parentNode, s.waitList); assert.equal(s.waitList.firstChild, s.li); assert.equal(s.n.textContent, '0'); assert.deepEqual(s.list.kids, []); assert.equal(s.rowEl.dataset.moved, undefined);
});

test('after a reload in the same visit, a stored closing answer moves the row again', async () => {
  const store = new Map([['mc-answer:RR-CMT-011@2026-01-12', JSON.stringify({ answer: 'Yes', id: 'a'.repeat(32), tapped: '2026-01-10T12:00:00.000Z', sent: true })]]);
  const s = stage({ store }); await tick(); assert.equal(s.li.parentNode, s.list); assert.equal(s.preview.textContent, 'Just answered: Yes.');
});

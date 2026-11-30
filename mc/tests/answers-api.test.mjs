import test from 'node:test';
import assert from 'node:assert/strict';
import { validate, onRequestPost, onRequestGet } from '../functions/api/answers.js';

const RID = 'a'.repeat(32); const OCC = 'RR-CMT-014@2026-01-12';
const store = () => { const m = new Map(); return { m, ANSWERS: { put: async (k, v) => m.set(k, v), get: async (k) => m.get(k), list: async ({ prefix, cursor }) => { const all = [...m.keys()].filter((k) => k.startsWith(prefix)).sort(); const i = Number(cursor || 0); return { keys: all.slice(i, i + 2).map((name) => ({ name })), list_complete: i + 2 >= all.length, cursor: String(i + 2) }; } } }; };
const post = (env, b) => onRequestPost({ env, request: new Request('https://mc.example/api/answers', { method: 'POST', headers: { Origin: 'https://mc.example', 'Content-Type': 'application/json' }, body: JSON.stringify(b) }) });
const got = async (env) => (await (await onRequestGet({ env })).json()).answers;
const body = (o) => ({ id: 'RR-CMT-014', answer: 'Yes', note: '', request_id: RID, occurrence_id: OCC, ...o });

test('both ids are stored with the answer, and nothing else the client sends is', async () => {
  const s = store(); const r = await post(s, body({ identity: 'the founder', at: '2020-01-01T00:00:00Z', via: 'x', extra: 1 })); assert.equal(r.status, 201); assert.equal((await r.json()).ok, true);
  const [a] = await got(s); assert.equal(a.request_id, RID); assert.equal(a.occurrence_id, OCC); assert.deepEqual(Object.keys(a).sort(), ['answer', 'at', 'id', 'identity', 'note', 'occurrence_id', 'request_id', 'via']);
  assert.match(a.identity, /not individually verified/); assert.equal(a.via, 'mission-control'); assert.notEqual(a.at, '2020-01-01T00:00:00Z');
});

test('the old shape is still accepted and stored as before', async () => {
  const s = store(); for (const b of [{ id: 'RR-CMT-014', answer: 'Yes' }, { id: 'RR-CMT-014', answer: 'Yes', note: 'n' }]) { assert.equal((await post(s, b)).status, 201); await new Promise((r) => setTimeout(r, 3)); }
  const as = await got(s); assert.equal(as.length, 2); for (const a of as) assert.deepEqual(Object.keys(a).sort(), ['answer', 'at', 'id', 'identity', 'note', 'via']); for (const k of s.m.keys()) assert.match(k, /^a:\d{4}-\d\d-\d\dT[\d:.]+Z:RR-CMT-014:[0-9a-f]{32}$/);
  assert.equal((await post(s, body({ occurrence_id: undefined }))).status, 201); assert.equal((await post(s, { id: 'RR-CMT-014', answer: 'Yes', occurrence_id: OCC })).status, 201); assert.equal((await got(s)).length, 4);
});

test('a repeat overwrites itself, without reading first; anything that differs is its own record', async () => {
  const s = store(); let reads = 0; const get = s.ANSWERS.get; s.ANSWERS.get = async (k) => { reads++; return get(k); };
  for (let i = 0; i < 5; i++) await post(s, body()); await post(s, body({ answer: ' Yes ', note: null })); assert.equal(reads, 0); assert.equal(s.m.size, 1);
  for (const o of [{ answer: 'No' }, { note: 'changed' }, { occurrence_id: 'RR-CMT-014@2026-02-12' }, { occurrence_id: undefined }, { request_id: 'b'.repeat(32) }, { id: 'RR-CMT-015', occurrence_id: 'RR-CMT-015@2026-01-12' }]) await post(s, body(o));
  assert.equal(s.m.size, 7, 'one request id can never replace a different answer'); assert.equal((await got(s)).length, 7);
  const t = store(); await post(t, body({ answer: 'Yes', note: 'a' })); await post(t, body({ answer: 'Yes\na', note: '' })); assert.equal(t.m.size, 2, 'answer and note are not run together');
  await post(t, body({ answer: 'Yes\na', note: 'b' })); await post(t, body({ answer: 'Yes', note: 'a\nb' })); assert.equal(t.m.size, 4);
  const u = store(); await post(u, body({ occurrence_id: undefined })); await post(u, body({ occurrence_id: undefined, id: 'RR-CMT-015' })); assert.equal(u.m.size, 2);
  for (const k of s.m.keys()) assert.ok(new TextEncoder().encode(k).length <= 512);
});

test('ids are validated strictly', async () => {
  const s = store(); const bad = async (o, error) => { const r = await post(s, body(o)); assert.equal(r.status, 400, JSON.stringify(o)); assert.equal((await r.json()).error, error); };
  for (const v of [null, '', 5, true, {}, [], [RID], 'a'.repeat(31), 'a'.repeat(33), 'A'.repeat(32), 'g'.repeat(32), `${RID}\n`, ` ${RID.slice(1)}`, `${'a'.repeat(30)}:x`]) await bad({ request_id: v }, 'request_id');
  for (const v of [null, '', 5, true, {}, [], [OCC], 'RR-CMT-014', 'RR-CMT-015@2026-01-12', 'RR-CMT-014@2026-02-30', 'RR-CMT-014@2026-13-01', 'RR-CMT-014@2026-1-2', 'RR-CMT-014@2026-01-12T17:00:00Z', `${OCC} `, `${OCC}\n`, ` ${OCC}`, 'rr-cmt-014@2026-01-12', 'RR-CMT-014@0000-00-00', 'RR-CMT-014@0000-01-01', 'RR-CMT-014@+010000-01', 'RR-CMT-014@-000001-01', 'RR-CMT-014@-00001-1-1']) await bad({ occurrence_id: v }, 'occurrence_id');
  assert.equal(s.m.size, 0); assert.equal(validate(body()), null); assert.equal(validate(body({ occurrence_id: 'RR-CMT-014@2028-02-29' })), null); assert.equal(validate([]), 'body');
  await bad({ id: 'RR-CMT-014\n' }, 'id');
});

test('answers are listed oldest first, whatever their keys, across pages', async () => {
  const s = store(); const put = (k, at) => s.m.set(k, JSON.stringify({ id: 'RR-CMT-014', answer: k, note: '', at }));
  put('a:r:1', '2026-01-03T00:00:00.000Z'); put('a:2026-01-02T00:00:00.000Z:RR-CMT-014', '2026-01-02T00:00:00.000Z'); put('a:r:0', '2026-01-04T00:00:00.000Z'); put('a:z', '2026-01-01T00:00:00.000Z'); put('a:y', '2026-01-05T00:00:00.000Z');
  assert.deepEqual((await got(s)).map((a) => a.at.slice(8, 10)), ['01', '02', '03', '04', '05']);
});

test('an answer needs something visible', async () => { const s = store(); for (const answer of ['​', '⁠﻿', '­', '‍ ‌']) { const r = await post(s, body({ answer })); assert.equal(r.status, 400); assert.equal((await r.json()).error, 'answer'); } for (const answer of ['É', '?', '\u{1F44D}', '5']) assert.equal((await post(s, body({ answer }))).status, 201); });
test('one unreadable stored value does not hide the others, and is counted', async () => { const s = store(); await post(s, body()); for (const [k, v] of [['a:x', '{'], ['a:y', 'null'], ['a:z', '5']]) s.m.set(k, v); const j = await (await onRequestGet({ env: s })).json(); assert.equal(j.answers.length, 1); assert.equal(j.unreadable, 3); const t = store(); assert.equal((await (await onRequestGet({ env: t })).json()).unreadable, 0); });
test('a store that refuses to write is never a recorded answer', async () => { const s = store(); s.ANSWERS.put = async () => { throw new Error('429'); }; const r = await post(s, body()); assert.equal(r.status, 503); assert.deepEqual(await r.json(), { stored: false }); });
test('two answers of the old shape in the same millisecond are both kept', async () => {
  const s = store(); const real = globalThis.Date; const at = new real('2026-01-10T12:00:00.000Z'); globalThis.Date = class extends real { constructor(...a) { super(...(a.length ? a : [at])); } };
  try { for (const b of [{ answer: 'Yes' }, { answer: 'No' }, { answer: 'Yes', note: 'n' }, { answer: 'Yes', occurrence_id: OCC }, { answer: 'Yes' }]) assert.equal((await post(s, { id: 'RR-CMT-014', ...b })).status, 201); } finally { globalThis.Date = real; }
  assert.equal(s.m.size, 5, 'without a request id every tap is its own answer'); assert.equal((await got(s)).length, 5);
});
test('an answer that is listed but cannot be read yet makes the result incomplete, never absent', async () => {
  for (const v of [null, undefined, '', ' ']) { const s = store(); await post(s, body()); const get = s.ANSWERS.get; s.m.set('a:late', 'x'); s.ANSWERS.get = async (k) => (k === 'a:late' ? v : get(k)); const j = await (await onRequestGet({ env: s })).json(); assert.equal(j.answers.length, 1); assert.equal(j.unreadable, 1, JSON.stringify(v)); assert.equal(j.complete, false); }
  const s = store(); await post(s, body()); const j = await (await onRequestGet({ env: s })).json(); assert.equal(j.complete, true); const t = store(); await post(t, body()); t.ANSWERS.get = async () => { throw new Error('lag'); }; const k = await (await onRequestGet({ env: t })).json(); assert.deepEqual([k.answers.length, k.unreadable, k.complete], [0, 1, false]);
});

// ---- notes
const noteOf = (o) => ({ id: 'RR-CMT-014', kind: 'note', note: 'Call me.', request_id: RID, occurrence_id: OCC, ...o });
test('a note is stored under its own id, so nothing that looks for an answer to the card can find it', async () => { const s = store(); await post(s, body()); assert.equal((await post(s, noteOf())).status, 201); const as = await got(s); assert.equal(as.length, 1, 'a count of answers has no notes in it'); const l = await (await onRequestGet({ env: s })).json(); assert.equal(l.notes.length, 1); const n = l.notes[0]; assert.deepEqual(Object.keys(n).sort(), ['about', 'answer', 'at', 'id', 'identity', 'kind', 'note', 'occurrence_id', 'request_id', 'via']); assert.equal(n.id, 'RR-CMT-014/note'); assert.equal(n.about, 'RR-CMT-014'); assert.equal(n.answer, 'Note'); assert.equal(n.note, 'Call me.'); assert.equal(as[0].id, 'RR-CMT-014'); assert.equal(l.complete, true); });
test('the same note sent again is one; another text, card, occurrence or request is another; it never replaces an answer', async () => { const s = store(); await post(s, body()); for (let i = 0; i < 3; i++) await post(s, noteOf()); await post(s, noteOf({ note: ' Call me. ' })); assert.equal(s.m.size, 2); for (const o of [{ note: 'Other.' }, { request_id: 'b'.repeat(32) }, { occurrence_id: 'RR-CMT-014@2026-02-12' }, { occurrence_id: undefined }, { id: 'RR-CMT-015', occurrence_id: 'RR-CMT-015@2026-01-12' }]) await post(s, noteOf(o)); assert.equal(s.m.size, 7); });
test('a note needs its text and its request id, and is nothing else', async () => { for (const [o, e] of [[{ note: '' }, 'note'], [{ note: ' \n' }, 'note'], [{ note: '​' }, 'note'], [{ note: undefined }, 'note'], [{ note: null }, 'note'], [{ note: 5 }, 'note'], [{ note: ['x'] }, 'note'], [{ note: 'x'.repeat(2001) }, 'note'], [{ request_id: undefined }, 'request_id'], [{ request_id: 'x' }, 'request_id'], [{ answer: 'Yes' }, 'answer'], [{ answer: '' }, 'answer'], [{ answer: null }, 'answer'], [{ kind: 'answer' }, 'kind'], [{ kind: '' }, 'kind'], [{ kind: null }, 'kind'], [{ kind: ['note'] }, 'kind'], [{ id: 'RR-CMT-014/note' }, 'id'], [{ occurrence_id: 'RR-CMT-015@2026-01-12' }, 'occurrence_id']]) { const s = store(); const r = await post(s, noteOf(o)); assert.equal(r.status, 400, JSON.stringify(o)); assert.equal((await r.json()).error, e, JSON.stringify(o)); assert.equal(s.m.size, 0); } assert.equal((await post(store(), noteOf({ note: 'x'.repeat(2000) }))).status, 201); assert.equal((await post(store(), noteOf({ occurrence_id: undefined }))).status, 201); });
test('a note that could not be stored is not stored', async () => { const s = store(); s.ANSWERS.put = async () => { throw new Error('limit'); }; const r = await post(s, noteOf()); assert.equal(r.status, 503); assert.deepEqual(await r.json(), { stored: false }); });
test('the page asks whether answers can be recorded without listing anything', async () => { const s = store(); let lists = 0; let gets = 0; const list = s.ANSWERS.list; s.ANSWERS.list = async (o) => { lists++; return list(o); }; s.ANSWERS.get = async () => { gets++; return null; }; const ask = async (env, u = 'https://x.example/api/answers?ready=1') => { const r = await onRequestGet({ env, request: new Request(u) }); return [r.status, await r.json()]; }; assert.deepEqual(await ask(s), [200, { ready: true }]); assert.equal(lists, 0); assert.equal(gets, 1); s.ANSWERS.get = async () => { throw new Error('down'); }; assert.deepEqual(await ask(s), [503, { ready: false }]); assert.equal((await ask({}))[0], 503); for (const u of ['https://x.example/api/answers', 'https://x.example/api/answers?ready', 'https://x.example/api/answers?ready=0', 'https://x.example/api/answers?x=1']) { const t = store(); await post(t, body()); const [st, b] = await ask(t, u); assert.equal(st, 200); assert.equal(b.answers.length, 1, u); } });
test('notes are listed oldest first, apart from the answers, and an unreadable one counts as before', async () => { const s = store(); await post(s, noteOf({ note: 'B', request_id: 'b'.repeat(32) })); for (const [k, v] of [['a:z:1', JSON.stringify({ id: 'RR-CMT-014/note', kind: 'note', answer: 'Note', note: 'A', at: '2026-01-01T00:00:00.000Z' })], ['a:x', '{']]) s.m.set(k, v); const l = await (await onRequestGet({ env: s })).json(); assert.deepEqual(l.notes.map((n) => n.note), ['A', 'B']); assert.deepEqual(l.answers, []); assert.equal(l.unreadable, 1); assert.equal(l.complete, false); });

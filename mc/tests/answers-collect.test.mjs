import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync } from '../tools/temp.mjs';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const TOOL = new URL('../tools/collect-answers.mjs', import.meta.url).pathname; const RID = 'a'.repeat(32);
const rec = (o) => ({ id: 'RR-CMT-014', answer: 'Yes', note: '', at: '2026-01-10T12:00:00.000Z', via: 'mission-control', identity: 'site-password holder (not individually verified)', ...o });
const file = (text) => { const f = join(mkdtempSync(join(tmpdir(), 'mcca-')), 'answers.jsonl'); if (text !== undefined) writeFileSync(f, text); return f; };
const run = (f, input) => spawnSync('node', [TOOL, f], { input: typeof input === 'string' ? input : JSON.stringify({ answers: input }), encoding: 'utf8' });
const lines = (f) => readFileSync(f, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));

test('both ids are kept, every field as stored', () => { const f = file(''); const a = rec({ request_id: RID, occurrence_id: 'RR-CMT-014@2026-01-12' }); const r = run(f, [a]); assert.equal(r.status, 0); assert.deepEqual(lines(f), [a]); assert.equal(r.stdout, 'NEW_ANSWER 2026-01-10T12:00:00.000Z RR-CMT-014: Yes\n'); });
test('a repeat that overwrote itself is not news; anything different is', () => {
  const f = file(''); const a = rec({ request_id: RID }); run(f, [a]); const again = run(f, [rec({ request_id: RID, at: '2026-01-10T12:05:00.000Z' })]); assert.equal(again.stdout, ''); assert.equal(lines(f).length, 1);
  for (const o of [{ answer: 'No' }, { note: 'x' }, { occurrence_id: 'RR-CMT-014@2026-01-12' }, { id: 'RR-CMT-015' }, { request_id: 'b'.repeat(32) }]) assert.match(run(f, [rec({ request_id: RID, ...o })]).stdout, /^NEW_ANSWER/, JSON.stringify(o)); assert.equal(lines(f).length, 6);
});
test('two answers in the same millisecond are both kept; the old shape is recognised again', () => {
  const f = file(''); run(f, [rec(), rec({ id: 'RR-CMT-015' }), rec({ answer: 'No' })]); assert.equal(lines(f).length, 3); assert.equal(run(f, [rec(), rec({ answer: 'No' })]).stdout, ''); const g = file(''); run(g, [rec(), rec(), rec({ request_id: RID }), rec({ request_id: RID, at: '2026-01-10T12:09:00.000Z' })]); assert.equal(lines(g).length, 2); assert.equal(lines(f).length, 3);
});
test('new answers are appended oldest first, and earlier lines are never rewritten', () => {
  const old = `${JSON.stringify(rec({ at: '2026-01-01T00:00:00.000Z' }))}`; const f = file(old); run(f, [rec({ at: '2026-01-03T00:00:00.000Z' }), rec({ at: '2026-01-02T00:00:00.000Z' })]);
  assert.ok(readFileSync(f, 'utf8').startsWith(`${old}\n`)); assert.deepEqual(lines(f).map((x) => x.at.slice(8, 10)), ['01', '02', '03']);
});
test('text from a person cannot forge another line', () => { const f = file(''); const r = run(f, [rec({ answer: 'Yes\nNEW_ANSWER fake', note: 'a\r\n\u2028NEW_ANSWER x\u001b[2J' })]); assert.equal(r.stdout.split('\n').filter(Boolean).length, 1); assert.doesNotMatch(r.stdout, /[\u0000-\u0009\u000b-\u001f\u2028\u2029]/); assert.equal(lines(f)[0].answer, 'Yes\nNEW_ANSWER fake'); });
test('a missing file is created; an unreadable source or file writes nothing and fails', () => {
  const f = join(mkdtempSync(join(tmpdir(), 'mccb-')), 'n.jsonl'); assert.equal(run(f, [rec()]).status, 0); assert.ok(existsSync(f)); assert.equal(run(file(''), []).status, 0);
  for (const bad of ['', '{', '[]', 'null', '{}', '{"answers":{}}', '{"answers":null}', '<html>']) { const g = file('{"id":"keep"}\n'); const r = run(g, bad); assert.equal(r.status, 1, bad); assert.match(r.stderr, /^collect-answers: the source/, bad); assert.equal(readFileSync(g, 'utf8'), '{"id":"keep"}\n'); }
  const g = file('not json\n'); assert.equal(run(g, [rec()]).status, 1); assert.equal(readFileSync(g, 'utf8'), 'not json\n'); assert.equal(spawnSync('node', [TOOL], { input: '{"answers":[]}' }).status, 1);
});
test('an unreadable record is reported and does not hide the others', () => {
  for (const bad of [null, 5, 'x', [], {}, rec({ at: undefined }), rec({ at: 'x' }), rec({ id: 5 }), rec({ answer: null })]) { const f = file(''); const r = run(f, [bad, rec()]); assert.equal(r.status, 2, JSON.stringify(bad)); assert.match(r.stderr, /incomplete: 1 record could not be read/); assert.equal(lines(f).length, 1); }
});

test('phone Yes, laptop No, phone Yes again: the record ends on Yes, and plain repeats stay quiet', () => {
  const f = file(''); const yes = (at) => rec({ request_id: RID, at: `2026-01-10T12:0${at}:00.000Z` }); const no = rec({ answer: 'No', request_id: 'b'.repeat(32), at: '2026-01-10T12:05:00.000Z' });
  run(f, [yes(0)]); run(f, [yes(0), no]); assert.equal(run(f, [yes(0), no]).stdout, ''); const r = run(f, [no, yes(9)]); assert.match(r.stdout, /Yes/); assert.equal(lines(f).at(-1).answer, 'Yes'); assert.equal(run(f, [no, yes(9)]).stdout, ''); assert.equal(lines(f).length, 3);
  // Another occurrence's answer is not a change of mind about this one, and an older time never counts.
  const g = file(''); const o = (n, x) => rec({ occurrence_id: `RR-CMT-014@2026-0${n}-12`, ...x }); run(g, [o(1, { request_id: RID, at: '2026-01-10T12:00:00.000Z' }), o(2, { answer: 'No', request_id: 'b'.repeat(32), at: '2026-01-10T12:05:00.000Z' })]);
  assert.equal(run(g, [o(1, { request_id: RID, at: '2026-01-10T12:09:00.000Z' })]).stdout, ''); const h = file(''); run(h, [no, yes(0)]); assert.equal(run(h, [yes(1)]).stdout, '');
  const k = file(''); run(k, [yes(0)]); assert.equal(run(k, [yes(3), no, yes(9)].map((x) => x)).stdout.split('\n').filter(Boolean).length, 2); assert.equal(lines(k).at(-1).answer, 'Yes');
});
test('answers the API could not read are reported, never silent', () => { const f = file(''); const r = run(f, JSON.stringify({ answers: [rec()], unreadable: 2 })); assert.equal(r.status, 2); assert.match(r.stderr, /incomplete: 2 records could not be read/); assert.equal(lines(f).length, 1); const q = run(file(''), JSON.stringify({ answers: [], complete: false })); assert.equal(q.status, 2); assert.match(q.stderr, /incomplete/); for (const complete of [true, undefined]) assert.equal(run(file(''), JSON.stringify({ answers: [], complete })).status, 0); });
test('newest wins across both shapes of the same ask, and a different occurrence is never replaced', () => {
  const O = 'RR-CMT-014@2026-01-12'; const t = (m) => `2026-01-10T12:0${m}:00.000Z`; const A = { request_id: RID }; const B = { request_id: 'b'.repeat(32) };
  for (const [one, two] of [[{}, { occurrence_id: O }], [{ occurrence_id: O }, {}]]) { const f = file(''); run(f, [rec({ ...A, ...one, at: t(0) })]); run(f, [rec({ ...B, ...two, answer: 'No', at: t(3) })]); const r = run(f, [rec({ ...A, ...one, at: t(6) }), rec({ ...B, ...two, answer: 'No', at: t(3) })]); assert.match(r.stdout, /Yes/, JSON.stringify(one)); assert.equal(lines(f).at(-1).answer, 'Yes'); assert.equal(run(f, [rec({ ...A, ...one, at: t(6) })]).stdout, ''); }
  // Two named occurrences are two questions: neither makes the other's answer news, with or without an old-shape answer about both.
  const f = file(''); const o1 = rec({ ...A, occurrence_id: O, at: t(0) }); const o2 = rec({ ...B, answer: 'No', occurrence_id: 'RR-CMT-014@2026-02-12', at: t(3) }); run(f, [o1, o2]); assert.equal(run(f, [{ ...o1, at: t(6) }, o2]).stdout, ''); assert.equal(lines(f).length, 2);
  const g = file(''); run(g, [rec({ ...A, at: t(0) })]); assert.equal(run(g, [rec({ ...B, id: 'RR-CMT-015', answer: 'No', at: t(3) }), rec({ ...A, at: t(6) })]).stdout.split('\n').filter(Boolean).length, 1, 'another ask is no rival');
});

const N = (o) => rec({ id: 'RR-CMT-014/note', about: 'RR-CMT-014', kind: 'note', answer: 'Note', note: 'Call me.', request_id: 'c'.repeat(32), at: '2026-01-10T12:05:00.000Z', ...o }); const both = (f, answers, notes) => run(f, JSON.stringify({ answers, notes, unreadable: 0, complete: true }));
test('notes are news of their own kind, never NEW_ANSWER, and never change which answer is the newest', () => { const f = file(''); const yes = rec({ request_id: RID, at: '2026-01-10T12:00:00.000Z' }); both(f, [yes], []); const r = both(f, [yes], [N()]); assert.equal(r.stdout, 'NEW_NOTE 2026-01-10T12:05:00.000Z RR-CMT-014: Call me.\n'); assert.equal(both(f, [{ ...yes, at: '2026-01-10T12:09:00.000Z' }], [N()]).stdout, '', 'a repeat of the answer is no change of mind'); assert.equal(both(f, [yes], [N({ at: '2026-01-10T12:07:00.000Z' })]).stdout, '', 'the same note again'); assert.equal(both(f, [yes], [N(), N({ note: 'Two.', request_id: 'd'.repeat(32), at: '2026-01-10T12:08:00.000Z' })]).stdout, 'NEW_NOTE 2026-01-10T12:08:00.000Z RR-CMT-014: Two.\n'); const newest = {}; for (const a of lines(f)) if (!newest[a.id] || a.at >= newest[a.id].at) newest[a.id] = a; assert.equal(newest['RR-CMT-014'].answer, 'Yes', 'as the page is built'); assert.equal(lines(f).length, 3); assert.ok(lines(f).slice(1).every((x) => x.kind === 'note')); });
test('answers and notes of one read are kept oldest first; the old API, with no list of notes, works', () => { const f = file(''); const r = both(f, [rec({ at: '2026-01-10T12:06:00.000Z' })], [N()]); assert.deepEqual(r.stdout.split('\n').map((l) => l.split(' ')[0]), ['NEW_NOTE', 'NEW_ANSWER', '']); assert.equal(run(file(''), [rec()]).status, 0); });
test('what is no note in the list of notes, and a note among the answers, is reported and not taken for an answer', () => { for (const bad of [null, 5, {}, N({ kind: undefined }), N({ kind: 'Note' }), N({ id: 'RR-CMT-014' }), N({ id: 'x/note' }), N({ about: 'RR-CMT-015' }), N({ about: undefined }), N({ note: '' }), N({ note: 5 }), N({ at: 'x' })]) { const f = file(''); const r = both(f, [rec()], [bad]); assert.equal(r.status, 2, JSON.stringify(bad)); assert.equal(lines(f).length, 1); } for (const bad of [N(), rec({ kind: 'note' }), rec({ kind: 'x' })]) { const f = file(''); const r = both(f, [bad, rec()], []); assert.equal(r.status, 2, JSON.stringify(bad)); assert.equal(lines(f).length, 1); } for (const notes of [null, {}, 'x', 5]) { const g = file('{"id":"keep"}\n'); const r = both(g, [rec()], notes); assert.equal(r.status, 1, JSON.stringify(notes)); assert.match(r.stderr, /^collect-answers: the source has no list of notes/); assert.equal(readFileSync(g, 'utf8'), '{"id":"keep"}\n'); } });
test('text in a note cannot forge another line', () => { const r = both(file(''), [], [N({ note: 'a\nNEW_ANSWER x RR-CMT-014: Yes b' })]); assert.equal(r.stdout.trim().split('\n').length, 1); assert.match(r.stdout, /^NEW_NOTE /); });
test('a note is known by its identity: sent again, with another in between or after a later one, it is no third row and no second announcement', () => { const f = file(''); const a = (t) => N({ note: 'One.', request_id: 'a'.repeat(32), at: `2026-01-10T12:0${t}:00.000Z` }); const b = (t) => N({ note: 'Two.', request_id: 'b'.repeat(32), at: `2026-01-10T12:0${t}:00.000Z` }); both(f, [], [a(1), b(2)]); for (const x of [[a(5), b(2)], [b(2), a(5)], [a(5), b(6)], [a(7), b(6)], [a(8)]]) assert.equal(both(f, [], x).stdout, ''); assert.equal(lines(f).length, 2); assert.match(both(f, [], [a(5), N({ note: 'One.', request_id: 'c'.repeat(32), at: '2026-01-10T12:09:00.000Z' })]).stdout, /^NEW_NOTE [^\n]*One\.\n$/, 'the same words on purpose'); const g = file(''); both(g, [], [a(1), a(1)]); assert.equal(lines(g).length, 1); });

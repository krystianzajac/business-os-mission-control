import { test } from 'node:test';
import assert from 'node:assert/strict';
import { turn, youDo, minutes, next, founderAction, about } from '../tools/fields.mjs';

const names = new Map([['agent:eng', 'Claude'], ['human:founder', 'The founder']]);
const ABSENT = [undefined, null, '', ' ', 0, 1.5, true, [], {}, ['none'], NaN, '\n'];
test('turn: founder or an id in the directory; anything else is not known', () => {
  assert.equal(turn({ turn: 'founder' }, names), 'founder'); assert.equal(turn({ turn: 'agent:eng' }, names), 'agent:eng');
  for (const v of [...ABSENT, 'Founder', 'founder ', 'agent:nobody', 'eng', 'team', 'none', 'toString', '__proto__', 'agent:eng<b>']) assert.equal(turn({ turn: v }, names), null, String(v));
  assert.equal(turn({}, names), null); assert.equal(turn(null, names), null); assert.equal(turn([], names), null);
  for (const n of [undefined, null, {}, []]) assert.equal(turn({ turn: 'agent:eng' }, n), null);
  assert.equal(turn(Object.create({ turn: 'founder' }), names), null, 'an inherited value was written by nobody');
});
test('sentences: one line, one sentence, at most 120 characters, shown as written', () => {
  for (const f of [(v) => youDo({ you_do: v }), (v) => about({ about: v }), (v) => next({ next_step: v }).step]) {
    for (const v of ['Say yes or not now.', 'Claude moves it to v1.2 today', 'Zażółć gęślą jaźń', 'x'.repeat(120), '<b>x</b>']) assert.equal(f(v), v);
    for (const v of [...ABSENT, 'x'.repeat(121), 'One. Two.', 'Is it? Yes', 'a\nb', 'a\tb', ' a', 'a ', '- a', '1. a', '2) a', '* a', `a${String.fromCodePoint(0x202e)}b`, `a${String.fromCodePoint(0x200b)}`, String.fromCodePoint(0x200b)]) assert.equal(f(v), null, JSON.stringify(v));
  }
});
test('minutes: a whole number from 1 to 480, never read out of words', () => {
  for (const v of [1, 15, 480]) assert.equal(minutes({ minutes: v }), v);
  for (const v of [...ABSENT, -1, 481, '5', '15 minutes', Infinity]) assert.equal(minutes({ minutes: v }), null, String(v));
  assert.equal(minutes({ why: '15 minutes', you_do: '5 minutes.' }), null);
});
test('next_by: a full time with zone, or exactly none; absent is not none', () => {
  for (const v of ['2026-12-01T17:00:00Z', '2026-12-01T17:00Z', '2026-12-01T17:00:00+01:00', 'none']) assert.equal(next({ next_by: v }).by, v);
  for (const v of [...ABSENT, 'None', 'none ', '2026-12-01', '2026-12-01T17:00:00', '2026-02-30T10:00:00Z', '2026-13-01T10:00:00Z', '2026-12-01T24:00:00Z', 'tomorrow', '2026-12-01T17:00:00Z ']) assert.equal(next({ next_by: v }).by, null, String(v));
});
test('next per answer: one entry for each option; a missing one is not known for that answer only, a stray one for all', () => {
  const r = { options: ['Yes', 'No'], next_step: { Yes: 'Claude does it.', No: 'Claude closes it.' }, next_by: { Yes: '2026-12-01T17:00:00Z', No: 'none' } };
  assert.deepEqual(next(r, 'Yes'), { step: 'Claude does it.', by: '2026-12-01T17:00:00Z' }); assert.deepEqual(next(r, 'No'), { step: 'Claude closes it.', by: 'none' });
  assert.deepEqual(next(r), { step: null, by: null }, 'before an answer it is not known which'); assert.deepEqual(next(r, 'Discuss'), { step: null, by: null });
  assert.equal(next({ ...r, next_step: { Yes: 'Claude does it.' } }, 'Yes').step, 'Claude does it.'); assert.equal(next({ ...r, next_step: { Yes: 'Claude does it.' } }, 'No').step, null);
  assert.equal(next({ ...r, next_step: { ...r.next_step, Maybe: 'x' } }, 'Yes').step, null); assert.equal(next({ next_step: { Yes: 'x' } }, 'Yes').step, null);
  assert.equal(next({ next_step: 'Claude does it.' }, 'Yes').step, 'Claude does it.'); assert.equal(next({ options: ['toString'], next_step: {} }, 'toString').step, null);
});
test('founder_action: none when written, an id only when exactly one open card has it', () => {
  assert.equal(founderAction({ founder_action: 'none' }, []), 'none'); assert.equal(founderAction({ founder_action: 'ASK-1' }, ['ASK-1', 'ASK-2']), 'ASK-1');
  for (const v of [...ABSENT, 'ASK-9', 'None', 'ask-1']) assert.equal(founderAction({ founder_action: v }, ['ASK-1']), null, String(v));
  assert.equal(founderAction({ founder_action: 'ASK-1' }, ['ASK-1', 'ASK-1']), null); assert.equal(founderAction({}, ['ASK-1']), null); assert.equal(founderAction({ founder_action: 'ASK-1' }), null);
});

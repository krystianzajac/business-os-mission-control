import test from 'node:test';
import assert from 'node:assert/strict';
import { needsYou } from '../tools/foryou.mjs';

const NOW = '2026-01-10T12:00:00Z';
const item = (id, o) => ({ occurrence_id: id, responsibility_id: String(id).split('@')[0], title: `T ${id}`, state: 'scheduled', due_at: `${String(id).split('@')[1]}T17:00:00Z`, acting_owner: 'human:founder', ...o });
const ask = (id, day, o) => ({ n: 1, id, kind: 'task', question: `Ask ${id}`, options: ['Done'], closes: ['Done'], due_at: `${day}T17:00:00Z`, ...o });
const miss = (id, o) => ({ level: 'action', kind: 'missed', occurrence_id: id, responsibility_id: String(id).split('@')[0], acting_owner: 'human:founder', detail: 'd', ...o });
const run = ({ asks = [], items = [], ready_open = [], exceptions = [], attention = [], schedule } = {}) => needsYou({ now: NOW, owner: 'o', asks, attention, names: new Map(), schedule, commitments: { from: NOW, to: NOW, items, ready_open, exceptions } });
const open = (m) => run(m).filter((a) => !a.answered);
const q = (m) => open(m).map((a) => a.question);
const ONE_OFF = new Map([['W', { kind: 'one_off' }]]);
const done = { answer: 'Done', at: '2026-01-09T12:00:00Z' };

test('each open occurrence is its own card', () => {
  assert.deepEqual(q({ items: [item('W@2026-01-12'), item('W@2026-01-19')] }), ['T W@2026-01-12', 'T W@2026-01-19']);
  assert.deepEqual(q({ exceptions: [miss('W@2026-01-08'), miss('W@2026-01-09')] }).length, 2);
  assert.equal(q({ exceptions: [miss('W@2026-01-08')], items: [item('W@2026-01-12')] }).length, 2);
  assert.equal(q({ items: [item('W@2026-01-12', { occurrence_id: undefined, responsibility_id: undefined }), item('W@2026-01-12', { occurrence_id: undefined, responsibility_id: undefined, title: 'Other' })] }).length, 2);
});

test('an exception and the item of the same occurrence are one card that shows every flag', () => {
  const r = open({ items: [item('W@2026-01-12', { state: 'completed' })], exceptions: [miss('W@2026-01-12', { kind: 'completed_without_evidence' }), miss('W@2026-01-12', { kind: 'silent_change' })] });
  assert.equal(r.length, 1); assert.deepEqual(r[0].flags.map((f) => f.kind), ['completed_without_evidence', 'silent_change']);
  // No occurrence named: each stands alone.
  assert.equal(q({ exceptions: [miss(null, { kind: 'owner_without_deputy', responsibility_id: 'W' }), miss(null, { kind: 'owner_without_deputy', responsibility_id: 'X' })] }).length, 2);
});

test('a missed occurrence never borrows the title or due date of the next one', () => {
  const [m] = open({ exceptions: [miss('W@2026-01-08')], items: [item('W@2026-01-12', { title: 'W next' })] }).filter((a) => a.flags && a.flags.length);
  assert.equal(m.question, 'W'); assert.equal(m.due_at, '2026-01-08');
  const [own] = open({ exceptions: [miss('W@2026-01-12')], items: [item('W@2026-01-12', { title: 'Own' })] });
  assert.equal(own.question, 'Own'); assert.equal(own.due_at, '2026-01-12T17:00:00Z');
});

test('a card covers only its own occurrence', () => {
  assert.deepEqual(q({ asks: [ask('W', '2026-01-12')], items: [item('W@2026-01-12')] }), ['Ask W']);
  assert.deepEqual(q({ asks: [ask('W', '2026-01-12')], items: [item('W@2026-01-12'), item('W@2026-01-19')] }), ['Ask W', 'T W@2026-01-19']);
  assert.deepEqual(q({ asks: [ask('W', '2026-01-08')], exceptions: [miss('W@2026-01-08')] }), ['Ask W']);
  assert.equal(q({ asks: [ask('W', '2026-01-12')], exceptions: [miss('W@2026-01-08')] }).length, 2);
  assert.deepEqual(q({ asks: [ask('W', '2026-01-19', { occurrence_id: 'W@2026-01-12' })], items: [item('W@2026-01-12'), item('W@2026-01-19')] }), ['Ask W', 'T W@2026-01-19']);
  assert.equal(q({ asks: [ask('W', 'x')], items: [item('W@2026-01-12', { due_at: 'x' })] }).length, 2);
});

test('an answered card never hides another occurrence', () => {
  assert.deepEqual(q({ schedule: ONE_OFF, asks: [ask('W', '2026-01-12', { answered: done })], items: [item('W@2026-01-12'), item('W@2026-01-19')] }), ['T W@2026-01-19']);
  assert.deepEqual(q({ schedule: ONE_OFF, asks: [ask('W', '2026-01-12', { answered: done })], items: [item('W@2026-01-12')] }), []);
});

test('an answer closes a card only when it is proven to be for this occurrence', () => {
  const a = (answered, o) => ({ asks: [ask('W', '2026-01-12', { answered, ...o })], items: [item('W@2026-01-12')] });
  // Answers are stored by responsibility, so a repeating one may be answered by last month's tap.
  for (const schedule of [undefined, new Map(), new Map([['W', { kind: 'calendar', rrule: 'FREQ=MONTHLY' }]])]) {
    const r = run({ ...a(done), schedule }); assert.equal(r.filter((x) => !x.answered).length, 1); assert.deepEqual(r[0].earlier, done); assert.match(r[0].because, /earlier occurrence/);
  }
  assert.equal(q({ ...a({ ...done, occurrence_id: 'W@2026-01-12' }, { occurrence_id: 'W@2026-01-12' }) }).length, 0);
  assert.equal(q({ ...a({ ...done, occurrence_id: 'W@2025-12-12' }, { occurrence_id: 'W@2026-01-12' }), schedule: ONE_OFF }).length, 1);
  assert.equal(q({ ...a('yes'), schedule: ONE_OFF }).length, 1);
  assert.equal(q({ ...a({}), schedule: ONE_OFF }).length, 1);
});

test('an answer closes a card only when the record lists it, whatever its wording', () => {
  const closes = (answer, list, o = {}) => q({ schedule: ONE_OFF, asks: [ask('W', '2026-01-12', { options: ['Yes', 'No', 'Discuss', 'Done'], closes: list, answered: { answer, at: NOW }, ...o })], items: [item('W@2026-01-12')] }).length === 0;
  for (const kind of ['task', 'decision', undefined]) { assert.equal(closes('Yes', ['Yes'], { kind }), true); assert.equal(closes('No', ['Yes'], { kind }), false); assert.equal(closes('Done', ['Yes'], { kind }), false); }
  // The wording decides nothing: only the list does.
  assert.equal(closes('Discuss', ['Discuss']), true); assert.equal(closes("Let's do it now", ["Let's do it now"]), true);
  for (const a of ['Discuss', 'Discuss first', "Let's do it now", 'Let’s do it now.', 'Later', 'Not now', 'Need help', 'Done', 'Yes']) for (const l of [undefined, null, [], {}, 'Done', 'Yes', [5], [null], [''], ['  '], [['Yes']]]) assert.equal(closes(a, l), false, `${a} ${JSON.stringify(l)}`);
  const noList = ask('W', '2026-01-12', { answered: done }); delete noList.closes; assert.equal(q({ schedule: ONE_OFF, asks: [noList], items: [item('W@2026-01-12')] }).length, 1);
  // Case, spaces and apostrophes are not differences; anything else is.
  for (const a of ["It's mine, keep it", 'it’s mine, keep it', "  IT'S  MINE, keep\tit ", 'Itʼs mine, keep it', 'It`s mine, keep it', 'It‘s mine, keep it']) { assert.equal(closes(a, ["It's mine, keep it"]), true, a); assert.equal(closes("It's mine, keep it", [a]), true, a); }
  for (const a of ["It's mine keep it", "It's mine, keep it.", "It's mine, keep", 'Its mine, keep it', "It's mine, keep it too"]) assert.equal(closes(a, ["It's mine, keep it"]), false, a);
  for (const a of ['', '   ', null, undefined, 5, ['Yes'], {}]) assert.equal(closes(a, ['Yes', '', '   ', null, 5]), false, String(a));
});

test('a moved occurrence keeps its flags: the answered card stays open', () => {
  const r = (x) => run({ schedule: ONE_OFF, asks: [ask('W', '2026-01-20', { answered: done })], ...x }).find((a) => a.id === 'W');
  const moved = item('W@2026-01-12', { due_at: '2026-01-20T17:00:00Z' }); const flag = miss('W@2026-01-12', { kind: 'silent_change' });
  assert.ok(r({ items: [moved] }).answered); assert.equal(r({ items: [moved], exceptions: [flag] }).answered, null); assert.equal(r({ ready_open: [moved], exceptions: [flag] }).answered, null);
  assert.ok(r({ items: [moved, item('W@2026-01-19')], exceptions: [miss('W@2026-01-19', { kind: 'silent_change' })] }).answered, 'a flag on another occurrence is its own row');
  assert.equal(r({ ready_open: [item('W@2026-01-12', { due_at: '2026-01-20T17:00:00Z', state: 'missed' })] }).answered, null);
});

test('ready work for a person shows whatever its due date, once, and its title is its own', () => {
  for (const state of ['scheduled', 'due', 'running', 'blocked', 'awaiting_authority', 'missed', 'unknown', 'completed']) assert.deepEqual(q({ ready_open: [item('F@2026-02-20', { state })] }), ['T F@2026-02-20'], state);
  assert.deepEqual(q({ ready_open: [item('F@2026-02-20')], items: [item('F@2026-02-20')] }), ['T F@2026-02-20']);
  assert.deepEqual(q({ ready_open: [item('F@2026-02-20'), item('G@2026-02-25')], items: [item('H@2026-01-12')] }).length, 3);
  assert.deepEqual(q({ ready_open: [item('F@2026-02-20', { acting_owner: 'agent:eng' })] }), []);
  assert.deepEqual(q({ ready_open: [item('F@2026-02-20', { title: null })] }), ['F']); assert.equal(q({ ready_open: [item('a', { occurrence_id: null, responsibility_id: null, title: null }), item('b', { occurrence_id: null, responsibility_id: null, title: null })] }).length, 2);
  assert.deepEqual(q({ asks: [ask('F', '2026-02-20')], ready_open: [item('F@2026-02-20')] }), ['Ask F']); assert.equal(q({ schedule: new Map([['F', { kind: 'one_off' }]]), asks: [ask('F', '2026-02-20', { answered: done })], ready_open: [item('F@2026-02-20')] }).length, 0);
});

test('work Connect keeps listed although its state is closed stays open here', () => {
  for (const kind of ['duplicate', 'completed_without_evidence']) for (const state of ['completed', 'cancelled', 'superseded']) assert.equal(q({ items: [item('W@2026-01-12', { state })], exceptions: [miss('W@2026-01-12', { kind, acting_owner: 'agent:eng' })] }).length, 1, `${kind} ${state}`);
  assert.equal(q({ items: [item('W@2026-01-12', { state: 'cancelled' })] }).length, 0);
});

test('an answered card stays open, with its answer, when the item is missed, overdue or flagged', () => {
  const r = (x, o = {}) => run({ schedule: ONE_OFF, asks: [ask('W', '2026-01-12', { answered: done, ...o })], items: [item('W@2026-01-12')], ...x }).find((a) => a.id === 'W');
  assert.ok(r({}).answered);
  for (const [why, x, o] of [['missed state', { items: [item('W@2026-01-12', { state: 'missed' })] }], ['overdue', { items: [] }, { due_at: '2026-01-10T11:59:59Z' }], ['no due date', { items: [] }, { due_at: undefined }], ['bad due date', { items: [] }, { due_at: '5' }],
    ['flag on the occurrence', { exceptions: [miss('W@2026-01-12', { kind: 'stalled' })] }], ['flag owned by an agent', { exceptions: [miss('W@2026-01-12', { acting_owner: 'agent:eng' })] }], ['flag with no owner', { exceptions: [miss('W@2026-01-12', { acting_owner: null })] }], ['unrecognised flag', { exceptions: [miss('W@2026-01-12', { kind: 'brand_new' })] }],
    ['flag on the responsibility', { exceptions: [miss(null, { responsibility_id: 'W', kind: 'owner_without_deputy' })] }], ['flag named by occurrence id', { exceptions: [miss('W@other')] }, { occurrence_id: 'W@other', answered: { ...done, occurrence_id: 'W@other' } }]]) {
    const c = r(x, o); assert.equal(c.answered, null, why); assert.equal(c.earlier.answer, 'Done', why); assert.ok(c.because, why);
  }
  for (const x of [{ exceptions: [miss('X@2026-01-12')] }, { exceptions: [miss('W@2026-01-08')] }, { items: [item('W@2026-01-12'), item('X@2026-01-12', { state: 'missed' }), item('W@2026-01-08', { state: 'missed' })] }, { schedule: new Map([['W', { kind: 'fixed_date' }]]) }, { exceptions: [miss('W@2026-01-12', { level: 'info', kind: 'not_automated' })] }]) assert.ok(r(x).answered);
  assert.ok(r({ items: [] }, { due_at: '2026-01-10' }).answered, 'due today is not overdue');
});

test('a GitHub decision is covered only by an open card that names its exact comment or message id, never by its issue', () => {
  const C = 'https://github.com/o/r/issues/5#issuecomment-77';
  const d = (o) => ({ title: 'D', source: 'envelope', message_id: 'CC-ABC-001', url: C, since: NOW, ...o });
  const one = (dec, card, m = {}) => q({ schedule: ONE_OFF, attention: [].concat(dec), asks: [ask('W', '2026-01-12', card)], ...m });
  assert.deepEqual(one(d(), { ref: 'CC-ABC-001' }), ['Ask W']); assert.deepEqual(one(d(), { ref: C }), ['Ask W']);
  for (const ref of ['r#5', 'o/r#5', 'https://github.com/o/r/issues/5', 'CC-ABC-00', 'CC-ABC-0011', 'cc-abc-001', ' CC-ABC-001', `${C}8`, C.slice(0, -1), '', null, undefined, 5, ['CC-ABC-001']]) assert.deepEqual(one(d(), { ref }), ['Ask W', 'D'], String(ref));
  for (const ref of ['r#5', 'o/r#5', 'https://github.com/o/r/issues/5']) assert.deepEqual(one(d({ source: 'label', message_id: undefined, url: 'https://github.com/o/r/issues/5' }), { ref }), ['Ask W', 'D'], `label ${ref}`);
  assert.deepEqual(one(d({ message_id: undefined, url: undefined }), { ref: undefined }), ['Ask W', 'D']); assert.deepEqual(one(d({ message_id: '', url: '' }), { ref: '' }), ['Ask W', 'D']);
  assert.deepEqual(one([d(), d({ title: 'Other', url: C.replace('77', '78') })], { ref: 'CC-ABC-001' }), ['Ask W', 'D', 'Other'], 'one id used twice names neither');
  assert.deepEqual(one([d(), d({ title: 'Other', message_id: 'CC-ABC-002', url: C.replace('77', '78') })], { ref: 'CC-ABC-001' }), ['Ask W', 'Other']);
  assert.deepEqual(one(d(), { ref: 'CC-ABC-001', answered: done }), ['D'], 'an answered card hides nothing');
  assert.deepEqual(q({ items: [item('W@2026-01-12', { acting_owner: 'agent:eng' })] }), []);
});

test('a raised decision says since when in plain words, and an unreadable time is not guessed', () => {
  const why = (since) => run({ attention: [{ title: 'D', source: 'label', url: 'https://github.com/o/r/issues/5', since }] })[0].why;
  assert.equal(why('2026-01-08T12:00:00Z'), 'On GitHub since Thu 8 Jan'); assert.equal(why('2026-01-10T01:00:00Z'), 'On GitHub since today'); for (const s of [undefined, null, '5', 'x']) assert.equal(why(s), 'On GitHub since an unknown date');
});

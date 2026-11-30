import test from 'node:test';
import assert from 'node:assert/strict';
import { answerClient } from '../tools/answers-client.mjs';

class El {
  constructor(o = {}) { Object.assign(this, { dataset: {}, textContent: '', className: '', disabled: false, value: '', kids: [], classes: new Set(), on: {} }, o);
    this.classList = { add: (c) => this.classes.add(c), remove: (c) => this.classes.delete(c), contains: (c) => this.classes.has(c) }; }
  appendChild(k) { this.kids.push(k); } setAttribute(k, v) { (this.attrs ||= {})[k] = v; } addEventListener(t, f) { this.on[t] = f; }
}
const tick = async (n = 12) => { for (let i = 0; i < n; i++) await Promise.resolve(); await new Promise((r) => setImmediate(r)); };
const resp = (status, body, o = {}) => ({ status, ok: status >= 200 && status < 300, redirected: false, json: async () => { if (body === undefined) throw new Error('not json'); return body; }, ...o });

function page({ store = new Map(), broken = false, occ = 'RR-CMT-001@2026-01-12', occurrence, seed: first = 0, get = async () => resp(200, { ready: true }), post = async () => resp(201, { ok: true, at: 'x' }), clip = true, text = '', id = 'RR-CMT-001' } = {}) {
  const docOn = {}; const shows = []; const timers = []; const calls = []; const gets = []; let clock = 1000; let seed = first;
  const st = new El(); const note = new El({ value: text }); const state = new El(); const send = new El({ disabled: true }); const sent = new El(); const box = new El({ open: false });
  const buttons = ['Yes', 'Done', 'Discuss'].map((a) => new El({ dataset: { answer: a } }));
  const card = new El({ dataset: { id, n: '7', occ, occurrence } });
  card.querySelector = (s) => (s === 'textarea' ? note : s === '.st' ? st : s === '.sendnote' ? send : s === '.notest' ? sent : null); note.closest = (s) => (s === '.ask' ? card : s === 'details' ? box : s === '.ask textarea' ? note : null); send.closest = (s) => (s === '.sendnote' ? send : s === '.ask' ? card : null); card.querySelectorAll = () => buttons;
  for (const b of buttons) b.closest = (s) => (s === '.opts button' ? b : s === '.ask' ? card : null);
  const other = { closest: () => null };
  const env = {
    document: { querySelectorAll: () => [note], getElementById: () => state, createElement: () => new El(), addEventListener: (t, f) => { docOn[t] = f; } },
    fetch: (u, o = {}) => { (o.method === 'POST' ? calls : gets).push({ u, o }); return (o.method === 'POST' ? post : get)(u, o); },
    setTimeout: (f, ms) => { const t = { f, at: clock + ms }; timers.push(t); return t; }, clearTimeout: (t) => { if (t) t.f = null; },
    now: () => clock, crypto: { getRandomValues: (a) => { for (let i = 0; i < a.length; i++) a[i] = (seed = (seed * 31 + 7 + i) & 255); seed++; return a; } },
    storage: { getItem: (k) => { if (broken) throw new Error('blocked'); return store.has(k) ? store.get(k) : null; }, setItem: (k, v) => { if (broken) throw new Error('blocked'); store.set(k, v); }, removeItem: (k) => { if (broken) throw new Error('blocked'); store.delete(k); } },
    onShow: (f) => shows.push(f), AbortController, navigator: { clipboard: { writeText: async (t) => { if (!clip) throw new Error('no'); env.copied = t; } } },
  };
  answerClient(env);
  const advance = async (ms) => { clock += ms; for (const t of timers) if (t.f && t.at <= clock) { const f = t.f; t.f = null; f(); } await tick(); };
  const tap = async (i) => { if (!buttons[i].disabled) docOn.click({ target: buttons[i] }); await tick(); };
  const type = (v) => { note.value = v; docOn.input({ target: note }); }; const sendNote = async () => { if (!send.disabled) docOn.click({ target: send }); await tick(); };
  return { show: () => shows.forEach((f) => f()), send, sent, box, type, sendNote, env, st, card, note, buttons, state, calls, gets, docOn, tap, advance, other, body: (i = 0) => JSON.parse(calls[i].o.body) };
}
const all = (p) => p.buttons.map((b) => b.disabled);

test('Recorded only for a 201 whose JSON says ok true', async () => {
  const p = page(); await p.tap(0);
  assert.match(p.st.textContent, /^Recorded: Yes\. Who tapped is not verified\./); assert.ok(p.card.classes.has('done')); assert.deepEqual(all(p), [true, false, false], 'another answer can replace it');
  assert.doesNotMatch(p.st.textContent, /read|seen|agent|founder/i);
  const b = p.body(); assert.equal(b.id, 'RR-CMT-001'); assert.equal(b.answer, 'Yes'); assert.equal(b.note, '');
});

const REFUSED = [[400, { error: 'body' }], [400, { error: 'id' }], [400, { error: 'answer' }], [400, { error: 'note' }], [403, { error: 'origin' }]];
test('Refused only for a 4xx JSON refusal from this API; the card stays usable', async () => {
  for (const [s, b] of REFUSED) {
    const p = page({ post: async () => resp(s, b) }); await p.tap(0);
    assert.match(p.st.textContent, /^Refused: not recorded/, JSON.stringify([s, b])); assert.deepEqual(all(p), [false, false, false]); assert.ok(!p.card.classes.has('done'));
  }
});

const UNSURE = { '200 ok': [200, { ok: true }], '201 ok false': [201, { ok: false }], '201 {}': [201, {}], '201 "true"': [201, { ok: 'true' }], '201 1': [201, { ok: 1 }], '201 null': [201, null], '201 not json': [201, undefined],
  '204': [204, undefined], '302': [302, undefined], '400 html': [400, undefined], '400 {}': [400, {}], '404 json': [404, { error: 'missing' }], '403 other': [403, { error: 'blocked' }], '400 array': [400, ['error']], '429': [429, { error: 'slow down' }], '408': [408, undefined], '500': [500, { error: 'body' }], '503': [503, { configured: false }], '200 refusal words': [200, { error: 'id' }] };
const unsure = (p, name) => {
  assert.match(p.st.textContent, /^Not confirmed\. It may have been recorded/, name); assert.match(p.st.textContent, /do not send it again/i, name);
  assert.doesNotMatch(p.st.textContent, /Not sent|^Recorded|Refused/, name); assert.ok(!p.card.classes.has('done'), name); assert.deepEqual(all(p), [true, true, true], `${name}: an older tap may still arrive, so nothing until a reload`); assert.equal(p.calls.length, 1, name);
};
test('everything else is Not confirmed and invites no resend', async () => {
  for (const [name, [s, b]] of Object.entries(UNSURE)) { const p = page({ post: async () => resp(s, b) }); await p.tap(0); unsure(p, name); await p.tap(0); await p.tap(2); assert.equal(p.calls.length, 1, name); }
  for (const [name, post] of [['rejects', async () => { throw new TypeError('network'); }], ['throws', () => { throw new Error('x'); }], ['redirected', async () => resp(201, { ok: true }, { redirected: true })]]) { const p = page({ post }); await p.tap(0); unsure(p, name); }
});

test('a hang ends as Not confirmed, whether the headers or the body hang, and a late reply changes nothing', async () => {
  let late; const cases = { headers: () => new Promise((r) => { late = r; }), body: async () => ({ status: 201, redirected: false, json: () => new Promise((r) => { late = () => r({ ok: true }); }) }) };
  for (const [name, post] of Object.entries(cases)) {
    const p = page({ post }); await p.tap(0); assert.match(p.st.textContent, /^Sending/); await p.advance(14000); assert.match(p.st.textContent, /^Sending/);
    await p.advance(2000); unsure(p, name); late(resp(201, { ok: true })); await tick(); unsure(p, `${name} late`);
    assert.equal(p.calls[0].o.signal.aborted, true);
  }
});

test('redirects are refused at the source, on both calls', async () => { const p = page(); await p.tap(0); assert.equal(p.calls[0].o.redirect, 'error'); assert.equal(p.gets[0].o.redirect, 'error'); });

test('buttons are disabled while sending, so a second tap sends nothing', async () => {
  let go; const p = page({ post: () => new Promise((r) => { go = r; }) }); await p.tap(0); assert.deepEqual(all(p), [true, true, true]);
  p.docOn.click({ target: p.buttons[0] }); p.docOn.click({ target: p.buttons[2] }); await tick(); assert.equal(p.calls.length, 1); go(resp(201, { ok: true })); await tick(); assert.match(p.st.textContent, /^Recorded/);
});

test('Done needs a second, separate tap; nothing else does', async () => {
  const p = page(); await p.tap(1); assert.equal(p.calls.length, 0); assert.ok(p.buttons[1].classes.has('armed'));
  await p.tap(1); assert.equal(p.calls.length, 0, 'a double tap is one tap'); await p.advance(700); await p.tap(1); assert.equal(p.calls.length, 1); assert.equal(p.body().answer, 'Done');
  const q = page(); await q.tap(1); await q.advance(700); await q.tap(2); assert.equal(q.calls.length, 1); assert.equal(q.body().answer, 'Discuss'); assert.ok(!q.buttons[1].classes.has('armed'));
  const r = page(); await r.tap(1); await r.advance(700); r.docOn.click({ target: r.other }); await r.tap(1); assert.equal(r.calls.length, 0, 'a tap elsewhere disarms');
  const s = page({ post: async () => resp(400, { error: 'id' }) }); await s.tap(1); await s.advance(700); await s.tap(1); await s.advance(700); await s.tap(1); assert.equal(s.calls.length, 1, 'after a refusal Done asks again');
});

test('arming never changes the button text, so it cannot move', async () => { const p = page(); const before = p.buttons[1].textContent; await p.tap(1); assert.equal(p.buttons[1].textContent, before); });

test('a held key does nothing: repeats are cancelled on answer buttons only', () => {
  const p = page(); const press = (target, repeat) => { let stopped = false; p.docOn.keydown({ target, repeat, key: 'Enter', preventDefault: () => { stopped = true; } }); return stopped; };
  assert.equal(press(p.buttons[1], true), true); assert.equal(press(p.buttons[1], false), false); assert.equal(press(p.other, true), false);
});

const ids = (p) => p.calls.map((_, n) => p.body(n).request_id); const reload = async (store, o, i = 0) => { const p = page({ store, ...o }); await p.tap(i); return p; };
const LOST = async () => { throw new TypeError('network'); };
test('every deliberate tap is a new answer: after Recorded, after Refused, or a different answer, the id is new', async () => {
  const refuse = async () => resp(400, { error: 'id' }); const p = page({ post: refuse }); await p.tap(0); await p.tap(0); await p.tap(2); await p.tap(0);
  for (const x of ids(p)) assert.match(x, /^[0-9a-f]{32}$/); assert.equal(new Set(ids(p)).size, 4);
  const store = new Map(); const seen = []; for (const [seed, i] of [[1, 0], [40, 0], [80, 2], [120, 0]]) seen.push(...ids(await reload(store, { seed }, i))); assert.equal(new Set(seen).size, 4, 'Yes, Yes, Discuss, Yes: each was recorded, so each is its own');
});
test('a resend after Not confirmed keeps its id, across a reload, and only that', async () => {
  for (const post of [LOST, async () => resp(500), async () => resp(201, undefined), async () => resp(503, { configured: false })]) {
    const store = new Map(); const [a] = ids(await reload(store, { seed: 1, post })); const [b] = ids(await reload(store, { seed: 40, post })); assert.equal(a, b); const [c] = ids(await reload(store, { seed: 80 })); assert.equal(c, a, 'the resend that succeeds'); const [d] = ids(await reload(store, { seed: 120 })); assert.notEqual(d, a, 'once recorded, the next tap is new');
  }
});
test('anything in between ends the resend: another answer, another occurrence, a refusal; a note does not', async () => {
  const first = async () => { const store = new Map(); const [a] = ids(await reload(store, { seed: 1, post: LOST })); return { store, a }; };
  for (const between of [(s) => reload(s, { seed: 40 }, 2), (s) => reload(s, { seed: 40, post: LOST }, 2), (s) => reload(s, { seed: 40, post: async () => resp(400, { error: 'id' }) })]) { const { store, a } = await first(); await between(store); const [c] = ids(await reload(store, { seed: 90 })); assert.notEqual(c, a); }
  { const { store, a } = await first(); const p = page({ store, seed: 40 }); p.type('a note'); await p.tap(0); assert.equal(ids(p)[0], a, 'a note is not part of the answer'); }
  { const { store, a } = await first(); assert.notEqual(ids(await reload(store, { seed: 40, occ: 'RR-CMT-001@2026-02-12' }))[0], a); }
});
test('a page closed while sending counts as Not confirmed', async () => { const store = new Map(); const p = page({ store, seed: 1, post: () => new Promise(() => {}) }); await p.tap(0); assert.equal(ids(await reload(store, { seed: 40 }))[0], ids(p)[0]); });
test('with nothing to name the occurrence, or storage blocked or corrupt, nothing is remembered and sending still works', async () => {
  for (const o of [{ occ: '' }, { broken: true }]) { const store = new Map(); assert.notEqual(ids(await reload(store, { ...o, seed: 1, post: LOST }))[0], ids(await reload(store, { ...o, seed: 40 }))[0]); }
  for (const junk of ['{', 'null', '[]', '{"said":5}', '{"id":"x"}', JSON.stringify({ said: JSON.stringify(['Yes', '']), id: 'not-a-request-id' })]) { const s = new Map([['mc-answer:RR-CMT-001@2026-01-12', junk]]); assert.match(ids(await reload(s, { seed: 7 }))[0], /^[0-9a-f]{32}$/); }
});

test('the occurrence is sent only when the record names one', async () => {
  const p = page({ occurrence: 'RR-CMT-001@2026-01-12' }); await p.tap(0); assert.equal(p.body().occurrence_id, 'RR-CMT-001@2026-01-12');
  for (const occurrence of ['', undefined]) { const q = page({ occurrence }); await q.tap(0); assert.equal('occurrence_id' in q.body(), false); }
  for (const error of ['request_id', 'occurrence_id']) { const q = page({ post: async () => resp(400, { error }) }); await q.tap(0); assert.match(q.st.textContent, /^Refused/); }
});

test('Copy claims a copy only when it happened', async () => {
  for (const clip of [true, false]) { const p = page({ post: async () => resp(500), clip }); await p.tap(0); const b = p.st.kids[0]; assert.equal(b.textContent, 'Copy'); b.on.click(); await tick();
    assert.equal(b.textContent, clip ? 'Copied' : 'Select the text to copy it'); if (clip) assert.equal(p.env.copied, '#7 (RR-CMT-001): Yes'); }
});

test('the page says answers can be recorded only after a valid check, and never who tapped', async () => {
  const p = page(); await tick(); assert.match(p.state.textContent, /^The store for answers can be read\. Each card says whether its answer was recorded\./); assert.doesNotMatch(p.state.textContent, /can be recorded/); assert.match(p.state.textContent, /does not prove who tapped/); assert.equal(p.gets.length, 1); assert.equal(p.gets[0].u, '/api/answers?ready=1');
  for (const get of [async () => resp(503, { configured: false }), async () => resp(200, undefined), async () => resp(200, {}), async () => resp(200, { ready: 'true' }), async () => resp(200, null), async () => resp(401), async () => resp(201, { ready: true }), async () => resp(200, { ready: true }, { redirected: true }), async () => { throw new Error('x'); }]) { const q = page({ get }); await tick(); assert.match(q.state.textContent, /cannot be recorded/i); assert.equal(q.state.className, 'warnt'); }
  const h = page({ get: () => new Promise(() => {}) }); await tick(); await h.advance(16000); assert.match(h.state.textContent, /cannot be recorded/i);
});

test('the script on the page is this function', async () => {
  const { readFileSync } = await import('node:fs'); const { mkdtempSync } = await import('../tools/temp.mjs'); const { join } = await import('node:path'); const { tmpdir } = await import('node:os');
  const { build } = await import('../tools/build.mjs'); const { buildModel } = await import('../tools/model.mjs');
  const j = (f) => JSON.parse(readFileSync(new URL(`../${f}`, import.meta.url), 'utf8')); const out = mkdtempSync(join(tmpdir(), 'mcac-'));
  build(buildModel(j('fixtures/snapshot.json'), j('kpis/functions.example.json'), j('fixtures/directory.json'), '2026-01-10T12:00:00Z'), out);
  const h = readFileSync(join(out, 'index.html'), 'utf8'); assert.ok(h.includes(answerClient.toString())); assert.ok(!answerClient.toString().includes('</script'));
  assert.match(h, /sessionStorage\.getItem\(k\)/); assert.match(h, /sessionStorage\.setItem\(k,v\)/); assert.match(h, /sessionStorage\.removeItem\(k\)/);
  const m = buildModel(j('fixtures/snapshot.json'), j('kpis/functions.example.json'), j('fixtures/directory.json'), '2026-01-10T12:00:00Z'); const k = (o) => ({ n: 1, id: 'RR-CMT-001', kind: 'task', question: 'Q', options: ['Done'], due_at: '2026-01-12T17:00:00Z', ...o });
  const occ = (o) => { build({ ...m, asks: [k(o)] }, out); return readFileSync(join(out, 'index.html'), 'utf8').match(/ data-occ="([^"]*)"/)[1]; };
  assert.equal(occ({}), 'RR-CMT-001@2026-01-12T17:00:00Z'); assert.equal(occ({ occurrence_id: 'RR-CMT-001@x' }), 'RR-CMT-001@x'); assert.equal(occ({ due_at: 'x' }), '');
  const named = (o) => { build({ ...m, asks: [k(o)] }, out); return readFileSync(join(out, 'index.html'), 'utf8').match(/ data-occurrence="([^"]*)"/)[1]; };
  assert.equal(named({ occurrence_id: 'RR-CMT-001@2026-01-12' }), 'RR-CMT-001@2026-01-12'); for (const x of [undefined, null, '', 5, 'RR-CMT-001', 'RR-CMT-002@2026-01-12', 'RR-CMT-001@2026-01-12T17:00:00Z', 'RR-CMT-001@2026-02-30']) assert.equal(named({ occurrence_id: x }), '', String(x));
  occ({ due_at: 'x' });
  assert.match(readFileSync(join(out, 'index.html'), 'utf8'), /<span>Done<\/span><span>Tap again to confirm<\/span>/);
});

test('a 401 says signed out and not recorded, never that it may have been, and the answer can be given again', async () => {
  for (const [name, post] of Object.entries({ html: async () => resp(401, undefined), json: async () => resp(401, { error: 'x' }), 'ok true': async () => resp(401, { ok: true }), 'refusal words': async () => resp(401, { error: 'id' }), 'a body that hangs': async () => ({ ...resp(401), json: () => new Promise(() => {}) }) })) {
    const p = page({ post }); await p.tap(0); assert.match(p.st.textContent, /^You have been signed out\. This tap was not recorded\./, name); assert.doesNotMatch(p.st.textContent, /may have been|Not confirmed|Refused/, name); assert.match(p.st.textContent, /#7 \(RR-CMT-001\): Yes/); assert.deepEqual(all(p), [false, false, false], name); assert.ok(!p.card.classes.has('done')); assert.equal(p.st.kids.length, 1, 'Copy is offered');
    await p.tap(0); assert.equal(p.calls.length, 2, name);
  }
  for (const o of [{ redirected: true }]) { const p = page({ post: async () => resp(401, undefined, o) }); await p.tap(0); unsure(p, 'a redirect proves nothing'); }
  for (const s of [400, 402, 403, 404, 407, 511]) { const p = page({ post: async () => resp(s, undefined) }); await p.tap(0); unsure(p, String(s)); }
});
test('signed out between a lost reply and its resend: the resend is still the same answer', async () => { const store = new Map(); const out = async () => resp(401, undefined); const [a] = ids(await reload(store, { seed: 1, post: LOST })); assert.equal(ids(await reload(store, { seed: 40, post: out }))[0], a); assert.equal(ids(await reload(store, { seed: 80 }))[0], a); });

test('signed out: always and only "This tap was not recorded", whatever is remembered', async () => {
  const out = async () => resp(401, undefined); const says = (p, why) => { assert.match(p.st.textContent, /^You have been signed out\. This tap was not recorded\. Reload to sign in\./, why); assert.doesNotMatch(p.st.textContent, /Not recorded|may have been/, why); };
  says(await reload(new Map(), { seed: 1, post: out }), 'a first tap');
  for (const o of [{ broken: true }, { occ: '' }]) { const p = page({ ...o, post: out }); await p.tap(0); says(p, 'no storage'); }
  const again = new Map(); await reload(again, { seed: 1, post: LOST }); says(await reload(again, { seed: 40, post: out }), 'a resend'); says(await reload(again, { seed: 80, post: out }), 'and again');
  const yny = new Map(); await reload(yny, { seed: 1, post: LOST }); await reload(yny, { seed: 40, post: LOST }, 2); says(await reload(yny, { seed: 80, post: out }), 'lost Yes, lost No, then Yes: the first Yes may be in the record, and is no longer remembered');
  for (const set of [() => { throw new Error('full'); }, function () { return this; }]) { const ro = Object.assign(new Map(), { set }); await reload(ro, { seed: 1, post: LOST }); says(await reload(ro, { seed: 40, post: out }), 'storage that can be read but keeps nothing: lost Yes, then Yes'); }
  const yn401 = new Map(); await reload(yn401, { seed: 1, post: LOST }); says(await reload(yn401, { seed: 40, post: out }, 2), 'lost Yes, then No'); says(await reload(yn401, { seed: 80, post: out }), 'lost Yes, No signed out, then Yes');
  const ynd = new Map(); await reload(ynd, { seed: 1, post: LOST }); await reload(ynd, { seed: 40 }, 2); says(await reload(ynd, { seed: 80, post: out }), 'lost Yes, recorded No, then Yes');
  const done = new Map(); await reload(done, { seed: 1 }); says(await reload(done, { seed: 40, post: out }), 'after one that was recorded');
  const p = page({ post: async () => resp(500) }); await p.tap(0); const q = page({ post: out }); await q.tap(0); says(q, 'a new page'); await q.tap(0); says(q, 'twice on one page');
});

// ---- notes: always a record of their own; nothing is kept on the device
const notes = (p) => p.calls.map((_, i) => p.body(i)).filter((b) => b.kind === 'note'); const answers = (p) => p.calls.map((_, i) => p.body(i)).filter((b) => b.kind !== 'note'); const LINE = 'Not sent yet. A reload loses this text.';
test('a note has its own button: enabled only with something in the box, sent as a note for that card, with its own id', async () => {
  const p = page({ occurrence: 'RR-CMT-001@2026-01-12' }); assert.equal(p.send.disabled, true); for (const v of ['', ' ', '\n\t']) { p.type(v); assert.equal(p.send.disabled, true, JSON.stringify(v)); } p.type(' Call me. '); assert.equal(p.send.disabled, false); await p.sendNote(); const b = p.body(); assert.deepEqual(Object.keys(b).sort(), ['id', 'kind', 'note', 'occurrence_id', 'request_id']); assert.equal(b.kind, 'note'); assert.equal(b.note, ' Call me. '); assert.match(b.request_id, /^[0-9a-f]{32}$/);
  assert.equal(p.sent.textContent, 'Note sent'); assert.equal(p.note.value, ''); assert.equal(p.send.disabled, true); assert.equal(p.st.textContent, ''); assert.deepEqual(all(p), [false, false, false]);
});
test('a note can be sent before, after and between taps, also after Discuss and after one that is not confirmed', async () => { for (const post of [undefined, async (u, o) => (JSON.parse(o.body).kind === 'note' ? resp(201, { ok: true }) : resp(500))]) { const p = page(post ? { post } : {}); p.type('Before.'); await p.sendNote(); await p.tap(2); p.type('After.'); await p.sendNote(); assert.equal(p.sent.textContent, 'Note sent'); await p.tap(0); assert.equal(notes(p).length, 2); assert.equal(answers(p).length, post ? 1 : 2); } });
test('a tap sends the answer alone; what is typed stays in the box, unsent, and says so', async () => { for (const post of [undefined, LOST, async () => resp(400, { error: 'id' }), async () => resp(401, undefined)]) { const p = page(post ? { post } : {}); p.type('With it.'); await p.tap(0); assert.equal(p.calls.length, 1); assert.equal(answers(p)[0].note, ''); assert.equal(p.note.value, 'With it.'); assert.equal(p.sent.textContent, LINE); assert.equal(p.send.disabled, false); } const p = page(); p.type('With it.'); await p.tap(0); await p.sendNote(); assert.equal(notes(p)[0].note, 'With it.'); assert.equal(p.sent.textContent, 'Note sent'); });
const NOT_STORED = { refused: [async () => resp(400, { error: 'note' }), /^Not sent, tap again$/], 'no store': [async () => resp(503, { configured: false }), /^Not sent, tap again$/], 'signed out': [async () => resp(401, undefined), /^Not sent\. You have been signed out\. Reload to sign in; the text is in the box until then\.$/], 'a server that takes no notes yet': [async () => resp(400, { error: 'answer' }), /^Not sent: this server does not take notes yet\. The text stays in the box\.$/] };
test('Not sent only when it is certain; otherwise not sure; the text stays in the box and can be sent again', async () => {
  const unknown = Object.entries(UNSURE).filter(([k]) => k !== '503').concat([['the write failed, perhaps after it stored', [503, { stored: false }]]]).map(([k, [st, b]]) => [k, [async () => resp(st, b), /^Not sure it was saved\. Tap again: it is stored only once\.$/]]); const more = [['redirected', [async () => resp(201, { ok: true }, { redirected: true }), /^Not sure/]], ['rejects', [async () => { throw new TypeError('x'); }, /^Not sure/]]];
  for (const [name, [post, want]] of [...Object.entries(NOT_STORED), ...unknown, ...more]) { const p = page({ post }); p.type('Keep me.'); await p.sendNote(); assert.match(p.sent.textContent, want, name); assert.equal(p.note.value, 'Keep me.', name); assert.equal(p.send.disabled, false, name); await p.sendNote(); assert.equal(p.calls.length, 2, name); assert.equal(p.body(1).request_id === p.body(0).request_id, !(name in NOT_STORED) || name === 'signed out', `${name}: the id is kept only while it is not known`); }
  const h = page({ post: () => new Promise(() => {}) }); h.type('Keep me.'); await h.sendNote(); assert.equal(h.sent.textContent, 'Sending...'); await h.sendNote(); assert.equal(h.calls.length, 1); await h.advance(16000); assert.match(h.sent.textContent, /^Not sure/); assert.equal(h.note.value, 'Keep me.');
});
test('stored with the reply lost, then sent again: one id; after that the same words on purpose are a note of their own', async () => { let n = 0; const p = page({ post: async () => (n++ ? resp(201, { ok: true }) : resp(500)) }); p.type('Yes please.'); await p.sendNote(); await p.tap(0); await p.sendNote(); assert.equal(p.sent.textContent, 'Note sent'); p.type('Yes please.'); await p.sendNote(); const ids3 = notes(p).map((b) => b.request_id); assert.equal(ids3[0], ids3[1]); assert.notEqual(ids3[2], ids3[1]); const q = page({ post: LOST }); for (const v of ['A', 'B', 'A']) { q.type(v); await q.sendNote(); } assert.equal(new Set(notes(q).map((b) => b.request_id)).size, 3, 'other words in between: another note'); });
test('nothing of a note is kept on the device: a reload loses what was not sent, and the box says so while there is text in it', async () => { const store = new Map(); const p = page({ store, post: LOST }); for (const v of ['D', 'Dr', 'Draft.']) { p.type(v); assert.equal(p.sent.textContent, LINE); assert.match(p.sent.className, /\bsmall\b/); } assert.equal(store.size, 0); await p.sendNote(); assert.ok(!JSON.stringify([...store]).includes('Draft')); assert.equal(store.size, 0); const q = page({ store }); assert.equal(q.note.value, ''); assert.equal(q.send.disabled, true); assert.equal(q.sent.textContent, ''); await q.tap(0); assert.equal(notes(q).length, 0); p.type(''); assert.equal(p.sent.textContent, ''); p.type(' '); assert.equal(p.sent.textContent, ''); const kept = page({ text: 'put back by the browser' }); assert.equal(kept.send.disabled, false); assert.equal(kept.sent.textContent, LINE); });
test('a note deleted by hand does not come back and goes with nothing', async () => { const store = new Map(); const p = page({ store, post: LOST }); p.type('Wrong.'); await p.sendNote(); p.type(''); await p.tap(0); const q = page({ store }); await q.tap(0); assert.equal(notes(p).length, 1); assert.equal(notes(q).length, 0); });
test('what is typed while a note is being sent is not lost and not marked sent', async () => { let go; const p = page({ post: () => new Promise((ok) => { go = ok; }) }); p.type('First.'); await p.sendNote(); p.type('First. And more.'); assert.equal(p.send.disabled, true, 'one note at a time'); assert.equal(p.sent.textContent, 'Sending...'); go(resp(201, { ok: true })); await tick(); assert.equal(p.note.value, 'First. And more.'); assert.equal(p.send.disabled, false); assert.equal(p.sent.textContent, LINE); });
test('typing after a note was sent takes the word back', async () => { const p = page(); p.type('A'); await p.sendNote(); p.type('B'); assert.equal(p.sent.textContent, LINE); });
test('a note that is too long is not sent and not cut', async () => { const p = page(); p.type('x'.repeat(2001)); await p.sendNote(); assert.equal(notes(p).length, 0); assert.match(p.sent.textContent, /^Not sent: at most 2000 characters, this has 2001/); assert.equal(p.note.value.length, 2001); p.type('x'.repeat(2000)); await p.sendNote(); assert.equal(p.sent.textContent, 'Note sent'); });
test('another answer replaces the one before, with its own id; the one just given waits until then', async () => { const p = page(); await p.tap(0); await p.tap(0); assert.equal(p.calls.length, 1); await p.tap(2); assert.match(p.st.textContent, /^Recorded: Discuss/); assert.deepEqual(all(p), [false, false, true]); await p.tap(0); assert.deepEqual(answers(p).map((b) => b.answer), ['Yes', 'Discuss', 'Yes']); assert.equal(new Set(ids(p)).size, 3); });
test('FAIL 1: after Not confirmed no other answer can be given on this page, since the first may still arrive and be the newest; it says so, and a note still can', async () => { let n = 0; const p = page({ post: async (u, o) => (JSON.parse(o.body).kind === 'note' || !n++ ? resp(201, { ok: true }) : resp(500)) }); await p.tap(0); await p.tap(2); assert.deepEqual(all(p), [true, true, true]); assert.ok(!p.card.classes.has('done')); assert.match(p.st.textContent, /^Not confirmed.*To answer differently, reload first/); p.type('N.'); await p.sendNote(); assert.equal(p.sent.textContent, 'Note sent'); });
test('a tap is not held up by a note on its way, and does not send it a second time', async () => { const go = []; const p = page({ post: () => new Promise((ok) => { go.push(ok); }) }); p.type('N.'); await p.sendNote(); await p.tap(2); assert.equal(p.calls.length, 2); assert.equal(p.body(1).answer, 'Discuss'); go[1](resp(201, { ok: true })); await tick(); assert.match(p.st.textContent, /^Recorded: Discuss/); assert.equal(p.sent.textContent, 'Sending...'); go[0](resp(500)); await tick(); assert.match(p.sent.textContent, /^Not sure it was saved/); assert.equal(p.note.value, 'N.'); });
test('the old API: the page knows it can be read, though it lists', async () => { const p = page({ get: async () => resp(200, { answers: [] }) }); await tick(); assert.match(p.state.textContent, /^The store for answers can be read\. Each card says whether its answer was recorded\. Notes are not available here yet\./); await p.tap(0); assert.match(p.st.textContent, /^Recorded/); const q = page(); await tick(); assert.doesNotMatch(q.state.textContent, /Notes/); });
test('the page: every card, answered too, has its buttons, the note box and its own button; nothing is sent by the script alone', async () => {
  const { readFileSync } = await import('node:fs'); const { mkdtempSync } = await import('../tools/temp.mjs'); const { join } = await import('node:path'); const { tmpdir } = await import('node:os'); const { build } = await import('../tools/build.mjs'); const { buildModel } = await import('../tools/model.mjs'); const j = (f) => JSON.parse(readFileSync(new URL(`../${f}`, import.meta.url), 'utf8')); const out = mkdtempSync(join(tmpdir(), 'mcnt-'));
  const m = buildModel(j('fixtures/snapshot.json'), j('kpis/functions.example.json'), j('fixtures/directory.json'), '2026-01-10T12:00:00Z'); m.attention = []; m.schedule = new Map([['RR-CMT-001', { kind: 'one_off' }]]); const k = (o) => ({ n: 1, id: 'RR-CMT-001', kind: 'task', question: 'Q', options: ['Done'], closes: ['Done'], due_at: '2026-01-12T17:00:00Z', ...o });
  for (const answered of [null, { answer: 'Done', at: '2026-01-10T11:00:00Z' }, { answer: 'Discuss', at: '2026-01-10T11:00:00Z' }]) { build({ ...m, asks: [k({ answered })] }, out); const h = readFileSync(join(out, 'index.html'), 'utf8'); const c = h.slice(h.indexOf('<article class="ask'), h.indexOf('</article>', h.indexOf('<article class="ask'))); for (const x of ['<textarea aria-label="Note for question 1"', '<button type="button" class="sendnote" disabled>Send note</button>', 'class="notest', 'data-answer="Done"', 'data-answer="Discuss"']) assert.ok(c.includes(x), `${answered && answered.answer}: ${x}`); assert.ok(!/mc-note|drafts/.test(h)); assert.match(c, /<textarea [^>]*autocomplete="off"/); assert.match(h, /addEventListener\('pageshow',f\)/); }
  const p = page(); await tick(); assert.equal(p.calls.length, 0);
});
test('stored, then the write failed: the id stays, so what is sent again is the same note, also when other words stood in the box between', async () => { const p = page({ post: async () => resp(503, { stored: false }) }); p.type('One.'); await p.sendNote(); p.type('Other'); assert.equal(p.sent.textContent, LINE); p.type('One.'); assert.match(p.sent.textContent, /^Not sure it was saved/, 'it is still not known'); await p.sendNote(); assert.equal(p.body(1).request_id, p.body(0).request_id); });
test('what the browser puts back after the script has run can be sent, and the line is there', async () => { const p = page(); p.note.value = 'put back'; assert.equal(p.send.disabled, true); p.show(); assert.equal(p.send.disabled, false); assert.equal(p.sent.textContent, LINE); await p.sendNote(); assert.equal(notes(p)[0].note, 'put back'); const q = page({ post: LOST }); q.type('N.'); await q.sendNote(); q.show(); assert.match(q.sent.textContent, /^Not sure it was saved/); const w = page({ post: () => new Promise(() => {}) }); w.type('N.'); await w.sendNote(); w.show(); assert.equal(w.sent.textContent, 'Sending...'); assert.equal(w.send.disabled, true); const z = page(); z.type('N.'); await z.sendNote(); z.show(); assert.equal(z.sent.textContent, 'Note sent'); });
test('once it is not known whether a note was saved, no later refusal makes it unsent: the id and the words stay until it is confirmed or another note is sent', async () => {
  const ok = async () => resp(201, { ok: true }); const later = [async () => resp(400, { error: 'note' }), async () => resp(403, { error: 'origin' }), async () => resp(503, { configured: false }), async () => resp(401, undefined), async () => resp(400, { error: 'answer' }), LOST, async () => resp(503, { stored: false })];
  for (const a of later) for (const b of later) { const run = [LOST, a, b, ok, ok]; let n = 0; const p = page({ post: (...x) => run[n++](...x) }); p.type('One.'); for (let i = 0; i < 3; i++) { await p.sendNote(); assert.match(p.sent.textContent, /^Not sure it was saved/); assert.doesNotMatch(p.sent.textContent, /Not sent/); assert.equal(p.note.value, 'One.'); } await p.sendNote(); assert.equal(p.sent.textContent, 'Note sent'); assert.equal(new Set(notes(p).map((x) => x.request_id)).size, 1); p.type('One.'); await p.sendNote(); assert.equal(new Set(notes(p).map((x) => x.request_id)).size, 2, 'confirmed: the same words are a new note'); }
  let n = 0; const p = page({ post: async () => (n++ ? resp(400, { error: 'note' }) : resp(500)) }); p.type('One.'); await p.sendNote(); p.type('Two.'); await p.sendNote(); assert.equal(p.sent.textContent, 'Not sent, tap again', 'another note is not in doubt'); assert.notEqual(p.body(1).request_id, p.body(0).request_id); const q = page({ post: async () => resp(400, { error: 'note' }) }); q.type('One.'); await q.sendNote(); assert.equal(q.sent.textContent, 'Not sent, tap again'); await q.sendNote(); assert.notEqual(q.body(1).request_id, q.body(0).request_id, 'never in doubt');
});
test('signed out with nothing in doubt: the words are unsent, also when they are put back', async () => { const p = page({ post: async () => resp(401, undefined) }); p.type('One.'); await p.sendNote(); assert.match(p.sent.textContent, /^Not sent\./); p.type('One'); p.type('One.'); assert.equal(p.sent.textContent, LINE); const q = page({ post: () => new Promise(() => {}) }); q.type('One.'); await q.sendNote(); q.type('One'); assert.equal(q.sent.textContent, 'Sending...'); });

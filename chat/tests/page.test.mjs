// What the page shows: names that could deceive keep their kind and domain, and the card shows only what is recorded.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { tagNeeded } from '../lib/who.js';
import { publicDirectory } from '../lib/attribution.js';
import { dayLabel, dayTime } from '../lib/format.js';
import { HUMAN_TYPES } from '../lib/envelope.js';

const read = (f) => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8'); const app = read('app.js'); const html = read('index.html');
const ME = { principal: 'human:owner', name: 'Owner', domain: 'example.com' };
const p = (id, display_name, domain = 'example.com') => ({ id, display_name, domain });
const tag = (id, ...list) => tagNeeded(id, { principals: list }, ME);

test('an ordinary name of my own company stands alone, and so do I', () => {
  for (const n of ['Remy', 'Juno Two', 'Zoë', 'Zażółć', 'Łukasz', 'Żaneta', 'Muñoz', 'Ángel', 'Straße', 'Søren', 'Zoe\u0308', "O'Neil-2", 'D’Arcy', 'R. (GTM)']) assert.equal(tag('agent:a', p('agent:a', n), p('agent:b', 'Other')), '', n);
  assert.equal(tag('human:owner', p('human:owner', 'Owner')), '');
});
test('someone else’s domain, no known domain, or not in the directory: kind and domain stand beside the name', () => {
  assert.equal(tag('agent:a', p('agent:a', 'Remy', 'example.org')), 'Agent · example.org'); assert.equal(tag('agent:a', p('agent:a', 'Remy', null)), 'Agent · no domain');
  for (const id of ['agent:gone', 'human:m-abc', 'odd', '', null]) assert.match(tag(id, p('agent:a', 'Remy')), /not in the directory/, String(id));
  for (const me of [null, { ...ME, domain: null }, { ...ME, domain: undefined }]) assert.equal(tagNeeded('agent:a', { principals: [p('agent:a', 'Remy')] }, me), 'Agent · example.com', 'my own domain is not known');
  for (const d of [null, undefined, {}]) assert.match(tagNeeded('agent:a', d, ME), /not in the directory/);
});
for (const [a, b] of [['Remy', 'Remy'], ['Remy', 'remy'], ['Remy', 'Rémy'], ['Remy', ' R e m y '], ['Remy', 'Remy.'], ['Remy', 'Re\u200bmy'], ['Nell', 'Ne1l'], ['Nell', 'NeIl'], ['Otto', '0tt0'], ['Morn', 'Mom'], ['Wim', 'VVim'], ['Remy', '\uff32emy'], ['Bob', '8ob'], ['Dan', 'clan'], ['Eva', '3va'], ['Gus', '9us'], ['Lia', 'Łia'], ['Zaneta', 'Żaneta'], ['Zoe', 'Zøe'], ['Munoz', 'Muñoz'], ['Lia', 'L\u0131a'], ['Dan', 'Đan']]) {
  test(`look-alikes (${a}, ${JSON.stringify(b)}): both carry kind, domain and their id, inside one company too`, () => { const l = [p('agent:a', a), p('agent:b', b)]; assert.equal(tag('agent:a', ...l), 'Agent · example.com · agent:a'); assert.equal(tag('agent:b', ...l), 'Agent · example.com · agent:b'); });
}
test('an agent that takes the reader’s own name carries its id', () => { assert.equal(tag('agent:a', p('agent:a', 'Owner')), 'Agent · example.com · agent:a'); assert.equal(tag('agent:a', p('agent:a', '0wner')), 'Agent · example.com · agent:a'); });
test('a name with letters from another alphabet carries its tag: it may pass for a Latin one', () => { for (const n of ['R\u0435my', '\u039dell', 'Ott\u043e', '\u0251da', '\u0138im', 'L\u0131a', 'Re\u200bmy', 'Re\u00admy', 'Re\u2060my', 'Re\u202emy', 'Re\u00a0my', 'Re\u034fmy', '\u1d3cmy', 'q\u0300\u0323\u0331my', 'Remy\ufe0f', 'Remy \u{1F600}', '\u674e', 'Remy\u0000', 'Remy\n', '\u3164', '\uff32emy', 'Re\u{e0061}my']) assert.equal(tag('agent:a', p('agent:a', n)), 'Agent · example.com', n); });
test('an entry without a name is judged by its id', () => { assert.equal(tag('agent:remy', { id: 'agent:remy', domain: 'example.com' }, p('agent:b', 'Remy')), 'Agent · example.com · agent:remy'); });

test('the directory served to the page: a model only as plain text, vendor beside it, nothing invented and nothing more', () => {
  const of = (o) => publicDirectory({ principals: [{ id: 'agent:a', display_name: 'A', role: 'R', vendor: 'anthropic', status: 'ACTIVE', wake: { mode: 'EVENT' }, ...o }] }, () => 'example.com').principals[0];
  assert.equal(of({ model: 'Example model 1' }).model, 'Example model 1'); assert.equal(of({ model: 'Example model 1' }).vendor, 'anthropic'); assert.equal('model' in of({}), false);
  for (const model of [null, 1, true, {}, ['x'], { toString: 'x' }]) assert.equal('model' in of({ model }), false, JSON.stringify(model));
  assert.deepEqual(Object.keys(of({ model: 'x', last_seen: 'y', api_key: 'z', models: 'q', emails: ['a@example.com'] })).sort(), ['display_name', 'domain', 'id', 'model', 'role', 'status', 'vendor', 'wake']);
});
test('a day is said once, a time carries its day only when it is not today', () => {
  const now = Date.parse('2026-11-29T12:00:00Z'); const tz = 'UTC'; assert.equal(dayLabel(null, '2026-11-29T03:39:00Z', now, tz), 'Today'); assert.equal(dayLabel('2026-11-29T01:00:00Z', '2026-11-29T23:00:00Z', now, tz), null); assert.equal(dayLabel('2026-11-27T23:50:00Z', '2026-11-28T00:05:00Z', now, tz), 'Yesterday');
  assert.equal(dayTime('2026-11-29T03:39:00Z', now, tz), '03:39'); assert.equal(dayTime('2026-11-28T17:00:00Z', now, tz), 'Yesterday 17:00');
  const a = '2026-11-28T23:30:00Z'; const b = '2026-11-28T23:50:00Z'; assert.equal(dayLabel(a, '2026-11-29T00:10:00Z', now, 'Europe/Warsaw'), null); assert.equal(dayLabel(a, b, now, 'Europe/Warsaw'), null); assert.equal(dayLabel('2026-11-28T22:30:00Z', a, now, 'Europe/Warsaw'), 'Today');
});
test('a message is a message: no choice of kind, and the page names none when it sends', () => {
  assert.ok(!/name="kind"|Question|Update/.test(html)); assert.ok(!/type: '(QUESTION|STATUS)'|type: "(QUESTION|STATUS)"/.test(app.replace("type = 'STATUS'", '').replace("type: 'STATUS' }))", ''))); assert.deepEqual(HUMAN_TYPES, ['QUESTION', 'STATUS', 'ACK']);
});
test('opening, fetching, scrolling and drawing never acknowledge: the one call is behind two explicit buttons', () => {
  assert.equal((app.match(/type: 'ACK', in_reply_to/g) || []).length, 1); const calls = app.split('\n').filter((l) => /acknowledge\(m/.test(l) && !/^async function/.test(l)); assert.equal(calls.length, 2); for (const l of calls) assert.match(l, /onclick/);
});
test('the words: read and understood; never agreed or approved, except to say that it never approves', () => {
  assert.ok(app.includes('read and understood')); const text = `${app}\n${html}`.replace('It never approves anything.', ''); assert.ok(!/\b(approv|agreed|accepted|confirmed by)/i.test(text));
});
test('what was removed is gone from the page', () => { for (const w of ['taken back', 'Take back', 'withdraw', 'in_reply_to_item', 'data-item', 'Delivery states', 'Copy this chat', 'Group chat', 'Say hello', 'commitment', 'Overdue', 'Answered', 'structured', 'unread-pill', 'jump-pill', 'item-filter', 'Rename', 'Mark unread', 'agentSummary']) assert.ok(!app.includes(w) && !html.includes(w), w); });
test('the demo holds no text that looks broken: the hostile examples are in the tests', () => { const d = read('fixtures/demo.js'); assert.ok(!/javascript:|<img|onerror|<script/i.test(d)); });
test('the message menu and the row menu are reachable by keyboard: shown on focus, never display none', () => { const css = read('styles.css'); assert.match(css, /\.tools:focus-within \{ opacity: 1; \}/); assert.match(css, /\.row-more:focus-visible \{ opacity: 1; \}/); for (const l of css.split('\n').filter((x) => /\.(tools|row-more)/.test(x))) assert.ok(!/display: none|visibility: hidden/.test(l), l); });

test('only the service’s own answer about this very message is an answer that it is stored; only its own words are a refusal', async () => {
  const { isStored, isRefusal, areMessages, areConversations, sendTail } = await import('../lib/send.js'); const tail = await sendTail('human:owner', 'k'.repeat(20)); const want = { tail, principal: 'human:owner', conv: 'c', body: 'x', replyTo: null, type: 'STATUS' }; const m = { id: `MC-${tail}`, author: 'human:owner', conversation_id: 'c', body: 'x', in_reply_to: null, envelope: { type: 'STATUS' } }; assert.equal(isStored(m, want), true);
  for (const bad of [null, undefined, '', 'MC', 5, [], {}, { ...m, id: '' }, { ...m, id: `MC-${tail}\n` }, { ...m, id: tail }, { ...m, id: `x MC-${tail}` }, { ...m, id: [`MC-${tail}`] }, { ...m, author: 'agent:gtm' }, { ...m, conversation_id: 'd' }, { ...m, body: 'y' }, { ...m, in_reply_to: 'z' }, { ...m, envelope: { type: 'ACK' } }, { ...m, envelope: null }]) assert.equal(isStored(bad, want), false, JSON.stringify(bad)); for (const t of [null, undefined, '']) assert.equal(isStored(m, { ...want, tail: t }), false, 'a page that cannot tell its own id');
  assert.equal(isRefusal(403, { error: 'No' }), true); for (const [st, b] of [[403, null], [403, {}], [403, { error: '' }], [403, { error: 5 }], [403, 'No'], [500, { error: 'x' }], [503, { error: 'x' }], [200, { error: 'x' }], [302, { error: 'x' }]]) assert.equal(isRefusal(st, b), false, `${st} ${JSON.stringify(b)}`); assert.equal(areMessages([]), true); for (const l of [null, {}, [null], [{}], [{ ...m, created_at: 'soon' }]]) assert.equal(areMessages(l), false); for (const l of [undefined, {}, [null], [{ id: 'c' }], [{ id: 'c', participants: [5] }], [{ id: 'c', participants: [], last: {} }]]) assert.equal(areConversations(l), false);
});

test('what a failed send is called: refused only when the service certainly refused and no try before it was uncertain', async () => {
  const { afterError, unsentWords } = await import('../lib/send.js'); const R = { refused: true }; const U = new Error('x'); assert.deepEqual(afterError({}, R), { tried: false, refused: true }); assert.deepEqual(afterError({}, U), { tried: true, refused: false }); assert.deepEqual(afterError(afterError({}, U), R), { tried: true, refused: false }); assert.deepEqual(afterError(afterError({}, R), U), { tried: true, refused: false }); for (const e of [{ refused: 1 }, { refused: 'true' }, {}, null, undefined, { status: 403 }]) assert.equal(afterError({}, e).refused, false, JSON.stringify(e));
  assert.equal(unsentWords({ refused: true }), 'Not sent.'); for (const f of [{ refused: false }, {}, { refused: 'yes' }]) assert.equal(unsentWords(f), 'Not sure it was sent.'); const a = read('app.js'); assert.equal((a.match(/afterError\(/g) || []).length, 1); assert.equal((a.match(/unsentWords\(/g) || []).length, 1); assert.ok(!/'Not sent|'Not sure it was sent/.test(a), 'the words come from the one place that is tested');
});
test('the README and the demo speak of nothing that is gone', () => { assert.ok(!/Rows from before|such as a commitment|tap an item/.test(read('README.md') + read('fixtures/demo.js'))); });
test('no page asks for /favicon.ico (a 404 in a full browser): each says its icon is none, which its policy allows', () => { for (const f of ['index.html', '404.html']) { const t = read(f); assert.match(t, /<link rel="icon" href="data:,">/, f); const csp = /img-src ([^;"]*)/.exec(t)?.[1]; if (csp) assert.match(csp, /\bdata:/, f); } });

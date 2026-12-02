// People are asked to confirm only the messages that need it, not every message.
// A person is asked for a thumb only by a message whose envelope says expected_response.kind = 'ack'; an agent still gives its receipt.
import test from 'node:test';
import assert from 'node:assert/strict';
import { acknowledgements } from '../lib/delivery.js';

const m = (id, author, to, kind) => ({ id, kind: 'message', author, created_at: 't', envelope: { message_id: id, from: author, to, type: 'RESPONSE', ...(kind ? { expected_response: { kind } } : {}) } });
const who = (l) => (acknowledgements(l).get(l[0].id) || []).map((x) => x.who);
test('a person is asked only where the message asks; an agent always gives its receipt', () => {
  assert.deepEqual(who([m('a', 'agent:gtm', ['human:owner'])]), [], 'an agent’s message that does not ask');
  assert.deepEqual(who([m('a', 'agent:gtm', ['human:owner', 'human:ana'], 'ack')]), ['human:owner', 'human:ana'], 'one that asks');
  for (const k of ['answer', 'decision', 'result', 'none']) assert.deepEqual(who([m('a', 'agent:gtm', ['human:owner'], k)]), [], k);
  assert.deepEqual(who([m('a', 'human:owner', ['agent:gtm', 'human:ana'])]), ['agent:gtm'], 'a person’s message: the agent’s receipt stays, the person is not asked');
  assert.deepEqual(who([m('a', 'human:owner', ['human:ana'])]), [], 'a person’s message to a person');
});
// An answer and a thumb are owed apart; what is overdue is named by what is owed.
import { overdue } from '../lib/delivery.js';
const D = '2026-11-29T10:00:00.000Z'; const LATER = Date.parse('2026-12-01T10:00:00Z');
const asks = (id, author, to, kind) => ({ ...m(id, author, to, kind), envelope: { ...m(id, author, to, kind).envelope, due: D } });
const reply = (id, author, to, type = 'RESPONSE') => ({ id: `${id}-${author}-${type}`, kind: 'message', author, created_at: 't', in_reply_to: id, envelope: { message_id: `${id}-${author}`, from: author, to: [to], type, in_reply_to: [id] } });
test('overdue: a question to a person alone is owed an answer; a thumb asked for is owed a thumb, and words are none; each named so', () => {
  const q = asks('q', 'human:owner', ['human:ana'], 'answer'); assert.deepEqual(overdue([q], LATER).get('q'), { due: D, action: 'answer', waiting: ['human:ana'] });
  assert.equal(overdue([q, reply('q', 'human:ana', 'human:owner')], LATER).has('q'), false, 'answered');
  assert.deepEqual(overdue([q, reply('q', 'human:ana', 'human:owner', 'ACK')], LATER).get('q').waiting, ['human:ana'], 'a thumb is no answer');
  const t = asks('t', 'agent:gtm', ['human:ana', 'human:ben'], 'ack'); assert.deepEqual(overdue([t, reply('t', 'human:ana', 'agent:gtm')], LATER).get('t'), { due: D, action: 'thumb', waiting: ['human:ana', 'human:ben'] }, 'words are no thumb');
  assert.deepEqual(overdue([t, reply('t', 'human:ana', 'agent:gtm', 'ACK')], LATER).get('t').waiting, ['human:ben']);
  assert.equal(overdue([t], Date.parse(D) - 1).has('t'), false, 'not yet due'); assert.equal(overdue([{ ...t, unseen_by: ['human:ana', 'human:ben'] }], LATER).has('t'), false, 'nobody who still sees it');
});

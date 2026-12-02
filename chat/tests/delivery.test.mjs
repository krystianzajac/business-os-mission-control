import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildEnvelope } from '../lib/envelope.js';
import { acknowledgements } from '../lib/delivery.js';

const T = Date.parse('2026-11-29T10:00:00Z');
const H = 3600e3;
let n = 0;
const msg = (author, to, type, at, replyTo) => { const envelope = buildEnvelope({ from: author, to, type, now: at, inReplyTo: replyTo?.envelope.message_id, messageId: `MC-CHAT-T${++n}` }); return { id: envelope.message_id, author, envelope, kind: 'message', in_reply_to: replyTo?.id || null, created_at: new Date(at).toISOString() }; };

const of = (list, m) => acknowledgements(list).get(m.id).map((x) => [x.who, x.state]);
test('each recipient on their own: waiting since the message, acknowledged by a thumb, and a reply is none', () => {
  const q = msg('human:owner', ['agent:gtm', 'agent:finance', 'human:ops'], 'STATUS', T); const l = [q, msg('agent:gtm', ['human:owner'], 'ACK', T + H, q), msg('agent:finance', ['human:owner'], 'RESULT', T + H, q)];
  assert.deepEqual(of(l, q), [['agent:gtm', 'acknowledged'], ['agent:finance', 'waiting']], 'the person is not asked by a message that does not ask'); const [a, b] = acknowledgements(l).get(q.id); assert.equal(a.replied, undefined); assert.equal(b.replied, true); assert.equal(b.since, q.created_at);
});
test('nobody acknowledges for somebody else, themselves, or what was not sent to them', () => {
  const q = msg('human:owner', ['agent:gtm'], 'STATUS', T); const other = msg('agent:finance', ['human:owner'], 'ACK', T + H, q); const spoof = { ...msg('agent:gtm', ['human:owner'], 'ACK', T + H, q), author: 'agent:finance' }; const self = msg('human:owner', ['agent:gtm'], 'ACK', T + H, q);
  const loose = { ...msg('agent:gtm', ['human:owner'], 'ACK', T + H, q), in_reply_to: 'else' }; const system = { ...msg('agent:gtm', ['human:owner'], 'ACK', T + H, q), kind: 'system' };
  for (const x of [other, spoof, self, loose, system]) assert.deepEqual(of([q, x], q), [['agent:gtm', 'waiting']]); assert.equal(acknowledgements([q, msg('agent:gtm', ['human:owner'], 'ACK', T + H, q)]).size, 1, 'an acknowledgement is not itself acknowledged');
});

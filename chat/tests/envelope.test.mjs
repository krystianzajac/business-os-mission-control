import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validateEnvelope, buildEnvelope, newMessageId, stripStructured, isDateTime, AGENT_TYPES } from '../lib/envelope.js';
import { demoData } from '../fixtures/demo.js';
import { realEnvelopeCheck, connectSkip, requireConnect } from './helpers.mjs';

const real = realEnvelopeCheck();
const NOW = Date.parse('2026-11-29T10:00:00Z');
const base = () => buildEnvelope({ from: 'human:owner', to: ['agent:gtm'], type: 'QUESTION', now: NOW, messageId: 'MC-CHAT-ABC123-X1Y2' });

// Each case: a mutation of a valid QUESTION envelope.
const CASES = {
  'valid question': (e) => e,
  'valid status': () => buildEnvelope({ from: 'human:owner', to: ['agent:gtm', 'agent:finance'], type: 'STATUS', now: NOW }),
  'valid reply with in_reply_to': (e) => ({ ...e, in_reply_to: ['MC-CHAT-PREV-1'] }),
  'valid ulid id': (e) => ({ ...e, message_id: '01J9Z3W6Q8K2N4P6R8T0V2X4Y6' }),
  'valid cc and label': (e) => ({ ...e, cc: ['human:ops-manager'], label: 'Newsletter' }),
  'valid evidence': (e) => ({ ...e, evidence: [{ label: 'TESTED LOCALLY', ref: 'chat/tests', revision: 'abcdef1' }] }),
  'valid subject_ref ack': () => ({ ...buildEnvelope({ from: 'agent:gtm', to: ['human:owner'], type: 'ACK', now: NOW }), subject_ref: 'https://example.com/x' }),
  'missing from': ({ from, ...e }) => e,
  'extra key': (e) => ({ ...e, approved: true }),
  'bad schema_version': (e) => ({ ...e, schema_version: '0.2' }),
  'bad profile': (e) => ({ ...e, profile: 'act-v1' }),
  'bad message id lower case': (e) => ({ ...e, message_id: 'mc-chat-1' }),
  'bad message id long middle': (e) => ({ ...e, message_id: 'MC-ABCDEFGHIJKLM-1' }),
  'bad principal': (e) => ({ ...e, from: 'Human:Owner' }),
  'principal too short': (e) => ({ ...e, from: 'human:a' }),
  'empty to': (e) => ({ ...e, to: [] }),
  'duplicate to': (e) => ({ ...e, to: ['agent:gtm', 'agent:gtm'] }),
  'unknown type': (e) => ({ ...e, type: 'APPROVAL' }),
  'authority claim': (e) => ({ ...e, authority: { claim: 'references_authority' } }),
  'authority extra': (e) => ({ ...e, authority: { claim: 'information_only', by: 'x' } }),
  'answer without due': ({ due, ...e }) => e,
  'bad date': (e) => ({ ...e, created_at: '2026-13-01T00:00:00Z' }),
  'date without zone': (e) => ({ ...e, created_at: '2026-11-29T10:00:00' }),
  'expected kind invalid': (e) => ({ ...e, expected_response: { kind: 'approval' } }),
  'expected extra': (e) => ({ ...e, expected_response: { kind: 'answer', by: 1 } }),
  'response without reply': (e) => ({ ...e, type: 'RESPONSE' }),
  'ack expecting answer': (e) => ({ ...e, type: 'ACK', in_reply_to: ['MC-CHAT-PREV-1'] }),
  'empty in_reply_to': (e) => ({ ...e, in_reply_to: [] }),
  'bad evidence label': (e) => ({ ...e, evidence: [{ label: 'VERIFIED', ref: 'x' }] }),
  'bad subject_ref': (e) => ({ ...e, subject_ref: 'not a uri' }),
  'not an object': () => ['x'],
};
// Rules that live in connect tools/envelope.mjs, not in the JSON schema.
const SEMANTIC = {
  'due before created': (e) => ({ ...e, due: '2026-11-29T09:00:00Z' }),
  'reply to itself': (e) => ({ ...e, in_reply_to: [e.message_id] }),
  'sender in to': (e) => ({ ...e, to: ['agent:gtm', 'human:owner'] }),
};

test('hand-written validator agrees with ajv on the real schema', { skip: connectSkip }, () => {
  requireConnect();
  for (const [name, mutate] of Object.entries(CASES)) {
    const env = mutate(base());
    assert.equal(validateEnvelope(env).valid, real(env), `${name}: hand ${JSON.stringify(validateEnvelope(env).errors)} vs ajv ${JSON.stringify(real.errors)}`);
  }
});

test('semantic rules are enforced on top of the schema', () => {
  for (const [name, mutate] of Object.entries(SEMANTIC)) {
    const env = mutate(base());
    if (real) assert.equal(real(env), true, `${name} is schema-valid`);
    assert.equal(validateEnvelope(env).valid, false, name);
  }
});

test('built envelopes are valid for every human and agent type, and match the brief', () => {
  const q = base();
  assert.deepEqual(q.expected_response, { kind: 'answer' });
  assert.equal(Date.parse(q.due) - Date.parse(q.created_at), 24 * 3600e3);
  assert.deepEqual(q.authority, { claim: 'information_only' });
  for (const type of ['QUESTION', 'STATUS', ...AGENT_TYPES]) {
    const env = buildEnvelope({ from: 'agent:gtm', to: ['human:owner'], type, inReplyTo: 'MC-CHAT-PREV-1', now: NOW });
    assert.ok(validateEnvelope(env).valid, type);
    if (real) assert.ok(real(env), `${type} ajv ${JSON.stringify(real.errors)}`);
  }
});

const ID = /^[A-Z]{2,6}-[A-Z0-9]{2,12}-[A-Z0-9-]{1,24}$/;
test('message ids made in the same millisecond never collide', () => {
  const ids = new Set(Array.from({ length: 50000 }, () => newMessageId('KZ', NOW)));
  assert.equal(ids.size, 50000);
  for (const id of ids) assert.match(id, ID);
});

test('message ids are crypto-random: Math.random is never used, and without crypto no id is made', () => {
  const real = Math.random; Math.random = () => { throw new Error('Math.random used'); };
  try { assert.match(newMessageId('MC', NOW), ID); } finally { Math.random = real; }
  assert.throws(() => newMessageId('MC', NOW, () => { throw new Error('no crypto'); }), /no crypto/);
});

test('message ids: every symbol is equally likely, all 15 positions vary, and the longest prefix and times still fit the pattern', () => {
  // Bytes 252 to 255 would favour the first four symbols, so they are drawn again.
  for (const [byte, draws, tail] of [[251, 1, 'Z'], [252, 2, '0'], [253, 2, '0'], [254, 2, '0'], [255, 2, '0'], [0, 1, '0'], [36, 1, '0'], [35, 1, 'Z']]) {
    let calls = 0; const id = newMessageId('MC', NOW, (a) => a.fill(calls++ ? 0 : byte));
    assert.equal(calls, draws, String(byte)); assert.equal(id.split('-').pop(), tail.repeat(15), String(byte));
  }
  const tails = Array.from({ length: 2000 }, () => newMessageId('MC', NOW).split('-').pop());
  for (let i = 0; i < 15; i++) assert.equal(new Set(tails.map((t) => t[i])).size, 36, `position ${i}`);
  for (const now of [0, NOW, Date.parse('2059-12-31T00:00:00Z'), Date.parse('2200-01-01T00:00:00Z'), 8.64e15]) { const x = newMessageId('ABCDEF', now); assert.match(x, ID, String(now)); assert.ok(x.split('-').pop().length >= 12, x); }
});

test('generated ids pass the real schema', { skip: connectSkip }, () => {
  const check = realEnvelopeCheck();
  for (const now of [NOW, Date.parse('2200-01-01T00:00:00Z')]) { const env = buildEnvelope({ from: 'agent:gtm', to: ['human:owner'], type: 'QUESTION', now: NOW, messageId: newMessageId('ABCDEF', now) }); assert.ok(validateEnvelope(env).valid); assert.ok(check(env), JSON.stringify(check.errors)); }
});

test('every demo fixture envelope is valid against the real schema', { skip: connectSkip }, () => {
  requireConnect();
  for (const c of demoData(NOW)) for (const m of c.messages.filter((x) => x.kind === 'message')) {
    assert.ok(real(m.envelope), `${m.id}: ${JSON.stringify(real.errors)}`);
    assert.ok(validateEnvelope(m.envelope).valid, m.id);
    assert.equal(m.envelope.from, m.author);
  }
});

test('structured blocks are stripped from display text', () => {
  const r = stripStructured('Hello\n\n<!-- connect-envelope v0.1 -->\n```json\n{"a":1}\n```');
  assert.deepEqual(r, { text: 'Hello', structured: true });
  assert.deepEqual(stripStructured('plain'), { text: 'plain', structured: false });
  assert.ok(isDateTime('2024-02-29T00:00:00Z') && !isDateTime('2025-02-29T00:00:00Z'));
});

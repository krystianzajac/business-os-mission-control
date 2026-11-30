import { test } from 'node:test';
import assert from 'node:assert/strict';
import { handle, inbox } from '../functions/_lib/server.js';
import { hashKey, generateKey, timingSafeEqual, agentForKey } from '../functions/_lib/keys.js';
import { validateEnvelope } from '../lib/envelope.js';
import { fakeD1, directory, realEnvelopeCheck } from './helpers.mjs';
import { issuer } from './jwt.mjs';

const team = 'example-team';
const AUD = 'aud-123';
let clock = Date.parse('2026-11-29T10:00:00Z');

async function setup() {
  const db = fakeD1();
  const env = { CHAT_DB: db, CF_ACCESS_TEAM: team, CF_ACCESS_AUD: AUD, CHAT_ALLOWED_DOMAINS: 'corp.example,example.com', CHAT_DIRECTORY_JSON: JSON.stringify(directory) };
  const iss = await issuer();
  const opts = { now: () => clock, getKeys: async () => [iss.jwk], fetch: () => { throw new Error('no network in tests'); } };
  const keys = {};
  for (const p of ['agent:gtm', 'agent:finance']) {
    keys[p] = generateKey();
    db.raw.prepare('INSERT INTO agent_keys (principal, key_hash, created_at) VALUES (?, ?, ?)').run(p, await hashKey(keys[p]), 'now');
  }
  const jwt = (email) => iss.sign({ iss: `https://${team}.cloudflareaccess.com`, aud: [AUD], email, exp: clock / 1000 + 600 });
  const call = async (method, path, { email, key, body, csrf = true, headers = {} } = {}) => {
    const h = { ...headers };
    if (email) h['cf-access-jwt-assertion'] = await jwt(email);
    if (key) h.authorization = `Bearer ${key}`;
    if (csrf && method !== 'GET') h['x-business-os-chat'] = '1';
    const res = await handle(new Request(`https://chat.example/chat/api/${path}`, { method, headers: h, body: body ? JSON.stringify(body) : undefined }), env, opts);
    const type = res.headers.get('content-type') || '';
    return { status: res.status, headers: res.headers, json: type.startsWith('application/json') ? await res.json() : null, bytes: type.startsWith('application/json') ? null : new Uint8Array(await res.arrayBuffer()) };
  };
  return { db, env, keys, call };
}

test('agent keys: only hashes stored, constant-time compare, revocation works', async () => {
  const { db, keys } = await setup();
  assert.equal((await db.prepare('SELECT count(*) AS n FROM agent_keys WHERE key_hash LIKE ?1').bind('business_os_ak_%').first()).n, 0);
  assert.equal(await agentForKey(db, keys['agent:gtm']), 'agent:gtm');
  assert.equal(await agentForKey(db, `${keys['agent:gtm']}x`), null);
  assert.equal(await agentForKey(db, 'not-a-key'), null);
  db.raw.prepare('UPDATE agent_keys SET revoked_at = ? WHERE principal = ?').run('now', 'agent:gtm');
  assert.equal(await agentForKey(db, keys['agent:gtm']), null);
  assert.ok(timingSafeEqual('abc', 'abc') && !timingSafeEqual('abc', 'abd') && !timingSafeEqual('abc', 'abcd'));
  assert.match(await hashKey('x'), /^[0-9a-f]{64}$/);
});

test('people: Access identity, CSRF header, and posting only as themselves', async () => {
  const { call } = await setup();
  assert.equal((await call('GET', 'me')).status, 401, 'no Access token');
  assert.equal((await call('GET', 'me', { email: 'stranger@elsewhere.example' })).status, 403);
  const me = await call('GET', 'me', { email: 'owner@example.com' });
  assert.equal(me.json.me.principal, 'human:owner');
  assert.equal(me.json.directory.principals[0].emails, undefined, 'emails stay server-side');
  assert.match((await call('GET', 'me', { email: 'new.person@corp.example' })).json.me.principal, /^human:m-[a-z2-7]{52}$/);

  assert.equal((await call('POST', 'conversations', { email: 'owner@example.com', body: { agents: ['agent:gtm'] }, csrf: false })).status, 403, 'CSRF header required');
  assert.equal((await call('POST', 'conversations', { email: 'owner@example.com', body: { agents: ['agent:gtm'] }, headers: { origin: 'https://evil.example' } })).status, 403, 'cross-origin refused');
  assert.equal((await call('POST', 'conversations', { email: 'owner@example.com', body: { agents: ['human:ops-manager'] } })).status, 400, 'only agents');
  const c = (await call('POST', 'conversations', { email: 'owner@example.com', body: { agents: ['agent:gtm'] } })).json.conversation;
  assert.equal(c.title, 'Chat: Remy');
  assert.equal((await call('POST', 'conversations', { email: 'owner@example.com', body: { agents: ['agent:gtm'] } })).json.conversation.id, c.id, 'existing 1:1 reused');

  const posted = await call('POST', `conversations/${c.id}/messages`, { email: 'owner@example.com', body: { text: 'Hello', type: 'QUESTION', from: 'agent:gtm' } });
  assert.equal(posted.status, 201);
  const m = posted.json.message;
  assert.equal(m.author, 'human:owner');
  assert.equal(m.envelope.from, 'human:owner', 'a from field in the request is ignored');
  assert.deepEqual(m.envelope.to, ['agent:gtm']);
  assert.ok(validateEnvelope(m.envelope).valid);
  const real = realEnvelopeCheck(); if (real) assert.ok(real(m.envelope));
  assert.equal((await call('POST', `conversations/${c.id}/messages`, { email: 'owner@example.com', body: { text: 'x', type: 'RESPONSE' } })).status, 400, 'people send QUESTION or STATUS');
  assert.equal((await call('GET', `conversations/${c.id}/messages`, { email: 'ops@example.com' })).status, 404, 'non-participants cannot read');
});

test('agents: bearer key only, own principal only, inbox clears on answer', async () => {
  const { call, keys, db } = await setup();
  const c = (await call('POST', 'conversations', { email: 'owner@example.com', body: { agents: ['agent:gtm'] } })).json.conversation;
  clock += 1000;
  const q = (await call('POST', `conversations/${c.id}/messages`, { email: 'owner@example.com', body: { text: 'Draft subject lines?', type: 'QUESTION' } })).json.message;
  clock += 1000;
  const st = (await call('POST', `conversations/${c.id}/messages`, { email: 'owner@example.com', body: { text: 'FYI', type: 'STATUS' } })).json.message;

  assert.equal((await call('GET', 'agent/inbox', { email: 'owner@example.com' })).status, 401, 'people cannot use agent endpoints without a key');
  assert.equal((await call('GET', 'agent/inbox', { key: 'business_os_ak_wrongwrongwrongwrongwrong' })).status, 401);
  assert.equal((await call('GET', 'me', { key: keys['agent:gtm'] })).status, 401, 'keys do not work on people endpoints');

  let box = (await call('GET', 'agent/inbox', { key: keys['agent:gtm'] })).json.inbox;
  assert.deepEqual(box.map((x) => x.id), [q.id, st.id]);
  assert.equal(box[0].overdue, false);
  assert.equal((await call('GET', 'agent/inbox', { key: keys['agent:finance'] })).json.inbox.length, 0, 'not addressed to finance');

  assert.equal((await call('POST', `agent/conversations/${c.id}/messages`, { key: keys['agent:finance'], body: { text: 'Me too', type: 'RESPONSE', in_reply_to: q.id } })).status, 404, 'agent outside the conversation');
  assert.equal((await call('POST', `agent/conversations/${c.id}/messages`, { key: keys['agent:gtm'], body: { text: 'x', type: 'QUESTION', in_reply_to: q.id } })).status, 400, 'agents send reply types');
  assert.equal((await call('POST', `agent/conversations/${c.id}/messages`, { key: keys['agent:gtm'], body: { text: 'x', type: 'RESPONSE' } })).status, 400, 'agent replies need in_reply_to');

  clock += 1000;
  const ack = await call('POST', `agent/conversations/${c.id}/messages`, { key: keys['agent:gtm'], body: { type: 'ACK', in_reply_to: q.id, from: 'agent:finance' } });
  assert.equal(ack.status, 201);
  assert.equal(ack.json.message.envelope.from, 'agent:gtm');
  assert.deepEqual(ack.json.message.envelope.to, ['human:owner']);
  assert.equal(ack.json.message.envelope.expected_response, undefined);
  box = (await call('GET', 'agent/inbox', { key: keys['agent:gtm'] })).json.inbox;
  assert.deepEqual(box.map((x) => [x.id, x.acknowledged]), [[q.id, true], [st.id, false]], 'ACK keeps a question in the inbox');

  clock += 25 * 3600e3;
  assert.equal((await inbox(db, 'agent:gtm', clock))[0].overdue, true);
  await call('POST', `agent/conversations/${c.id}/messages`, { key: keys['agent:gtm'], body: { text: 'Three options', type: 'RESPONSE', in_reply_to: q.id } });
  await call('POST', `agent/conversations/${c.id}/messages`, { key: keys['agent:gtm'], body: { type: 'ACK', in_reply_to: st.id, no_reply_needed: true } });
  assert.equal((await call('GET', 'agent/inbox', { key: keys['agent:gtm'] })).json.inbox.length, 0);

  const all = (await call('GET', `conversations/${c.id}/messages`, { email: 'owner@example.com' })).json.messages;
  assert.equal(all.length, 5);
  for (const m of all) assert.ok(validateEnvelope(m.envelope).valid, m.id);
});

test('hiding is gone; old system rows are no preview and no work', async () => {
  const { call, keys, db } = await setup();
  const c = (await call('POST', 'conversations', { email: 'owner@example.com', body: { agents: ['agent:gtm'] } })).json.conversation;
  clock += 1000;
  const q = (await call('POST', `conversations/${c.id}/messages`, { email: 'owner@example.com', body: { text: 'Plan?', type: 'QUESTION' } })).json.message;
  const st = (await call('POST', `conversations/${c.id}/messages`, { email: 'owner@example.com', body: { text: 'FYI', type: 'STATUS' } })).json.message;
  clock += 1000;
  db.raw.prepare("INSERT INTO messages (id, conversation_id, kind, author, body, payload, in_reply_to, created_at) VALUES ('OLD-SYS', ?, 'system', 'agent:gtm', '', '{\"type\":\"commitment\"}', ?, ?)").run(c.id, q.id, new Date(clock).toISOString()); void st;
  const msgs = (await call('GET', `conversations/${c.id}/messages`, { email: 'owner@example.com' })).json.messages;
  assert.deepEqual(msgs.map((m) => m.kind), ['message', 'message', 'system']);
  assert.equal((await call('GET', 'conversations', { email: 'owner@example.com' })).json.conversations[0].last.kind, 'message', 'previews skip system events');
  assert.equal((await call('GET', 'agent/inbox', { key: keys['agent:gtm'] })).json.inbox.length, 2, 'system events never reach the inbox');
  assert.deepEqual((await call('GET', 'agents/agent%3Agtm/summary', { email: 'owner@example.com' })).json, { open: 1, overdue: 0 });

  for (const path of ['hide', 'members']) assert.equal((await call('POST', `conversations/${c.id}/${path}`, { email: 'owner@example.com', csrf: false, body: { leave: true } })).status, 403, 'CSRF header required');
  assert.equal((await call('POST', `conversations/${c.id}/hide`, { email: 'owner@example.com' })).status, 404, 'hiding is gone');
});

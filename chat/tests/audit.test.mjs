import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { handle } from '../functions/_lib/server.js';
import { hashKey, agentForKey } from '../functions/_lib/keys.js';
import { createKey, rotateKey, revokeKey, listSql, flags } from '../tools/new-agent-key.mjs';
import { fakeD1, directory } from './helpers.mjs';
import { issuer } from './jwt.mjs';

const team = 'example-team'; const AUD = 'aud-1';
let clock = Date.parse('2026-11-29T10:00:00Z');

async function setup() {
  const db = fakeD1();
  const env = { CHAT_DB: db, CF_ACCESS_TEAM: team, CF_ACCESS_AUD: AUD, CHAT_ALLOWED_DOMAINS: 'corp.example,example.com', CHAT_DIRECTORY_JSON: JSON.stringify(directory) };
  const iss = await issuer();
  const opts = { now: () => clock, getKeys: async () => [iss.jwk], fetch: () => { throw new Error('no network'); } };
  const jwt = (email, extra = {}) => iss.sign({ iss: `https://${team}.cloudflareaccess.com`, aud: [AUD], email, iat: clock / 1000, exp: clock / 1000 + 600, ...extra });
  const call = async (method, path, { email, key, body, token, extra } = {}) => {
    const h = {};
    if (email || token) h['cf-access-jwt-assertion'] = token || await jwt(email, extra);
    if (key) h.authorization = `Bearer ${key}`;
    if (method !== 'GET' && !key) h['x-business-os-chat'] = '1';
    const res = await handle(new Request(`https://chat.example/chat/api/${path}`, { method, headers: h, body: body ? JSON.stringify(body) : undefined }), env, opts);
    return { status: res.status, json: (res.headers.get('content-type') || '').startsWith('application/json') ? await res.json() : null };
  };
  const rows = (where = '1') => db.raw.prepare(`SELECT * FROM audit_log WHERE ${where} ORDER BY id`).all();
  const issue = async (principal, label = 'main') => {
    const r = await createKey({ principal, owner: 'human:owner', label, operator: 'human:admin', now: new Date(clock).toISOString() });
    db.raw.exec(r.sql); return r.key;
  };
  return { db, call, rows, issue, jwt };
}

test('key lifecycle: create, throttled last_used_at, rotate, revoke, list', async () => {
  const { db, rows, issue } = await setup();
  const k1 = await issue('agent:gtm', 'scheduler');
  const row = () => db.raw.prepare('SELECT * FROM agent_keys WHERE principal = ?').all('agent:gtm');
  assert.equal(row()[0].owner, 'human:owner');
  assert.equal(row()[0].last_used_at, null);
  assert.equal(row()[0].key_hash, await hashKey(k1));
  assert.deepEqual(rows("event = 'key_create'").map((r) => [r.actor, r.actor_kind, JSON.parse(r.detail).principal, JSON.parse(r.detail).claimed_operator]), [['operator_unverified', 'unverified', 'agent:gtm', 'human:admin']]);

  const use = (now) => agentForKey(db, k1, { now, requestId: 'r' });
  assert.equal(await use(clock), 'agent:gtm');
  const first = row()[0].last_used_at;
  assert.equal(first, new Date(clock).toISOString());
  await use(clock + 30e3);
  assert.equal(row()[0].last_used_at, first, 'within a minute: no write');
  assert.equal(rows("event = 'agent_key_use'").length, 1);
  await use(clock + 61e3);
  assert.equal(row()[0].last_used_at, new Date(clock + 61e3).toISOString());
  assert.equal(rows("event = 'agent_key_use'").length, 2);

  const rot = await rotateKey({ principal: 'agent:gtm', operator: 'human:admin', now: new Date(clock + 120e3).toISOString() });
  db.raw.exec(rot.sql);
  assert.equal(await agentForKey(db, k1), null, 'old key revoked');
  assert.equal(await agentForKey(db, rot.key), 'agent:gtm', 'new key accepted');
  const newHash = await hashKey(rot.key);
  const rotated = row().find((r) => r.key_hash === newHash);
  assert.equal(rotated.label, 'scheduler'); assert.equal(rotated.owner, 'human:owner');
  assert.equal(rows("event = 'key_rotate'").length, 1);

  const rev = revokeKey({ principal: 'agent:gtm', operator: 'human:admin', label: 'other' }); db.raw.exec(rev.sql);
  assert.equal(await agentForKey(db, rot.key), 'agent:gtm', 'other label untouched');
  db.raw.exec(revokeKey({ principal: 'agent:gtm', operator: 'human:admin' }).sql);
  assert.equal(await agentForKey(db, rot.key), null, 'revoked key rejected');
  assert.equal(rows("event = 'key_revoke'").length, 1, 'revoking a label with no active key writes no audit row');

  const list = db.raw.prepare(listSql()).all();
  assert.equal(list.length, 2);
  assert.deepEqual(Object.keys(list[0]), ['principal', 'domain', 'owner', 'label', 'created_at', 'last_used_at', 'revoked_at']);
  assert.ok(!JSON.stringify(list).includes(await hashKey(k1)));
  assert.ok(!listSql().includes('key_hash'));
});

test('key tool rejects unsafe or malformed input', async () => {
  const op = 'human:admin';
  await assert.rejects(createKey({ principal: 'agent:gtm', owner: 'agent:x', label: 'a', operator: op }));
  await assert.rejects(createKey({ principal: 'human:x', owner: 'human:owner', label: 'a', operator: op }));
  await assert.rejects(createKey({ principal: 'agent:gtm', owner: 'human:owner', label: "x'; DROP TABLE agent_keys;--", operator: op }));
  assert.throws(() => revokeKey({ principal: 'agent:gtm', label: 'a"b', operator: op }));
  await assert.rejects(createKey({ principal: 'agent:gtm', owner: 'human:owner', label: 'a' }), /--operator/);
  await assert.rejects(createKey({ principal: 'agent:gtm', owner: 'human:owner', label: 'a', operator: 'agent:gtm' }), /--operator/);
  await assert.rejects(rotateKey({ principal: 'agent:gtm' }), /--operator/);
  assert.throws(() => revokeKey({ principal: 'agent:gtm' }), /--operator/);
  await assert.rejects(rotateKey({ principal: 'agent:gtm', operator: op, createIfMissing: true }), /--owner/);
  assert.deepEqual(flags(['--principal', 'agent:gtm', '--create-if-missing', '--operator', 'human:admin']), { principal: 'agent:gtm', 'create-if-missing': true, operator: 'human:admin' });
  assert.throws(() => flags(['--operator', '--principal', 'agent:gtm']), /needs a value/);
  // The CLI wraps the SQL in double quotes for the shell.
  for (const sql of [(await createKey({ principal: 'agent:gtm', owner: 'human:owner', label: 'a', operator: op })).sql, (await rotateKey({ principal: 'agent:gtm', operator: op })).sql,
    (await rotateKey({ principal: 'agent:gtm', operator: op, createIfMissing: true, owner: 'human:owner', label: 'a' })).sql, revokeKey({ principal: 'agent:gtm', operator: op, label: 'a' }).sql]) assert.ok(!/["$`\\]/.test(sql), sql);
});

test('audit rows for every event type, with request ids', async () => {
  const { call, rows, issue } = await setup();
  const key = await issue('agent:gtm');
  const c = (await call('POST', 'conversations', { email: 'owner@example.com', body: { agents: ['agent:gtm'] } })).json.conversation;
  await call('POST', 'conversations', { email: 'owner@example.com', body: { agents: ['agent:gtm'] } });
  const m = (await call('POST', `conversations/${c.id}/messages`, { email: 'owner@example.com', body: { text: 'Hi' } })).json.message;
  await call('POST', `agent/conversations/${c.id}/messages`, { key, body: { text: 'Hello', type: 'RESPONSE', in_reply_to: m.id } });
  const events = rows().map((r) => r.event);
  for (const e of ['sign_in', 'conversation_create', 'message_post', 'agent_key_use', 'key_create']) assert.ok(events.includes(e), e);
  assert.equal(events.filter((e) => e === 'conversation_create').length, 1, 'reused conversation is not a creation');
  assert.equal(rows("event = 'agent_key_use'").length, 1, 'three agent calls inside a minute: one row');
  const post = rows("event = 'message_post' AND actor_kind = 'agent'")[0];
  assert.equal(post.actor, 'agent:gtm'); assert.ok(post.request_id); assert.equal(JSON.parse(post.detail).type, 'RESPONSE');
});

test('Access token reuse gives one sign-in row; a new token gives another', async () => {
  const { call, rows, jwt } = await setup();
  const t = await jwt('owner@example.com');
  for (let i = 0; i < 3; i++) assert.equal((await call('GET', 'me', { token: t })).status, 200);
  assert.equal(rows("event = 'sign_in'").length, 1);
  clock += 1000;
  await call('GET', 'me', { email: 'owner@example.com' });
  assert.equal(rows("event = 'sign_in'").length, 2);
  assert.equal(rows("event = 'sign_in'")[0].actor_kind, 'human');
});

test('no session of our own: an expired or no-longer-issued token stops working', async () => {
  const { call, rows } = await setup();
  const token = await (await setup()).jwt('owner@example.com'); // signed by another issuer: unknown to this app
  assert.equal((await call('GET', 'me', { token })).status, 401);
  const s = await setup();
  const t = await s.jwt('owner@example.com');
  assert.equal((await s.call('GET', 'me', { token: t })).status, 200);
  clock += 601e3 + 60e3; // past exp plus skew: Access issues no replacement once the user is removed
  assert.equal((await s.call('GET', 'me', { token: t })).status, 401);
  assert.equal((await s.call('GET', 'me', { email: 'ex@elsewhere.example' })).status, 403, 'removed from the domain and directory');
  assert.equal(rows().length, 0);
});

test('no API route can modify the audit table; the database refuses it too', async () => {
  const src = ['server', 'audit', 'keys', 'admin'].map((f) => readFileSync(new URL(`../functions/_lib/${f}.js`, import.meta.url), 'utf8')).join('');
  assert.ok(!/(UPDATE|DELETE\s+FROM|REPLACE\s+INTO|DROP|ALTER)\s+(TABLE\s+)?audit_log/i.test(src), 'no code path updates or deletes audit_log');
  const { call, rows, db } = await setup();
  await call('GET', 'me', { email: 'owner@example.com' });
  for (const [m, p] of [['DELETE', 'audit'], ['PUT', 'audit_log'], ['POST', 'audit'], ['GET', 'audit']]) assert.equal((await call(m, p, { email: 'owner@example.com' })).status, 404);
  assert.equal(rows().length, 1);
  assert.throws(() => db.raw.exec("UPDATE audit_log SET actor = 'x'"), /append-only/);
  assert.throws(() => db.raw.exec('DELETE FROM audit_log'), /append-only/);
});

/** Run the tool's SQL statement by statement, as wrangler does; returns the rows of each SELECT. */
function runSql(db, sql) {
  const out = [];
  for (const st of sql.split(/;\s*/).filter(Boolean)) {
    if (/^SELECT/i.test(st)) out.push(...db.raw.prepare(st).all().map((r) => ({ ...r })));
    else db.raw.prepare(st).run();
  }
  return out;
}

test('rotate with no active key fails loudly: no new key, no audit row', async () => {
  const { db, rows, issue } = await setup();
  const keyCount = () => db.raw.prepare('SELECT count(*) AS n FROM agent_keys').get().n;
  const r = await rotateKey({ principal: 'agent:finance', operator: 'human:admin', now: new Date(clock).toISOString() });
  assert.throws(() => db.raw.exec(r.sql), /refused: no active agent key to rotate/);
  assert.throws(() => runSql(db, r.sql), /refused/);
  assert.equal(keyCount(), 0); assert.equal(rows().length, 0);
  // All keys revoked: still no active key, still refused.
  await issue('agent:finance'); db.raw.exec(revokeKey({ principal: 'agent:finance', operator: 'human:admin' }).sql);
  const before = rows().length;
  assert.throws(() => db.raw.exec(r.sql), /refused/);
  assert.equal(keyCount(), 1); assert.equal(rows().length, before);
});

test('rotate --create-if-missing creates a key and audits the operator as unverified', async () => {
  const { db, rows } = await setup();
  const r = await rotateKey({ principal: 'agent:finance', operator: 'human:admin', createIfMissing: true, owner: 'human:owner', label: 'books', now: new Date(clock).toISOString() });
  assert.deepEqual(runSql(db, r.sql), [{ keys_revoked: 0 }]);
  assert.equal(await agentForKey(db, r.key), 'agent:finance');
  const [a] = rows("event = 'key_rotate'");
  assert.equal(a.actor, 'operator_unverified'); assert.equal(a.actor_kind, 'unverified');
  assert.deepEqual(JSON.parse(a.detail), { principal: 'agent:finance', revoked: 0, create_if_missing: true, claimed_operator: 'human:admin' });
  // With an active key present, --create-if-missing behaves as a normal rotate.
  const r2 = await rotateKey({ principal: 'agent:finance', operator: 'human:admin', createIfMissing: true, owner: 'human:owner', label: 'other', now: new Date(clock + 1).toISOString() });
  assert.deepEqual(runSql(db, r2.sql), [{ keys_revoked: 1 }]);
  assert.equal(await agentForKey(db, r.key), null);
  assert.equal(db.raw.prepare('SELECT label FROM agent_keys WHERE revoked_at IS NULL').get().label, 'books', 'label carried over');
  assert.equal(JSON.parse(rows("event = 'key_rotate'")[1].detail).revoked, 1);
});

test('revoke of a missing or already revoked key reports zero and writes no audit row', async () => {
  const { db, rows, issue } = await setup();
  const rev = (extra = {}) => runSql(db, revokeKey({ principal: 'agent:gtm', operator: 'human:admin', now: new Date(clock).toISOString(), ...extra }).sql);
  assert.deepEqual(rev(), [{ keys_revoked: 0 }]);
  assert.equal(rows("event = 'key_revoke'").length, 0);
  await issue('agent:gtm', 'a'); await issue('agent:gtm', 'b');
  assert.deepEqual(rev(), [{ keys_revoked: 2 }]);
  const [a] = rows("event = 'key_revoke'");
  assert.equal(a.actor, 'operator_unverified'); assert.equal(a.actor_kind, 'unverified');
  assert.deepEqual(JSON.parse(a.detail), { principal: 'agent:gtm', label: null, revoked: 2, claimed_operator: 'human:admin' });
  assert.deepEqual(rev(), [{ keys_revoked: 0 }], 'already revoked');
  assert.deepEqual(rev({ label: 'a' }), [{ keys_revoked: 0 }]);
  assert.equal(rows("event = 'key_revoke'").length, 1);
});

// Failure injection: a trigger makes one statement of a mutation fail. The whole change must roll back.
const inject = (db, table, op, when = '1') => db.raw.exec(`CREATE TRIGGER inject_${table}_${op} BEFORE ${op} ON ${table} WHEN ${when} BEGIN SELECT RAISE(ABORT, 'injected'); END;`);
const count = (db, sql) => db.raw.prepare(sql).get().n;

async function scenarios() {
  clock = Date.parse('2026-11-29T10:00:00Z');
  const s = await setup();
  const key = await s.issue('agent:gtm');
  const owner = { email: 'owner@example.com' };
  const c = (await s.call('POST', 'conversations', { ...owner, body: { agents: ['agent:gtm'] } })).json.conversation;
  const m = (await s.call('POST', `conversations/${c.id}/messages`, { ...owner, body: { text: 'Hi' } })).json.message;
  return { ...s, key, owner, c, m };
}
const CASES = [
  { event: 'conversation_create', table: 'conversations', op: 'INSERT', state: 'SELECT count(*) AS n FROM conversations',
    act: (s) => s.call('POST', 'conversations', { ...s.owner, body: { agents: ['agent:finance'] } }) },
  { event: 'message_post', table: 'messages', op: 'INSERT', state: 'SELECT count(*) AS n FROM messages',
    act: (s) => s.call('POST', `conversations/${s.c.id}/messages`, { ...s.owner, body: { text: 'Again' } }) },
  { event: 'message_post', table: 'messages', op: 'INSERT', state: 'SELECT count(*) AS n FROM messages', name: 'acknowledgement',
    act: (s) => s.call('POST', `agent/conversations/${s.c.id}/messages`, { key: s.key, body: { type: 'ACK', in_reply_to: s.m.id } }) },
  { event: 'agent_key_use', table: 'agent_keys', op: 'UPDATE', state: 'SELECT count(*) AS n FROM agent_keys WHERE last_used_at IS NOT NULL',
    act: (s) => s.call('GET', 'agent/inbox', { key: s.key }) },
];

for (const k of CASES) {
  test(`atomic: ${k.name || k.event} control, without injection the change and its audit row both land`, async () => {
    const s = await scenarios();
    const before = count(s.db, k.state); const audits = s.rows(`event = '${k.event}'`).length;
    const r = await k.act(s);
    assert.ok(r.status < 300, String(r.status));
    assert.notEqual(count(s.db, k.state), before);
    assert.equal(s.rows(`event = '${k.event}'`).length, audits + 1);
  });
  test(`atomic: ${k.name || k.event} rolls back when its audit insert fails`, async () => {
    const s = await scenarios();
    const before = count(s.db, k.state); const audits = s.rows(`event = '${k.event}'`).length;
    inject(s.db, 'audit_log', 'INSERT', `NEW.event = '${k.event}'`);
    const r = await k.act(s);
    assert.equal(r.status, 500, 'API reports an error');
    assert.equal(count(s.db, k.state), before, 'business change not committed');
    assert.equal(s.rows(`event = '${k.event}'`).length, audits);
  });
  test(`atomic: ${k.name || k.event} writes no audit row when the business statement fails`, async () => {
    const s = await scenarios();
    const before = count(s.db, k.state); const audits = s.rows(`event = '${k.event}'`).length;
    inject(s.db, k.table, k.op);
    const r = await k.act(s);
    assert.equal(r.status, 500, 'API reports an error');
    assert.equal(count(s.db, k.state), before);
    assert.equal(s.rows(`event = '${k.event}'`).length, audits, 'no audit row for a change that did not happen');
  });
}

test('atomic: a message whose row is refused leaves no audit row', async () => {
  const s = await setup();
  const key = await s.issue('agent:gtm');
  const c = (await s.call('POST', 'conversations', { email: 'owner@example.com', body: { agents: ['agent:gtm'] } })).json.conversation;
  const m = (await s.call('POST', `conversations/${c.id}/messages`, { email: 'owner@example.com', body: { text: 'Can you?', type: 'QUESTION' } })).json.message;
  inject(s.db, 'messages', 'INSERT', "NEW.author = 'agent:gtm'");
  const before = count(s.db, 'SELECT count(*) AS n FROM messages'); const audits = s.rows("event = 'message_post'").length;
  const r = await s.call('POST', `agent/conversations/${c.id}/messages`, { key, body: { type: 'ACK', in_reply_to: m.id } });
  assert.equal(r.status, 500);
  assert.equal(count(s.db, 'SELECT count(*) AS n FROM messages'), before, 'nothing kept');
  assert.equal(s.rows("event = 'message_post'").length, audits);
});

test('the fake D1 batch is all or nothing, like D1', async () => {
  const { db } = await setup();
  const ins = () => db.prepare("INSERT INTO conversations (id, title, kind, created_by, created_at) VALUES ('x', 't', 'pair', 'human:owner', 'now')");
  await assert.rejects(db.batch([ins(), ins()]), /UNIQUE/);
  assert.equal(count(db, 'SELECT count(*) AS n FROM conversations'), 0);
});

test('no route writes a business change outside a batch with its audit row', () => {
  const src = ['server', 'keys', 'admin'].map((f) => readFileSync(new URL(`../functions/_lib/${f}.js`, import.meta.url), 'utf8')).join('');
  assert.ok(!/\.run\(\)/.test(src), 'mutations go through commit(), never a lone .run()');
  assert.ok(!/\baudit\(/.test(src), 'no separate audit write');
});

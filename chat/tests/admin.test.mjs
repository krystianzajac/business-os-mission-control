// Admin key endpoints: the audit actor is the human verified from the Access JWT, never request text.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { handle } from '../functions/_lib/server.js';
import { hashKey, agentForKey } from '../functions/_lib/keys.js';
import { WARNING } from '../tools/new-agent-key.mjs';
import { fakeD1, directory } from './helpers.mjs';
import { issuer } from './jwt.mjs';

const team = 'example-team'; const AUD = 'aud-adm';
const clock = Date.parse('2026-11-29T10:00:00Z');
const OWNER = 'owner@example.com'; // human:owner, in the directory and in CHAT_ADMINS
const OPS = 'ops@example.com'; // human:ops-manager, in the directory, not an admin
const STRANGER = 'stranger@corp.example'; // human:stranger via the allowed domain, listed as admin, not in the directory

async function setup() {
  const db = fakeD1();
  const env = { CHAT_DB: db, CF_ACCESS_TEAM: team, CF_ACCESS_AUD: AUD, CHAT_ALLOWED_DOMAINS: 'corp.example,example.com', CHAT_DIRECTORY_JSON: JSON.stringify(directory), CHAT_ADMINS: 'human:owner, human:stranger' };
  const iss = await issuer();
  const opts = { now: () => clock, getKeys: async () => [iss.jwk], fetch: () => { throw new Error('no network'); } };
  const call = async (method, body, { email = OWNER, csrf = true, key } = {}) => {
    const h = {};
    if (email) h['cf-access-jwt-assertion'] = await iss.sign({ iss: `https://${team}.cloudflareaccess.com`, aud: [AUD], email, iat: clock / 1000, exp: clock / 1000 + 600 });
    if (key) h.authorization = `Bearer ${key}`;
    if (csrf && method !== 'GET') h['x-business-os-chat'] = '1';
    const res = await handle(new Request('https://chat.example/chat/api/admin/keys', { method, headers: h, body: body ? JSON.stringify(body) : undefined }), env, opts);
    return { status: res.status, json: await res.json() };
  };
  const audits = (where = "event LIKE 'key_%'") => db.raw.prepare(`SELECT * FROM audit_log WHERE ${where} ORDER BY id`).all();
  const keyCount = (where = '1') => db.raw.prepare(`SELECT count(*) AS n FROM agent_keys WHERE ${where}`).get().n;
  const create = (extra = {}) => call('POST', { action: 'create', principal: 'agent:gtm', owner: 'human:owner', label: 'scheduler', ...extra });
  return { db, env, call, audits, keyCount, create };
}

test('admin keys: unauthenticated 401, non-admin 403, admin not in the directory 403, CSRF required', async () => {
  const s = await setup();
  const body = { action: 'create', principal: 'agent:gtm', owner: 'human:owner', label: 'x' };
  assert.equal((await s.call('GET', null, { email: null })).status, 401);
  assert.equal((await s.call('POST', body, { email: null })).status, 401);
  const k = (await s.create()).json.key;
  assert.equal((await s.call('GET', null, { email: null, key: k })).status, 401, 'an agent key is not an Access identity');
  const before = s.keyCount(); const rows = s.audits().length;
  for (const email of [OPS, STRANGER]) {
    assert.equal((await s.call('GET', null, { email })).status, 403, email);
    for (const action of ['create', 'rotate', 'revoke']) assert.equal((await s.call('POST', { ...body, action }, { email })).status, 403, `${email} ${action}`);
  }
  // A caller-supplied operator or actor naming an admin changes nothing.
  assert.equal((await s.call('POST', { ...body, operator: 'human:owner', actor: 'human:owner' }, { email: OPS })).status, 403);
  assert.equal((await s.call('POST', body, { csrf: false })).status, 403, 'missing X-Business-OS-Chat');
  assert.equal(s.keyCount(), before); assert.equal(s.audits().length, rows, 'refused requests write nothing');
  assert.equal((await s.call('GET')).status, 200);
});

test('admin keys: the audit actor is the verified principal for create, rotate and revoke', async () => {
  const s = await setup();
  const spoof = { operator: 'human:not-in-directory', actor: 'human:not-in-directory', actor_kind: 'agent' };
  const c = await s.create(spoof);
  assert.equal(c.status, 201);
  assert.match(c.json.key, /^business_os_ak_/);
  assert.equal(await agentForKey(s.db, c.json.key), 'agent:gtm');
  const stored = s.db.raw.prepare('SELECT key_hash FROM agent_keys').all().map((r) => r.key_hash);
  assert.deepEqual(stored, [await hashKey(c.json.key)], 'only the hash is stored');
  assert.ok(!JSON.stringify(s.db.raw.prepare('SELECT * FROM agent_keys').all()).includes(c.json.key));
  const r = await s.call('POST', { action: 'rotate', principal: 'agent:gtm', ...spoof });
  assert.equal(r.status, 200); assert.equal(r.json.keys_revoked, 1);
  assert.equal(await agentForKey(s.db, c.json.key), null); assert.equal(await agentForKey(s.db, r.json.key), 'agent:gtm');
  const v = await s.call('POST', { action: 'revoke', principal: 'agent:gtm', ...spoof });
  assert.deepEqual(v.json, { principal: 'agent:gtm', keys_revoked: 1 });
  const rows = s.audits();
  assert.deepEqual(rows.map((a) => [a.event, a.actor, a.actor_kind]), [['key_create', 'human:owner', 'human'], ['key_rotate', 'human:owner', 'human'], ['key_revoke', 'human:owner', 'human']]);
  assert.deepEqual(rows.map((a) => JSON.parse(a.detail)), [
    { principal: 'agent:gtm', owner: 'human:owner', label: 'scheduler' },
    { principal: 'agent:gtm', revoked: 1 },
    { principal: 'agent:gtm', label: null, revoked: 1 },
  ]);
  assert.ok(rows.every((a) => a.request_id));
  assert.ok(!JSON.stringify(rows).includes('not-in-directory'));
});

test('admin keys: list never returns hashes or keys', async () => {
  const s = await setup();
  const k = (await s.create()).json.key;
  const l = await s.call('GET');
  assert.equal(l.status, 200); assert.equal(l.json.keys.length, 1);
  assert.deepEqual(Object.keys(l.json.keys[0]), ['principal', 'domain', 'owner', 'label', 'created_at', 'last_used_at', 'revoked_at']);
  const text = JSON.stringify(l.json);
  assert.ok(!text.includes(await hashKey(k)) && !text.includes(k) && !text.includes('key_hash'));
});

test('admin keys: rotate without an active key fails, create_if_missing needs owner and label, revoke of nothing writes nothing', async () => {
  const s = await setup();
  const r = await s.call('POST', { action: 'rotate', principal: 'agent:finance' });
  assert.equal(r.status, 409); assert.ok(!r.json.key);
  assert.equal(s.keyCount(), 0); assert.equal(s.audits().length, 0);
  assert.equal((await s.call('POST', { action: 'rotate', principal: 'agent:finance', create_if_missing: true })).status, 400);
  assert.equal((await s.call('POST', { action: 'rotate', principal: 'agent:finance', create_if_missing: true, owner: 'human:owner' })).status, 400);
  const m = await s.call('POST', { action: 'rotate', principal: 'agent:finance', create_if_missing: true, owner: 'human:owner', label: 'books' });
  assert.equal(m.status, 200); assert.equal(m.json.keys_revoked, 0);
  assert.equal(await agentForKey(s.db, m.json.key), 'agent:finance');
  assert.deepEqual(JSON.parse(s.audits()[0].detail), { principal: 'agent:finance', create_if_missing: true, revoked: 0 });

  const none = await s.call('POST', { action: 'revoke', principal: 'agent:gtm' });
  assert.deepEqual(none.json, { principal: 'agent:gtm', keys_revoked: 0 });
  assert.equal(s.audits("event = 'key_revoke'").length, 0, 'revoke of nothing writes no audit row');
  await s.create({ label: 'a' }); await s.create({ label: 'b' });
  assert.equal((await s.call('POST', { action: 'revoke', principal: 'agent:gtm', label: 'c' })).json.keys_revoked, 0);
  assert.equal((await s.call('POST', { action: 'revoke', principal: 'agent:gtm' })).json.keys_revoked, 2);
  assert.equal((await s.call('POST', { action: 'revoke', principal: 'agent:gtm' })).json.keys_revoked, 0);
  assert.deepEqual(s.audits("event = 'key_revoke'").map((a) => JSON.parse(a.detail).revoked), [2]);
  // Input checks: unknown or inactive agents, owners outside the directory, bad labels, unknown actions.
  for (const b of [{ action: 'create', principal: 'agent:nobody', owner: 'human:owner', label: 'x' }, { action: 'create', principal: 'agent:gtm', owner: 'human:stranger', label: 'x' },
    { action: 'create', principal: 'agent:gtm', owner: 'human:owner', label: "x'; --" }, { action: 'create', principal: 'agent:gtm', owner: 'human:owner' }, { action: 'delete', principal: 'agent:gtm' }]) {
    assert.equal((await s.call('POST', b)).status, 400, JSON.stringify(b));
  }
});

// Failure injection: one failing statement must roll back the key change and its audit row together.
const inject = (db, table, op, when = '1') => db.raw.exec(`CREATE TRIGGER inject_${table}_${op} BEFORE ${op} ON ${table} WHEN ${when} BEGIN SELECT RAISE(ABORT, 'injected'); END;`);
const ACTIONS = [
  { event: 'key_create', table: 'agent_keys', op: 'INSERT', body: { action: 'create', principal: 'agent:gtm', owner: 'human:owner', label: 'second' } },
  { event: 'key_rotate', table: 'agent_keys', op: 'UPDATE', body: { action: 'rotate', principal: 'agent:gtm' } },
  { event: 'key_revoke', table: 'agent_keys', op: 'UPDATE', body: { action: 'revoke', principal: 'agent:gtm' } },
];
for (const a of ACTIONS) {
  for (const where of ['audit', 'business']) {
    test(`admin keys atomic: ${a.event} rolls back when its ${where} statement fails`, async () => {
      const s = await setup();
      await s.create();
      const state = () => JSON.stringify(s.db.raw.prepare('SELECT * FROM agent_keys ORDER BY rowid').all());
      const before = state(); const rows = s.audits().length;
      if (where === 'audit') inject(s.db, 'audit_log', 'INSERT', `NEW.event = '${a.event}'`); else inject(s.db, a.table, a.op);
      const r = await s.call('POST', a.body);
      assert.equal(r.status, 500); assert.ok(!r.json.key, 'no key handed out for a change that did not commit');
      assert.equal(state(), before); assert.equal(s.audits().length, rows);
    });
  }
}

test('bootstrap CLI warns and records its actor as unverified, never as a person', async () => {
  const tool = fileURLToPath(new URL('../tools/new-agent-key.mjs', import.meta.url));
  for (const args of [['create', '--principal', 'agent:gtm', '--owner', 'human:owner', '--label', 'boot', '--operator', 'human:not-in-directory'], ['revoke', '--principal', 'agent:gtm', '--operator', 'human:x1']]) {
    const out = spawnSync(process.execPath, [tool, ...args], { encoding: 'utf8' });
    assert.equal(out.status, 0, out.stderr);
    assert.ok(out.stderr.includes(WARNING), 'warning printed');
    assert.match(WARNING, /not an authenticated identity/);
    const sql = out.stdout.match(/--command "([^"]+)"/)[1];
    assert.match(sql, /'operator_unverified', 'unverified'/);
    assert.ok(!/'human:[^']*', 'human'/.test(sql), 'no row labelled as an authenticated human');
  }
  const s = await setup();
  const out = spawnSync(process.execPath, [tool, 'create', '--principal', 'agent:gtm', '--owner', 'human:owner', '--label', 'boot', '--operator', 'human:not-in-directory'], { encoding: 'utf8' });
  s.db.raw.exec(out.stdout.match(/--command "([^"]+)"/)[1]);
  const [row] = s.audits();
  assert.equal(row.actor, 'operator_unverified'); assert.equal(row.actor_kind, 'unverified');
  assert.equal(JSON.parse(row.detail).claimed_operator, 'human:not-in-directory');
  assert.throws(() => s.db.raw.exec("INSERT INTO audit_log (at, actor, actor_kind, event) VALUES ('t', 'x', 'admin', 'e')"), /CHECK/);
});

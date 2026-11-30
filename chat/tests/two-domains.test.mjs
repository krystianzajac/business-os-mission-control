// Two allowed domains: one verified email is one person, and nobody lands on somebody else's identity.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { humanForEmail, publicDirectory } from '../lib/attribution.js';
import { validateEnvelope, buildEnvelope, PRINCIPAL_RE } from '../lib/envelope.js';
import { verifyAccessJwt } from '../functions/_lib/access.js';
import { handle } from '../functions/_lib/server.js';
import { generateKey, hashKey } from '../functions/_lib/keys.js';
import { fakeD1, directory, realEnvelopeCheck, connectSkip, requireConnect } from './helpers.mjs';
import { issuer } from './jwt.mjs';

const BOTH = ['example.com', 'example.org'];
const id = async (email, dir = directory, domains = BOTH) => (await humanForEmail(email, dir, domains))?.id ?? null;

test('the same local part on two domains is two people', async () => {
  const a = await id('sam@example.com'); const b = await id('sam@example.org');
  assert.ok(a && b);
  assert.notEqual(a, b);
});

test('only an explicit emails entry yields a directory principal', async () => {
  assert.equal(await id('owner@example.com'), 'human:owner');
  const ids = new Set(directory.principals.map((p) => p.id));
  for (const e of ['owner@example.org', 'ops-manager@example.com', 'ops-manager@example.org', 'ops.manager@example.com', 'gtm@example.com', 'owner+x@example.com']) {
    const got = await id(e);
    assert.ok(got, `${e} is still admitted as a member`);
    assert.ok(!ids.has(got), `${e} must not become ${got}`);
  }
  const bare = { principals: [{ id: 'human:founder', display_name: 'Founder', status: 'ACTIVE' }] };
  assert.notEqual(await id('founder@example.org', bare), 'human:founder');
  assert.equal((await humanForEmail('sam@example.org', directory, BOTH)).role, 'member');
});

test('an id cannot later coincide with a directory principal named like the local part', async () => {
  for (const e of ['founder@example.com', 'new-hire@example.org']) assert.notEqual(await id(e, { principals: [] }), `human:${e.split('@')[0]}`);
});

test('a directory principal that already holds the generated id is never handed to an address', async () => {
  const gen = await id('sam@example.org');
  assert.equal(await id('sam@example.org', { principals: [{ id: gen, display_name: 'Planted', status: 'ACTIVE' }] }), null);
});

test('dots, plus, punctuation and very long addresses never share an id, and every id fits the pattern', async () => {
  const long = 'a'.repeat(200);
  const emails = ['jo.bloggs', 'jobloggs', 'jo-bloggs', 'jo_bloggs', 'jo+bloggs', 'jo+a', 'jo+b', 'jo', 'j', '1', '--', 'jo.', '.jo', `${long}a`, `${long}b`, "o'neil", 'a/b', 'a=b']
    .flatMap((l) => BOTH.map((d) => `${l}@${d}`));
  const seen = new Map();
  for (const e of emails) {
    const got = await id(e);
    assert.ok(got, `${e} admitted`);
    assert.match(got, PRINCIPAL_RE);
    assert.ok(!seen.has(got), `${e} collides with ${seen.get(got)}`);
    seen.set(got, e);
  }
  // The same characters split differently between local part and domain.
  assert.notEqual(await id('a.example@com.example', directory, ['com.example', 'example.com.example']), await id('a@example.com.example', directory, ['com.example', 'example.com.example']));
});

test('case is the same mailbox: one id, also for the directory entry', async () => {
  assert.equal(await id('Sam@Example.ORG'), await id('sam@example.org'));
  assert.equal(await id('OWNER@EXAMPLE.COM'), 'human:owner');
});

const TRICKS = [
  ['Kelvin sign', 'Kim@example.com'], ['long s', 'ſam@example.com'], ['dotted capital I', 'İda@example.com'],
  ['fullwidth', 'ｓam@example.com'], ['Cyrillic o', 'оwner@example.com'], ['combining', 'ownér@example.com'],
  ['zero width', 'ow​ner@example.com'], ['Kelvin in the domain', 'sam@worK.example'], ['fullwidth at', 'sam＠example.com'],
  ['no-break space', ' owner@example.com'], ['space', ' owner@example.com'], ['newline', 'owner@example.com\n'], ['NUL', 'owner\u0000@example.com'],
  ['two at signs', 'owner@example.com@example.org'], ['quoted at', '"owner@example.com"@example.org'], ['no local part', '@example.com'],
  ['comma', 'owner@example.com,x@example.org'], ['over 254 characters', `${'a'.repeat(243)}@example.com`],
];
for (const [name, email] of TRICKS) {
  test(`refused, never normalised into somebody: ${name}`, async () => {
    assert.equal(await id(email, directory, [...BOTH, 'work.example']), null);
  });
}

test('a Unicode letter that lower-cases to ASCII does not survive the token check as that ASCII address', async () => {
  const now = Date.parse('2026-11-29T10:00:00Z'); const { jwk, sign } = await issuer();
  const dir = { principals: [{ id: 'human:kim', display_name: 'Kim', status: 'ACTIVE', emails: ['kim@example.com'] }] };
  const v = await verifyAccessJwt(await sign({ iss: 'https://t.cloudflareaccess.com', aud: ['a'], email: 'Kim@example.com', exp: now / 1000 + 600 }), { team: 't', aud: 'a', now, getKeys: async () => [jwk] });
  const h = v.ok ? await humanForEmail(v.email, dir, BOTH) : null;
  assert.equal(h, null);
});

test('an email listed for two people admits neither', async () => {
  const p = (x) => ({ id: `human:${x}`, display_name: x, status: 'ACTIVE', emails: ['shared@example.com'] });
  assert.equal(await id('shared@example.com', { principals: [p('one'), p('two')] }), null);
});

test('a suspended or retired person is refused, not re-admitted as a member', async () => {
  for (const status of ['SUSPENDED', 'RETIRED']) assert.equal(await id('gone@example.com', { principals: [{ id: 'human:gone', status, emails: ['gone@example.com'] }] }), null);
});

test('empty CHAT_ALLOWED_DOMAINS admits nobody', async () => {
  for (const domains of [[], [''], [' ', ''], ['', ',']]) {
    assert.equal(await id('sam@example.com', directory, domains), null);
    assert.equal(await id('owner@example.com', directory, domains), null, 'not even a listed person');
  }
});

test('exact domain match only', async () => {
  for (const d of ['sub.example.com', 'notexample.com', 'example.com.evil.example', 'example.comx', 'example.co', 'com', 'example.com.', '.example.com', 'xn--example-.com'])
    assert.equal(await id(`sam@${d}`), null, d);
  for (const entry of ['*.example.com', '*', '.example.com', '@example.com', 'com', 'example.com.', 'example.com/x', 'Kexample.com'])
    assert.equal(await id('sam@sub.example.com', directory, [entry]), null, entry);
  assert.ok(await id('sam@example.com', directory, [' Example.com ', '']), 'spaces and case in the setting are tolerated');
});

test('display names show the domain when two people look alike', async () => {
  const a = await humanForEmail('sam@example.com', directory, BOTH); const b = await humanForEmail('sam@example.org', directory, BOTH);
  assert.notEqual(a.name, b.name);
  assert.match(a.name, /example\.com/); assert.match(b.name, /example\.org/);
  const own = await humanForEmail('owner@example.org', directory, BOTH);
  assert.match(own.name, /example\.org/, 'a stranger is not shown as "owner"');
  assert.equal((await humanForEmail('owner@example.com', directory, BOTH)).name, 'Owner', 'unambiguous directory names are unchanged');
  const p = (x, name, d) => ({ id: `human:${x}`, display_name: name, status: 'ACTIVE', emails: [`${x}@${d}`] });
  const twins = { principals: [p('sam-a', 'Sam Lee', 'example.com'), p('sam-b', 'sam  lee', 'example.org')] };
  assert.equal((await humanForEmail('sam-a@example.com', twins, BOTH)).name, 'Sam Lee (example.com)');
  assert.deepEqual(publicDirectory(twins).principals.map((x) => x.display_name), ['Sam Lee (example.com)', 'sam  lee (example.org)']);
});

test('generated ids pass the real envelope schema', { skip: connectSkip }, async () => {
  requireConnect();
  const env = buildEnvelope({ from: await id('sam@example.org'), to: ['agent:gtm'], type: 'QUESTION', now: Date.parse('2026-11-29T10:00:00Z'), prefix: 'MC' });
  assert.ok(validateEnvelope(env).valid);
  const real = realEnvelopeCheck(); assert.ok(real(env), JSON.stringify(real.errors));
});

// ---------- through the API ----------
async function setup({ domains = BOTH.join(','), admins = 'human:owner' } = {}) {
  const db = fakeD1(); const iss = await issuer(); const clock = Date.parse('2026-11-29T10:00:00Z');
  const env = { CHAT_DB: db, CF_ACCESS_TEAM: 'example-team', CF_ACCESS_AUD: 'aud', CHAT_ALLOWED_DOMAINS: domains, CHAT_ADMINS: admins, CHAT_DOMAIN_AGENTS: '{"example.com":["agent:gtm"],"example.org":["agent:finance"]}', CHAT_DIRECTORY_JSON: JSON.stringify(directory) };
  const key = generateKey();
  db.raw.prepare('INSERT INTO agent_keys (principal, key_hash, created_at, domain) VALUES (?, ?, ?, ?)').run('agent:gtm', await hashKey(key), 'now', 'example.com');
  const call = async (method, path, { email, agent, body } = {}) => {
    const h = {};
    if (email) h['cf-access-jwt-assertion'] = await iss.sign({ iss: 'https://example-team.cloudflareaccess.com', aud: ['aud'], email, exp: clock / 1000 + 600 });
    if (agent) h.authorization = `Bearer ${key}`;
    if (method !== 'GET') h['x-business-os-chat'] = '1';
    const r = await handle(new Request(`https://chat.example/chat/api/${path}`, { method, headers: h, body: body ? JSON.stringify(body) : undefined }), env, { now: () => clock, getKeys: async () => [iss.jwk] });
    const type = r.headers.get('content-type') || '';
    return { status: r.status, json: type.startsWith('application/json') ? await r.json() : null };
  };
  return { db, call };
}

test('someone from one domain reaches only conversations they are in', async () => {
  const { db, call } = await setup(); const A = 'sam@example.com'; const B = 'sam@example.org';
  const c = (await call('POST', 'conversations', { email: A, body: { agents: ['agent:gtm'] } })).json.conversation;
  const q = (await call('POST', `conversations/${c.id}/messages`, { email: A, body: { text: 'private', type: 'QUESTION' } })).json.message;
  const ans = (await call('POST', `agent/conversations/${c.id}/messages`, { agent: true, body: { text: 'answer', type: 'RESPONSE', in_reply_to: q.id } }));
  assert.equal(ans.status, 201);
  assert.equal((await call('GET', `conversations/${c.id}/messages`, { email: A })).json.messages.length, 2);
  const before = db.raw.prepare('SELECT count(*) AS n FROM messages').get().n;
  assert.deepEqual((await call('GET', 'conversations', { email: B })).json.conversations, []);
  assert.equal((await call('GET', `conversations/${c.id}/messages`, { email: B })).status, 404);
  assert.equal((await call('POST', `conversations/${c.id}/messages`, { email: B, body: { text: 'x', type: 'STATUS' } })).status, 404);
  assert.equal((await call('POST', `conversations/${c.id}/members`, { email: B, body: { leave: true, room: c.room } })).status, 404);
  assert.equal((await call('POST', `conversations/${c.id}/messages`, { email: B, body: { type: 'ACK', in_reply_to: q.id } })).status, 404);
  assert.equal((await call('GET', 'agents/agent%3Agtm/summary', { email: B })).status, 404);
  const mine = (await call('POST', 'conversations', { email: B, body: { agents: ['agent:finance'] } })).json.conversation;
  assert.notEqual(mine.id, c.id);
  assert.equal((await call('POST', `conversations/${mine.id}/messages`, { email: B, body: { text: 'x', type: 'STATUS', in_reply_to: q.id } })).status, 400, 'cannot quote a message from outside the conversation');
  assert.equal(db.raw.prepare('SELECT count(*) AS n FROM messages').get().n, before);
});

test('no member, whatever the address, reaches the admin endpoints', async () => {
  // Even a setting that names ids members could have had must not open the door.
  const { call } = await setup({ admins: 'human:owner,human:sam,human:founder' });
  for (const email of ['owner@example.org', 'sam@example.com', 'founder@example.org', 'Owner@Example.org']) {
    assert.equal((await call('GET', 'admin/keys', { email })).status, 403, email);
    assert.equal((await call('POST', 'admin/keys', { email, body: { action: 'create', principal: 'agent:gtm', owner: 'human:owner', label: 'x' } })).status, 403, email);
  }
  assert.equal((await call('GET', 'admin/keys', { email: 'owner@example.com' })).status, 200);
});

test('a member cannot list the other domain’s members', async () => {
  const { call } = await setup();
  assert.equal((await call('POST', 'conversations', { email: 'alex@example.org', body: { agents: ['agent:finance'] } })).status, 201);
  const other = (await call('GET', 'me', { email: 'alex@example.org' })).json.me.principal;
  const me = await call('GET', 'me', { email: 'sam@example.com' });
  assert.ok(!JSON.stringify(me.json).includes(other) && !/alex/.test(JSON.stringify(me.json)));
  for (const path of ['people', 'users', 'members', 'directory', 'agents', 'agent_keys', 'audit']) assert.equal((await call('GET', path, { email: 'sam@example.com' })).status, 404, path);
});

test('empty setting: the API refuses everyone', async () => {
  for (const domains of ['', ' ', ',', ' , ']) {
    const { call } = await setup({ domains });
    for (const email of ['owner@example.com', 'sam@example.org']) assert.equal((await call('GET', 'me', { email })).status, 403);
  }
});

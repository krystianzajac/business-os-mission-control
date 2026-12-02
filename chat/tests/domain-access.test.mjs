// CHAT_DOMAIN_AGENTS: deny by default per domain. Every route, not only the lists, checks it on the server.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { handle } from '../functions/_lib/server.js';
import { generateKey, hashKey } from '../functions/_lib/keys.js';
import { fakeD1, refusedUntilRebound, membersOf, setMembers } from './helpers.mjs';
import { issuer } from './jwt.mjs';

const person = (id, emails, extra = {}) => ({ id: `human:${id}`, display_name: id, role: 'Person', vendor: 'human', emails, status: 'ACTIVE', ...extra });
const agent = (id) => ({ id: `agent:${id}`, display_name: `Agent ${id}`, role: 'r', vendor: 'other', wake: { mode: 'EVENT' }, status: 'ACTIVE' });
const DIR = { schema_version: '0.1', principals: [
  person('owner', ['owner@example.com'], { chat_access: 'all' }),
  person('admin-plain', ['admin@example.com']), // an administrator by setting, without the flag
  person('colleague', ['colleague@example.org']),
  agent('com'), agent('com2'), agent('org'), agent('none'),
] };
const MAP = { 'example.com': ['agent:com', 'agent:com2'], 'example.org': ['agent:org'] };
const A = 'sam@example.com'; const B = 'sam@example.org'; const OWNER = 'owner@example.com'; const PLAIN = 'admin@example.com';

async function setup(setting = JSON.stringify(MAP), dir = DIR) {
  const db = fakeD1(); const iss = await issuer(); let clock = Date.parse('2026-11-29T10:00:00Z');
  const env = { CHAT_DB: db, CF_ACCESS_TEAM: 't', CF_ACCESS_AUD: 'a', CHAT_ALLOWED_DOMAINS: 'example.com,example.org', CHAT_ADMINS: 'human:owner,human:admin-plain', CHAT_DIRECTORY_JSON: JSON.stringify(dir) };
  if (setting !== undefined && setting !== null) env.CHAT_DOMAIN_AGENTS = setting;
  const keys = {};
  for (const a of ['com', 'com2', 'org', 'none']) { keys[a] = generateKey(); db.raw.prepare('INSERT INTO agent_keys (principal, key_hash, created_at, domain) VALUES (?, ?, ?, ?)').run(`agent:${a}`, await hashKey(keys[a]), 'now', Object.keys(MAP).find((d) => MAP[d].includes(`agent:${a}`)) ?? null); }
  const call = async (method, path, { email, key, body } = {}) => {
    clock += 1000; const h = {};
    if (email) h['cf-access-jwt-assertion'] = await iss.sign({ iss: 'https://t.cloudflareaccess.com', aud: ['a'], email, exp: clock / 1000 + 600 });
    if (key) h.authorization = `Bearer ${keys[key]}`;
    if (method !== 'GET') h['x-business-os-chat'] = '1';
    const r = await handle(new Request(`https://chat.example/chat/api/${path}`, { method, headers: h, body: body ? JSON.stringify(body) : undefined }), env, { now: () => clock, getKeys: async () => [iss.jwk] });
    const type = r.headers.get('content-type') || '';
    return { status: r.status, json: type.startsWith('application/json') ? await r.json() : null };
  };
  const start = (email, ...agents) => call('POST', 'conversations', { email, body: { agents: agents.map((a) => `agent:${a}`) } });
  const say = (email, c, body = {}) => call('POST', `conversations/${c.id}/messages`, { email, body: { text: 'hello', type: 'QUESTION', ...body } });
  const rows = (t) => db.raw.prepare(`SELECT count(*) AS n FROM ${t}`).get().n;
  const set = (m) => { env.CHAT_DOMAIN_AGENTS = typeof m === 'string' ? m : JSON.stringify(m); };
  return { db, env, call, start, say, rows, set };
}
const visible = async (s, email) => (await s.call('GET', 'me', { email })).json.directory.principals.map((p) => p.id).sort();

test('/me returns only the agents of the caller’s own domain and the caller', async () => {
  const s = await setup();
  assert.deepEqual(await visible(s, A), ['agent:com', 'agent:com2']);
  assert.deepEqual(await visible(s, B), ['agent:org']);
  assert.deepEqual(await visible(s, 'colleague@example.org'), ['agent:org', 'human:colleague']);
  const raw = JSON.stringify((await s.call('GET', 'me', { email: B })).json);
  for (const hidden of ['owner', 'admin-plain', 'colleague', 'agent:com', 'agent:none', 'example.com']) assert.ok(!raw.includes(hidden), hidden);
});

test('summaries of agents outside the domain are not returned', async () => {
  const s = await setup();
  for (const id of ['agent:com', 'agent:none', 'human:owner', 'agent:nobody']) {
    const sum = await s.call('GET', `agents/${encodeURIComponent(id)}/summary`, { email: B });
    assert.deepEqual([sum.status, sum.json], [404, { error: 'Not found' }], id);
  }
});

test('only the explicit flag sees everything; neither the domain, the directory nor CHAT_ADMINS does', async () => {
  const s = await setup();
  assert.equal((await visible(s, OWNER)).length, DIR.principals.length);
  assert.deepEqual(await visible(s, PLAIN), ['agent:com', 'agent:com2', 'human:admin-plain']);
  assert.equal((await s.call('GET', 'admin/keys', { email: PLAIN })).status, 403, 'the key list names every agent');
  assert.equal((await s.call('GET', 'admin/keys', { email: OWNER })).status, 200);
  for (const v of [true, 'ALL', 'All', ' all', ['all'], 1, {}, null]) {
    const t = await setup(JSON.stringify(MAP), { ...DIR, principals: DIR.principals.map((p) => (p.id === 'human:owner' ? { ...p, chat_access: v } : p)) });
    assert.ok((await t.call('GET', 'me', { email: OWNER })).status >= 400, JSON.stringify(v));
  }
});

test('the flag gives no access to other people’s conversations', async () => {
  const s = await setup(); const c = (await s.start(A, 'com')).json.conversation;
  assert.equal((await s.call('GET', `conversations/${c.id}/messages`, { email: OWNER })).status, 404);
  assert.deepEqual((await s.call('GET', 'conversations', { email: OWNER })).json.conversations, []);
});

const BAD = { missing: null, empty: '', 'not JSON': '{', array: '[]', string: '"x"', null: 'null', number: '1', 'empty object': '{}',
  'agents not a list': '{"example.com":"agent:com"}', 'null list': '{"example.com":null}', 'non-string agent': '{"example.com":["agent:com",1]}',
  'a person in the list': '{"example.com":["agent:com","human:owner"]}', 'bad agent id': '{"example.com":["agent:com","agent:*"]}', wildcard: '{"*":["agent:com"]}',
  'upper-case domain': '{"Example.com":["agent:com"]}', 'domain with a space': '{" example.com":["agent:com"]}', 'leading dot': '{".example.com":["agent:com"]}',
  'one bad entry spoils all': '{"example.com":["agent:com"],"bad":["agent:org"]}', prototype: '{"__proto__":{"example.com":["agent:com"]}}' };
for (const [name, setting] of Object.entries(BAD)) {
  test(`setting means no agents: ${name}`, async () => {
    const s = await setup(setting);
    assert.deepEqual(await visible(s, A), []);
    assert.equal((await s.start(A, 'com')).status, 400);
    assert.equal(s.rows('conversations'), 0);
  });
}

test('a domain is matched exactly', async () => {
  for (const d of ['sub.example.com', 'ample.com', 'com', 'example.com.evil.example']) {
    const s = await setup(JSON.stringify({ [d]: ['agent:com'] }));
    assert.deepEqual(await visible(s, A), [], d);
  }
});

test('creating: only the domain’s agents, no mixing, and the refusal does not reveal which agents exist', async () => {
  const s = await setup();
  const unknown = await s.start(A, 'does-not-exist');
  assert.equal(unknown.status, 400);
  for (const agents of [['org'], ['none'], ['com', 'org'], ['org', 'com']]) {
    const r = await s.start(A, ...agents);
    assert.deepEqual([r.status, r.json], [400, unknown.json], agents.join());
  }
  assert.equal(s.rows('conversations'), 0);
  assert.equal(s.db.raw.prepare("SELECT count(*) AS n FROM audit_log WHERE event <> 'sign_in'").get().n, 0, 'nothing written');
  assert.equal((await s.start(A, 'com', 'com2')).status, 201);
  assert.equal((await s.call('POST', 'conversations', { email: A, body: { agents: ['agent:com'], participants: ['human:owner', 'agent:org'], domain: 'example.org' } })).json.conversation.participants.length, 2, 'extra fields add nobody');
  assert.equal((await s.start(OWNER, 'com', 'org')).status, 400, 'nor may a flagged person mix them');
});

test('there is no route that adds a participant', async () => {
  const s = await setup(); const c = (await s.start(A, 'com')).json.conversation;
  const before = JSON.stringify(membersOf(s.db.raw, c.id));
  for (const m of ['POST', 'PUT', 'PATCH', 'DELETE']) for (const path of [`conversations/${c.id}/participants`, `conversations/${c.id}`, `conversations/${c.id}/agents`])
    assert.equal((await s.call(m, path, { email: A, body: { agents: ['agent:com2'], participants: ['agent:com2'] } })).status, 404, `${m} ${path}`);
  assert.equal(JSON.stringify(membersOf(s.db.raw, c.id)), before);
});

/** A conversation the caller is in, whose agent is then taken out of the caller's domain. */
async function withdrawn(next) {
  const s = await setup(); const c = (await s.start(A, 'com')).json.conversation;
  const q = (await s.say(A, c)).json.message;
  s.set(next);
  return { s, c, q };
}
for (const [name, next] of Object.entries({ removed: { 'example.com': ['agent:com2'] }, malformed: '{', 'moved to the other domain': { 'example.com': ['agent:com2'], 'example.org': ['agent:com'] } })) {
  test(`existing conversation, agent ${name}: list, read, post, reply, acknowledge, change members and summary all refuse`, async () => {
    const { s, c, q } = await withdrawn(next);
    const before = ['messages', 'members'].map(s.rows);
    assert.deepEqual((await s.call('GET', 'conversations', { email: A })).json.conversations, []);
    assert.equal((await s.call('GET', `conversations/${c.id}/messages`, { email: A })).status, 404);
    assert.equal((await s.say(A, c)).status, 404);
    assert.equal((await s.say(A, c, { in_reply_to: q.id })).status, 404);
    assert.equal((await s.call('POST', `conversations/${c.id}/messages`, { email: A, body: { type: 'ACK', in_reply_to: q.id } })).status, 404);
    for (const body of [{ add: 'agent:com2' }, { remove: 'agent:com' }, { leave: true }]) assert.equal((await s.call('POST', `conversations/${c.id}/members`, { email: A, body: { ...body, room: c.room } })).status, 404);
    assert.equal((await s.call('GET', 'agents/agent%3Acom/summary', { email: A })).status, 404);
    await refusedUntilRebound(assert, s, 'com');
    // The agent, possibly now serving the other domain with a key of its own, no longer reaches the first domain's chat either.
    assert.deepEqual((await s.call('GET', 'agent/inbox', { key: 'com' })).json?.inbox ?? [], []);
    assert.deepEqual((await s.call('GET', 'agent/conversations', { key: 'com' })).json?.conversations ?? [], []);
    assert.ok([403, 404].includes((await s.call('GET', `agent/conversations/${c.id}/messages`, { key: 'com' })).status));
    assert.ok([403, 404].includes((await s.call('POST', `agent/conversations/${c.id}/messages`, { key: 'com', body: { text: 'x', type: 'RESPONSE', in_reply_to: q.id } })).status));
    assert.ok([403, 404].includes((await s.call('POST', `agent/conversations/${c.id}/messages`, { key: 'com', body: { type: 'ACK', in_reply_to: q.id } })).status));
    assert.deepEqual(['messages', 'members'].map(s.rows), before);
  });
}

test('a conversation that mixes domains is closed to a member even if it is already stored', async () => {
  const s = await setup(); const c = (await s.start(A, 'com')).json.conversation;
  const parts = membersOf(s.db.raw, c.id);
  setMembers(s.db.raw, c.id, [...parts, 'agent:org']);
  assert.equal((await s.call('GET', `conversations/${c.id}/messages`, { email: A })).status, 404);
  for (const key of ['com', 'org']) assert.deepEqual((await s.call('GET', 'agent/conversations', { key })).json.conversations, [], key);
});

test('a conversation with no recorded domain is closed unless a flagged person created it', async () => {
  const s = await setup(); const c = (await s.start(A, 'com')).json.conversation; const o = (await s.start(OWNER, 'com')).json.conversation;
  try { s.db.raw.prepare('UPDATE conversations SET domain = NULL').run(); } catch { /* column absent in old code */ }
  assert.equal((await s.call('GET', `conversations/${c.id}/messages`, { email: A })).status, 404);
  assert.equal((await s.call('GET', `conversations/${o.id}/messages`, { email: OWNER })).status, 200);
  assert.deepEqual((await s.call('GET', 'agent/conversations', { key: 'com' })).json.conversations.map((x) => x.id), [o.id]);
});

test('normal use still works in each domain, and the flagged person with agents of both', async () => {
  const s = await setup();
  for (const [email, a] of [[A, 'com'], [B, 'org'], [OWNER, 'none'], [OWNER, 'org']]) {
    const c = (await s.start(email, a)).json.conversation; const q = (await s.say(email, c)).json.message;
    assert.deepEqual((await s.call('GET', 'agent/inbox', { key: a })).json.inbox.map((m) => m.id), [q.id], `${email} ${a}`);
    const r = await s.call('POST', `agent/conversations/${c.id}/messages`, { key: a, body: { text: 'ok', type: 'RESPONSE', expect: 'ack', in_reply_to: q.id } });
    assert.equal(r.status, 201);
    assert.equal((await s.call('POST', `conversations/${c.id}/messages`, { email, body: { type: 'ACK', in_reply_to: r.json.message.id } })).status, 201);
    assert.equal((await s.call('GET', 'conversations', { email })).json.conversations[0].id, c.id);
    assert.equal((await s.start(email, a)).json.conversation.id, c.id, 'reused');
    assert.ok(!JSON.stringify((await s.call('GET', 'conversations', { email })).json).includes('"domain"'));
  }
});

test('a member sees a person only while they share a conversation', async () => {
  const s = await setup(); const c = (await s.start('colleague@example.org', 'org')).json.conversation;
  assert.ok(!(await visible(s, B)).includes('human:colleague'));
  const me = (await s.call('GET', 'me', { email: B })).json.me.principal;
  setMembers(s.db.raw, c.id, [...c.participants, me]);
  assert.deepEqual(await visible(s, B), ['agent:org', 'human:colleague']);
  s.set({ 'example.org': [] });
  assert.deepEqual(await visible(s, B), [], 'a conversation they can no longer open shares nobody');
});

const DUP = { 'example.com': ['agent:com', 'agent:com2'], 'example.org': ['agent:org', 'agent:com'] };
test('an agent listed under two domains is refused everywhere; the others keep working', async () => {
  const s = await setup();
  const oc = (await s.start(OWNER, 'com')).json.conversation; const ac = (await s.start(A, 'com')).json.conversation;
  s.set(DUP);
  assert.deepEqual(await visible(s, A), ['agent:com2']); assert.deepEqual(await visible(s, B), ['agent:org']);
  for (const email of [A, B, OWNER]) assert.equal((await s.start(email, 'com')).status, 400, email);
  assert.equal((await s.say(A, ac)).status, 404);
  assert.equal((await s.say(OWNER, oc)).status, 403, 'nor may a flagged person send it anything');
  await refusedUntilRebound(assert, s, 'com');
  assert.equal((await s.call('GET', 'agent/inbox', { key: 'com' })).status, 403);
  assert.equal((await s.start(A, 'com2')).status, 201); assert.equal((await s.start(B, 'org')).status, 201);
});
test('listed twice through a domain outside CHAT_ALLOWED_DOMAINS is refused too', async () => {
  const s = await setup(JSON.stringify({ 'example.com': ['agent:com'], 'other.example': ['agent:com'] }));
  assert.deepEqual(await visible(s, A), []);
});
test('repeated in one domain’s own list is one domain', async () => {
  const s = await setup(JSON.stringify({ 'example.com': ['agent:com', 'agent:com'] }));
  assert.deepEqual(await visible(s, A), ['agent:com']);
});

test('a real message in someone else’s conversation looks the same as one that does not exist', async () => {
  const s = await setup(); const c = (await s.start(A, 'com')).json.conversation; const q = (await s.say(A, c)).json.message;
  const d = (await s.start(B, 'org')).json.conversation; const at = (conv, id) => s.call('POST', `conversations/${conv}/messages`, { email: B, body: { type: 'ACK', in_reply_to: id } }); const real = await at(d.id, q.id); const none = await at(d.id, 'none');
  const there = await at(c.id, q.id); const nowhere = await at('00000000-0000-4000-8000-000000000000', 'none'); assert.deepEqual([there.status, there.json], [nowhere.status, nowhere.json]);
  assert.deepEqual([real.status, real.json], [none.status, none.json]);
});

test('visible names do not hint at people the caller cannot see', async () => {
  const dir = { ...DIR, principals: [...DIR.principals, person('colleague-two', ['x@example.com'], { display_name: 'colleague' })] };
  const s = await setup(JSON.stringify(MAP), dir);
  const r = (await s.call('GET', 'me', { email: 'colleague@example.org' })).json;
  assert.equal(r.directory.principals.find((p) => p.id === 'human:colleague').display_name, 'colleague');
});

test('more than 200 closed conversations do not hide an open one', async () => {
  const s = await setup(); const c = (await s.start(A, 'com')).json.conversation; await s.say(A, c);
  const me = c.participants[0]; const ins = s.db.raw.prepare("INSERT INTO conversations (id, title, kind, created_by, created_at) VALUES (?, 't', 'pair', ?, '2027-01-01T00:00:00Z')");
  for (let i = 0; i < 250; i++) { ins.run(`old-${i}`, me); setMembers(s.db.raw, `old-${i}`, [me, 'agent:com', 'agent:org']); }
  assert.deepEqual((await s.call('GET', 'conversations', { email: A })).json.conversations.map((x) => x.id), [c.id]);
});

test('losing the flag, or being suspended, closes what the flag opened', async () => {
  for (const change of [{ chat_access: undefined }, { status: 'SUSPENDED' }]) {
    const s = await setup(); const c = (await s.start(OWNER, 'com')).json.conversation; await s.say(OWNER, c);
    assert.equal((await s.call('GET', 'agent/inbox', { key: 'com' })).json.inbox.length, 1);
    s.env.CHAT_DIRECTORY_JSON = JSON.stringify({ ...DIR, principals: DIR.principals.map((p) => (p.id === 'human:owner' ? { ...p, ...change } : p)) });
    assert.notEqual((await s.call('GET', `conversations/${c.id}/messages`, { email: OWNER })).status, 200, JSON.stringify(change));
    assert.deepEqual((await s.call('GET', 'agent/inbox', { key: 'com' })).json.inbox, [], JSON.stringify(change));
  }
});

test('a flagged person cannot acknowledge in a conversation with an agent listed under two domains', async () => {
  const s = await setup(); const c = (await s.start(OWNER, 'com')).json.conversation; const q = (await s.say(OWNER, c)).json.message;
  s.set(DUP);
  assert.equal((await s.call('POST', `conversations/${c.id}/messages`, { email: OWNER, body: { type: 'ACK', in_reply_to: q.id } })).status, 403);
  assert.equal(s.rows('messages'), 1);
});

test('/me has exactly the public fields', async () => {
  const s = await setup(); const r = (await s.call('GET', 'me', { email: A })).json;
  assert.deepEqual(Object.keys(r).sort(), ['directory', 'groups', 'me', 'voice']);
  assert.deepEqual(Object.keys(r.me).sort(), ['domain', 'kind', 'name', 'principal', 'role']);
});

// ---------- rulings 2 and 3, and identical errors ----------
test('a listed address must also be on an allowed domain', async () => {
  const s = await setup();
  s.env.CHAT_ALLOWED_DOMAINS = 'example.org';
  assert.equal((await s.call('GET', 'me', { email: OWNER })).status, 403);
  assert.equal((await s.call('GET', 'admin/keys', { email: OWNER })).status, 403);
  assert.equal((await s.call('GET', 'me', { email: 'colleague@example.org' })).status, 200);
  s.env.CHAT_ALLOWED_DOMAINS = 'example.org,sub.example.com';
  assert.equal((await s.call('GET', 'me', { email: OWNER })).status, 403, 'a subdomain does not cover it');
});

const people = async (s, email = OWNER) => s.call('GET', 'admin/people', { email });
test('an administrator can resolve every human audit actor to an address; nobody else can', async () => {
  const s = await setup();
  for (const email of [A, B, 'Sam@Example.org', 'colleague@example.org']) assert.equal((await s.call('GET', 'me', { email })).status, 200);
  await s.start(A, 'com');
  const r = await people(s);
  assert.equal(r.status, 200);
  const map = new Map(r.json.people.map((p) => [p.principal, p.email]));
  for (const { actor } of s.db.raw.prepare("SELECT DISTINCT actor FROM audit_log WHERE actor_kind = 'human'").all()) assert.ok(map.get(actor), `${actor} resolves`);
  assert.equal(map.get((await s.call('GET', 'me', { email: B })).json.me.principal), B, 'canonical address, one row');
  assert.equal(r.json.people.filter((p) => p.email === B).length, 1);
  for (const email of [A, B, 'colleague@example.org', PLAIN]) {
    assert.equal((await people(s, email)).status, 403, email);
    assert.ok(!JSON.stringify((await s.call('GET', 'me', { email })).json).includes(email === A ? B : A));
  }
  assert.equal((await s.call('GET', 'admin/people', {})).status, 401);
  for (const key of ['com', 'org']) for (const path of ['admin/people', 'agent/admin/people', 'agent/people']) assert.ok([401, 403, 404].includes((await s.call('GET', path, { key })).status), path);
  for (const m of ['POST', 'PUT', 'DELETE']) assert.equal((await s.call(m, 'admin/people', { email: OWNER, body: {} })).status, 405, m);
});

test('the lookup row and the sign-in audit row commit together or not at all', async () => {
  for (const table of ['audit_log', 'people_lookup']) {
    const s = await setup();
    s.db.raw.exec(`CREATE TRIGGER boom BEFORE INSERT ON ${table} BEGIN SELECT RAISE(ABORT, 'injected'); END;`);
    assert.equal((await s.call('GET', 'me', { email: A })).status, 500, table);
    assert.deepEqual([s.rows('audit_log'), s.rows('people_lookup')], [0, 0], table);
  }
  const s = await setup(); const batches = []; const real = s.db.batch; s.db.batch = (x) => { batches.push(x.length); return real(x); };
  await s.call('GET', 'me', { email: A });
  assert.deepEqual(batches, [3], 'one batch holds both, and the stop check before them');
});

test('a refused sign-in records no address', async () => {
  const s = await setup();
  assert.equal((await s.call('GET', 'me', { email: 'x@elsewhere.example' })).status, 403);
  assert.equal(s.rows('people_lookup'), 0);
});

test('a lookup row cannot be rewritten to point at somebody else', async () => {
  const s = await setup(); await s.call('GET', 'me', { email: A });
  assert.throws(() => s.db.raw.prepare("UPDATE people_lookup SET email = 'other@example.com'").run(), /cannot be changed/);
  assert.throws(() => s.db.raw.prepare("INSERT OR REPLACE INTO people_lookup (principal, email, first_seen_at) SELECT principal, 'other@example.com', 'now' FROM people_lookup").run(), /cannot be changed/);
});

test('the id in the lookup is the one in the audit log, with no address in the audit log itself', async () => {
  const s = await setup(); await s.start(A, 'com');
  assert.ok(!JSON.stringify(s.db.raw.prepare('SELECT * FROM audit_log').all()).includes('@'));
});

for (const who of ['member', 'member without any agents', 'agent', 'flagged person']) {
  test(`"does not exist" and "not yours" are the same answer: ${who}`, async () => {
    const s = await setup();
    const c = (await s.start(who === 'flagged person' ? B : A, who === 'flagged person' ? 'org' : 'com')).json.conversation;
    const q = (await s.say(who === 'flagged person' ? B : A, c)).json.message;
    if (who === 'member without any agents') s.set({ 'example.com': ['agent:com'] });
    const ag = who === 'agent'; const as = ag ? { key: 'org' } : { email: who === 'flagged person' ? OWNER : B }; const pre = ag ? 'agent/' : '';
    const mine = ag ? (await s.start(B, 'org')).json.conversation : (await s.start(as.email, 'org')).json.conversation;
    const own = mine && (await s.say(ag ? B : as.email, mine)).json?.message;
    const ask = async (conv, msg, agentId, body) => {
      const out = [];
      const go = async (m, path, b) => { const r = await s.call(m, path, { ...as, body: b }); out.push([m, path.replace(conv, 'C').replace(encodeURIComponent(agentId), 'AG').replace(msg, 'M'), r.status, JSON.stringify(r.json)]); };
      await go('GET', `${pre}conversations/${conv}/messages`);
      await go('GET', `${pre}conversations/${conv}`);
      for (const b of [{ text: 'x', type: ag ? 'ACK' : 'STATUS' }, { text: '' }, {}, { text: 'x', type: 'NOPE' }, { text: 'x', in_reply_to: msg }]) await go('POST', `${pre}conversations/${conv}/messages`, b);
      for (const b of [{ add: 'agent:com2' }, { remove: 'agent:com' }, { leave: true }, {}]) await go('POST', `${pre}conversations/${conv}/members`, { ...b, room: 1 });
      for (const b of [{}, { no_reply_needed: true }, { withdraw: true }, { in_reply_to_item: { index: 1 } }, { text: 7 }]) await go('POST', `${pre}conversations/${conv}/messages`, { type: 'ACK', in_reply_to: msg, ...b });
      if (own) for (const b of [{}, { no_reply_needed: true }]) await go('POST', `${pre}conversations/${mine.id}/messages`, { type: 'ACK', in_reply_to: msg, ...b });
      if (own) await go('POST', `${pre}conversations/${mine.id}/messages`, { text: 'x', type: ag ? 'ACK' : 'STATUS', in_reply_to: msg });
      if (own) await go('POST', `${pre}conversations/${mine.id}/messages`, { text: 'x', type: ag ? 'ACK' : 'STATUS', in_reply_to: msg, send_key: 'k'.repeat(20) });
      if (!ag && who !== 'flagged person') { // a flagged person may know every agent
        await go('GET', `agents/${encodeURIComponent(agentId)}/avatar`); await go('GET', `agents/${encodeURIComponent(agentId)}/summary`);
        await go('POST', 'conversations', { agents: [agentId] }); await go('POST', 'conversations', { agents: ['agent:org', agentId] });
      }
      return out;
    };
    const real = await ask(c.id, q.id, 'agent:com'); const none = await ask('00000000-0000-4000-8000-000000000000', 'MC-NONE-1', 'agent:nobody');
    assert.deepEqual(real, none);
    assert.ok(real.every((x) => x[2] >= 400), 'every one of these is a refusal');
    if (!ag && who !== 'flagged person') for (const id of ['human:owner', 'agent:none']) {
      const a = await s.call('GET', `agents/${encodeURIComponent(id)}/summary`, as); const b = await s.call('GET', 'agents/human%3Anobody/summary', as);
      assert.deepEqual([a.status, a.json], [b.status, b.json], id);
    }
  });
}

test('every refused administrator gets the same answer', async () => {
  const s = await setup(); const seen = new Set();
  for (const email of [A, B, 'colleague@example.org', PLAIN]) for (const path of ['admin/keys', 'admin/people']) { const r = await s.call('GET', path, { email }); seen.add(`${r.status} ${JSON.stringify(r.json)}`); }
  assert.equal(seen.size, 1, [...seen].join(' | '));
});

test('a listed but suspended address and an unknown one get the same answer', async () => {
  const s = await setup(JSON.stringify(MAP), { ...DIR, principals: [...DIR.principals, person('gone', ['gone@example.com'], { status: 'SUSPENDED' })] });
  const a = await s.call('GET', 'me', { email: 'gone@example.com' }); const b = await s.call('GET', 'me', { email: 'x@elsewhere.example' });
  assert.deepEqual([a.status, a.json], [b.status, b.json]);
});

test('the flag alone does not make an administrator: CHAT_ADMINS must list them too', async () => {
  for (const admins of ['human:admin-plain', '', ' , ']) {
    const s = await setup(); s.env.CHAT_ADMINS = admins;
    for (const path of ['admin/keys', 'admin/people']) assert.equal((await s.call('GET', path, { email: OWNER })).status, 403, `${path} ${admins}`);
    assert.equal((await s.call('POST', 'admin/keys', { email: OWNER, body: { action: 'create', principal: 'agent:com', owner: 'human:owner', label: 'x' } })).status, 403);
  }
});

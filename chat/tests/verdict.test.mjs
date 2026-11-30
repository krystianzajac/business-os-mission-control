// The security review of the two-domain change: each finding and each surviving mutation, as a test.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { handle } from '../functions/_lib/server.js';
import { generateKey, hashKey } from '../functions/_lib/keys.js';
import { verifyAccessJwt } from '../functions/_lib/access.js';
import { seesAll } from '../functions/_lib/scope.js';
import { parseStrict } from '../lib/strict-json.js';
import { humanForEmail, memberId } from '../lib/attribution.js';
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
const PINNED = [
  ['sam@example.com', 'human:m-wc3yskeq7ekkvulr2viewm3isx4rvmtoezca47petcodm5ozfaia'],
  ['sam@example.org', 'human:m-mjb6xt63eaqz3tssdjiydj4esowv4xv7hvhre2gzrcnaidrj4nha'],
  ['a+b.c@example.com', 'human:m-dsztw5gts3xhacevtq7a6i7ddnfjjv34um7cns4nr45dp72sylxq'],
];
const visible = async (s, email) => (await s.call('GET', 'me', { email })).json.directory.principals.map((p) => p.id).sort();
const withPeople = (...p) => ({ ...DIR, principals: [...DIR.principals, ...p] });
const edit = (id, change, dir = DIR) => ({ ...dir, principals: dir.principals.map((p) => (p.id === id ? { ...p, ...change } : p)) });

// ---------- B2 mixing ----------
test('B2: nobody, founder included, starts a conversation with agents of two domains', async () => {
  const s = await setup();
  for (const mix of [['com', 'org'], ['org', 'com'], ['com', 'com2', 'org'], ['com', 'none'], ['none', 'org']]) assert.equal((await s.start(OWNER, ...mix)).status, 400, mix.join());
  assert.equal(s.rows('conversations'), 0);
  for (const ok of [['com', 'com2'], ['org'], ['none']]) assert.equal((await s.start(OWNER, ...ok)).status, 201, ok.join());
});
for (const [name, setting] of Object.entries({ missing: null, malformed: '{', empty: '{}' })) {
  test(`B2: a ${name} setting does not let the founder mix`, async () => {
    const s = await setup(setting);
    assert.equal((await s.start(OWNER, 'com', 'org')).status, 400);
    assert.equal((await s.start(OWNER, 'com')).status, 201, 'one agent at a time still works');
  });
}
test('B2: a stored conversation that mixes domains is closed to everyone in it', async () => {
  const s = await setup(); const c = (await s.start(OWNER, 'com')).json.conversation; const q = (await s.say(OWNER, c)).json.message;
  setMembers(s.db.raw, c.id, ['human:owner', 'agent:com', 'agent:org']);
  for (const who of [{ email: OWNER }, { key: 'com' }, { key: 'org' }]) {
    const pre = who.key ? 'agent/' : '';
    assert.equal((await s.call('GET', `${pre}conversations/${c.id}/messages`, who)).status, 404);
    assert.deepEqual((await s.call('GET', `${pre}conversations`, who)).json.conversations, []);
    assert.equal((await s.call('POST', `${pre}conversations/${c.id}/messages`, { ...who, body: { type: 'ACK', in_reply_to: q.id } })).status, 404);
  }
});
test('B2: an agent moved to another company later is refused alone; the group goes on for those who are still of its company (D4)', async () => {
  const s = await setup(); const c = (await s.start(OWNER, 'com', 'com2')).json.conversation;
  s.set({ 'example.com': ['agent:com'], 'example.org': ['agent:com2'] });
  await refusedUntilRebound(assert, s, 'com2'); // com has not moved
  for (const path of [`conversations/${c.id}/messages`]) assert.equal((await s.call('GET', `agent/${path}`, { key: 'com2' })).status, 404); assert.deepEqual((await s.call('GET', 'agent/conversations', { key: 'com2' })).json.conversations, []); assert.deepEqual((await s.call('GET', 'agent/inbox', { key: 'com2' })).json.inbox, []);
  assert.equal((await s.call('GET', `agent/conversations/${c.id}/messages`, { key: 'com' })).status, 200);
});
test('B2: an agent moved to the other domain loses the founder’s old chat with it, and gets nothing new there', async () => {
  const s = await setup(); const c = (await s.start(OWNER, 'com')).json.conversation; const q = (await s.say(OWNER, c)).json.message;
  s.set({ 'example.com': ['agent:com2'], 'example.org': ['agent:com'] });
  await refusedUntilRebound(assert, s, 'com');
  assert.deepEqual((await s.call('GET', 'agent/inbox', { key: 'com' })).json.inbox, []);
  assert.equal((await s.call('GET', `agent/conversations/${c.id}/messages`, { key: 'com' })).status, 404);
  assert.equal((await s.call('GET', `conversations/${c.id}/messages`, { email: OWNER })).status, 200, 'the founder keeps the record');
  assert.equal((await s.say(OWNER, c)).status, 403);
  assert.equal((await s.call('POST', `conversations/${c.id}/messages`, { email: OWNER, body: { type: 'ACK', in_reply_to: q.id } })).status, 403);
  const n = (await s.start(OWNER, 'com')).json.conversation;
  assert.notEqual(n.id, c.id, 'a new conversation, not the old one');
  assert.equal((await s.say(OWNER, n)).status, 201);
});
test('B2: a conversation without any agent opens to nobody', async () => {
  const s = await setup(); const c = (await s.start(OWNER, 'com')).json.conversation;
  const ids = []; for (const email of [A, B]) ids.push((await s.call('GET', 'me', { email })).json.me.principal);
  setMembers(s.db.raw, c.id, ['human:owner', ...ids]);
  for (const email of [A, B, OWNER]) assert.equal((await s.call('GET', `conversations/${c.id}/messages`, { email })).status, 404, email);
});

// ---------- B3 and M6 directory ----------
const second = person('owner', ['evil@example.org']);
const RAW = JSON.stringify(DIR);
const BAD_DIR = {
  'repeated id, last': JSON.stringify(withPeople(second)), 'repeated id, first': JSON.stringify({ ...DIR, principals: [second, ...DIR.principals] }),
  'repeated agent id': JSON.stringify(withPeople(agent('com'))), 'identical repeat': JSON.stringify(withPeople(DIR.principals[0])),
  'id with a space': JSON.stringify(withPeople({ ...second, id: 'human:owner ' })), 'id in upper case': JSON.stringify(withPeople({ ...second, id: 'human:OWNER' })),
  'id not a string': JSON.stringify(withPeople({ ...second, id: ['human:owner'] })), 'no id': JSON.stringify(withPeople({ emails: ['evil@example.org'], status: 'ACTIVE' })),
  'a null entry': JSON.stringify(withPeople(null)), 'a string entry': JSON.stringify(withPeople('human:owner')),
  'a key written twice in one entry': RAW.replace('"status":"ACTIVE"', '"status":"SUSPENDED","status":"ACTIVE"'), 'principals written twice': RAW.replace('{', '{"principals":[],'),
  'escaped repeat of a key': RAW.replace('"status":"ACTIVE"', '"st\\u0061tus":"SUSPENDED","status":"ACTIVE"'),
  empty: '', missing: undefined, 'not JSON': '{', array: '[]', null: 'null', string: '"x"', 'no principals': '{}', 'principals an object': '{"principals":{}}', 'principals null': '{"principals":null}', 'principals a string': '{"principals":"x"}',
};
for (const [name, raw] of Object.entries(BAD_DIR)) {
  test(`B3, M6: the whole directory is refused: ${name}`, async () => {
    const s = await setup(); const c = (await s.start(A, 'com')).json.conversation; const before = ['audit_log', 'people_lookup', 'conversations'].map(s.rows);
    if (raw === undefined) delete s.env.CHAT_DIRECTORY_JSON; else s.env.CHAT_DIRECTORY_JSON = raw;
    for (const email of [OWNER, A, B, 'evil@example.org', PLAIN]) for (const path of ['me', 'conversations', 'admin/keys', 'admin/people', `conversations/${c.id}/messages`]) assert.equal((await s.call('GET', path, { email })).status, 403, `${email} ${path}`);
    for (const key of ['com', 'org']) assert.equal((await s.call('GET', 'agent/inbox', { key })).status, 401, key);
    assert.deepEqual(['audit_log', 'people_lookup', 'conversations'].map(s.rows), before, 'nothing written');
  });
}
test('B3: after a bad directory, a good one works again, and the reverse', async () => {
  const s = await setup();
  for (const [raw, status] of [[RAW, 200], [BAD_DIR['repeated id, last'], 403], [RAW, 200], ['{', 403]]) { s.env.CHAT_DIRECTORY_JSON = raw; assert.equal((await s.call('GET', 'me', { email: OWNER })).status, status); }
});
test('B3: the mapping itself never returns an id that belongs to another entry', async () => {
  for (const ps of [[DIR.principals[0], second], [second, DIR.principals[0]]]) assert.equal(await humanForEmail(ps[1].emails[0], { principals: ps }, ['example.com', 'example.org']), null);
});
test('M6: an empty but well-formed directory admits members, who see nothing', async () => {
  const s = await setup(JSON.stringify(MAP), { principals: [] });
  assert.deepEqual((await s.call('GET', 'me', { email: A })).json.directory.principals, []);
});

// ---------- B4 removed domain ----------
test('B4: with a domain removed, its listed people, members and agent keys are out; the other domain is unaffected', async () => {
  const s = await setup(); const c = (await s.start('colleague@example.org', 'org')).json.conversation; await s.say('colleague@example.org', c);
  const oc = (await s.start(OWNER, 'org')).json.conversation;
  s.env.CHAT_ALLOWED_DOMAINS = 'example.com';
  for (const email of ['colleague@example.org', B]) for (const [m, path] of [['GET', 'me'], ['GET', 'conversations'], ['GET', `conversations/${c.id}/messages`], ['POST', `conversations/${c.id}/messages`], ['POST', 'conversations']]) assert.equal((await s.call(m, path, { email, body: m === 'POST' ? { text: 'x', agents: ['agent:org'] } : undefined })).status, 403, `${email} ${m} ${path}`);
  for (const path of ['agent/inbox', 'agent/conversations', `agent/conversations/${c.id}/messages`]) assert.equal((await s.call('GET', path, { key: 'org' })).status, 403, path);
  assert.equal((await s.start(OWNER, 'org')).status, 400); assert.equal((await s.say(OWNER, oc)).status, 403);
  assert.equal((await s.start(A, 'com')).status, 201); assert.equal((await s.call('GET', 'agent/inbox', { key: 'com' })).status, 200);
});

// ---------- B5 status ----------
const INACTIVE = ['SUSPENDED', 'RETIRED', 'suspended', 'Suspended', 'RETIRED ', ' ACTIVE', 'active', 'Active', 'DISABLED', 'UNKNOWN', '', null, undefined, true, 1, ['ACTIVE'], { ACTIVE: true }];
for (const status of INACTIVE) {
  test(`B5: status ${JSON.stringify(status)} is inactive for people and agents`, async () => {
    let s = await setup(JSON.stringify(MAP), edit('human:owner', { status }));
    for (const path of ['me', 'admin/keys', 'admin/people']) assert.equal((await s.call('GET', path, { email: OWNER })).status, 403, path);
    assert.equal(seesAll({ id: 'human:owner', chat_access: 'all', status }), false);
    s = await setup(JSON.stringify(MAP), edit('agent:com', { status }));
    assert.equal((await s.call('GET', 'agent/inbox', { key: 'com' })).status, 401);
    for (const email of [A, OWNER]) assert.equal((await s.start(email, 'com')).status, 400, email);
    assert.equal((await s.call('POST', 'admin/keys', { email: OWNER, body: { action: 'create', principal: 'agent:com', owner: 'human:owner', label: 'x' } })).status, 400);
    s = await setup(JSON.stringify(MAP), edit('human:colleague', { status }));
    assert.equal((await s.call('POST', 'admin/keys', { email: OWNER, body: { action: 'create', principal: 'agent:com', owner: 'human:colleague', label: 'x' } })).status, KNOWN.includes(status) ? 400 : 403);
  });
}
const KNOWN = ['SUSPENDED', 'RETIRED', 'UNKNOWN']; // anything else refuses the whole directory (names.test.mjs)
test('B5: ACTIVE and DEGRADED are active', async () => {
  for (const status of ['ACTIVE', 'DEGRADED']) {
    const s = await setup(JSON.stringify(MAP), edit('agent:com', { status }, edit('human:owner', { status })));
    assert.equal((await s.call('GET', 'admin/keys', { email: OWNER })).status, 200); assert.equal((await s.start(A, 'com')).status, 201); assert.equal((await s.call('GET', 'agent/inbox', { key: 'com' })).status, 200);
  }
});

// ---------- M1 to M7 ----------
test('M1: giving someone the flag later does not open their old chat to a moved agent', async () => {
  const s = await setup(); const c = (await s.start(PLAIN, 'com')).json.conversation; await s.say(PLAIN, c);
  s.set({ 'example.org': ['agent:com'] });
  s.env.CHAT_DIRECTORY_JSON = JSON.stringify(edit('human:admin-plain', { chat_access: 'all' }));
  await refusedUntilRebound(assert, s, 'com');
  assert.equal((await s.call('GET', `agent/conversations/${c.id}/messages`, { key: 'com' })).status, 404);
  s.db.raw.prepare("UPDATE conversations SET agents_domain = 'example.org'").run();
  assert.equal((await s.call('GET', `agent/conversations/${c.id}/messages`, { key: 'com' })).status, 404, 'a recorded domain outranks the creator’s later flag');
});
test('M3: the caller’s own name does not hint at somebody they cannot see', async () => {
  const s = await setup(JSON.stringify(MAP), withPeople(person('sam-a', ['sam-a@example.com'], { display_name: 'Sam Lee' }), person('sam-b', ['sam-b@example.org'], { display_name: 'Sam Lee' })));
  assert.equal((await s.call('GET', 'me', { email: 'sam-a@example.com' })).json.me.name, 'Sam Lee');
});
test('M5: a key written twice in the setting means nobody', async () => {
  for (const raw of ['{"example.com":["agent:com"],"example.com":["agent:com2"]}', '{"example.com":["agent:com"],"example.org":["agent:org"],"example.com":[]}', '{"example.com":["agent:com"],"ex\\u0061mple.com":["agent:com"]}']) assert.deepEqual(await visible(await setup(raw), A), [], raw);
  assert.deepEqual(await visible(await setup('{ "example.com" : [ "agent:com" ] , "example.org" : [ "agent:org" ] }'), A), ['agent:com'], 'spacing is fine');
});
test('M7 and JWT mutations: wrong-typed or missing claims and settings are refused', async () => {
  const now = Date.parse('2026-11-29T10:00:00Z'); const { jwk, sign } = await issuer(); const T = now / 1000;
  const good = { iss: 'https://t.cloudflareaccess.com', aud: ['a'], email: 'sam@example.com', exp: T + 600 };
  const ok = async (claims, o = {}) => (await verifyAccessJwt(await sign(claims), { team: 't', aud: 'a', now, getKeys: async () => [jwk], ...o })).ok;
  assert.equal(await ok(good), true); assert.equal(await ok({ ...good, nbf: T - 5 }), true);
  for (const nbf of [String(T - 5), 'x', null, [], {}, true]) assert.equal(await ok({ ...good, nbf }), false, `nbf ${JSON.stringify(nbf)}`);
  for (const exp of [String(T + 600), 'x', null, undefined, [T + 600], {}, true]) assert.equal(await ok({ ...good, exp }), false, `exp ${JSON.stringify(exp)}`);
  for (const email of [['sam@example.com'], ['@'], { includes: 1 }, 1, null, true, '']) assert.equal(await ok({ ...good, email }), false, `email ${JSON.stringify(email)}`);
  for (const team of ['', undefined, null, ' ', 'T', 't.evil', ['t']]) assert.equal(await ok({ ...good, iss: `https://${team}.cloudflareaccess.com` }, { team }), false, `team ${team}`);
  for (const aud of ['', undefined, null]) for (const claim of [[aud], aud, ['']]) assert.equal(await ok({ ...good, aud: claim }, { aud }), false, `aud ${aud}`);
});

// ---------- surviving mutations ----------
test('mutation: an agent suspended after its key was issued is out', async () => {
  const s = await setup(); assert.equal((await s.call('GET', 'agent/inbox', { key: 'com' })).status, 200);
  s.env.CHAT_DIRECTORY_JSON = JSON.stringify(edit('agent:com', { status: 'SUSPENDED' }));
  assert.equal((await s.call('GET', 'agent/inbox', { key: 'com' })).status, 401);
});
test('mutation: a summary counts only the viewer’s own conversations', async () => {
  const s = await setup(); const c = (await s.start(A, 'com')).json.conversation; await s.say(A, c);
  assert.equal((await s.call('GET', 'agents/agent%3Acom/summary', { email: A })).json.open, 1);
  for (const email of [OWNER, 'alex@example.com']) assert.deepEqual((await s.call('GET', 'agents/agent%3Acom/summary', { email })).json, { open: 0, overdue: 0 }, email);
});
test('mutation: an address listed on an agent or a service signs nobody in as it', async () => {
  for (const p of [{ ...agent('mail'), emails: ['bot@example.com'] }, { ...agent('mail'), id: 'service:mail', emails: ['bot@example.com'], chat_access: 'all' }]) {
    const s = await setup(JSON.stringify(MAP), withPeople(p)); const r = await s.call('GET', 'me', { email: 'bot@example.com' });
    assert.match(r.json.me.principal, /^human:m-/, p.id); assert.equal(r.json.me.role, 'member');
  }
});
test('mutation: the flag on an agent or a service means nothing', async () => {
  for (const id of ['agent:x', 'service:x', 'humanx:x', undefined, 1]) assert.equal(seesAll({ id, chat_access: 'all', status: 'ACTIVE' }), false, String(id));
  assert.equal(seesAll({ id: 'human:x', chat_access: 'all', status: 'ACTIVE' }), true);
  const s = await setup(JSON.stringify(MAP), edit('agent:com2', { chat_access: 'all' })); const c = (await s.start(OWNER, 'com')).json.conversation;
  s.db.raw.prepare("UPDATE conversations SET created_by = 'agent:com2'").run();
  assert.equal((await s.call('GET', `agent/conversations/${c.id}/messages`, { key: 'com' })).status, 404);
});
test('mutation: a member added to a flagged person’s conversation with their own domain’s agent can open it', async () => {
  const s = await setup(); const c = (await s.start(OWNER, 'com')).json.conversation; await s.say(OWNER, c);
  const me = (await s.call('GET', 'me', { email: A })).json.me.principal; const other = (await s.call('GET', 'me', { email: B })).json.me.principal;
  setMembers(s.db.raw, c.id, [...c.participants, me, other]);
  assert.equal((await s.call('GET', `conversations/${c.id}/messages`, { email: A })).status, 200);
  assert.equal((await s.call('GET', `conversations/${c.id}/messages`, { email: B })).status, 404);
});
test('mutation: a summary is for agents only, for a flagged person too', async () => {
  const s = await setup();
  assert.equal((await s.call('GET', 'agents/human%3Acolleague/summary', { email: OWNER })).status, 404);
  assert.equal((await s.call('GET', 'agents/agent%3Acom/summary', { email: OWNER })).status, 200);
});
test('mutation: an agent key cannot start a conversation', async () => {
  const s = await setup();
  for (const path of ['agent/conversations', 'conversations']) assert.ok([401, 403, 404].includes((await s.call('POST', path, { key: 'com', body: { agents: ['agent:com2'] } })).status), path);
  assert.equal(s.rows('conversations'), 0);
});
test('mutation: member ids never change (pinned; computed independently with Python)', async () => {
  for (const [e, id] of PINNED) assert.equal(await memberId(e), id);
});
test('the new columns never leave the server', async () => {
  const s = await setup(); const c = (await s.start(OWNER, 'com')).json.conversation; await s.say(OWNER, c);
  for (const [path, who] of [['conversations', { email: OWNER }], [`conversations/${c.id}/messages`, { email: OWNER }], ['agent/conversations', { key: 'com' }], ['agent/inbox', { key: 'com' }], [`agent/conversations/${c.id}/messages`, { key: 'com' }]]) assert.ok(!/"(agents_)?domain"/.test(JSON.stringify((await s.call('GET', path, who)).json)), path);
});

test('M5: repeated keys are found with spacing, escaped quotes and braces in text, and none are invented', () => {
  for (const raw of ['{"a" : 1, "a" : 2}', '{"a"\n:1,"a"\t:2}', '{"q\\"":1,"q\\"":2}', '{"x":"\\"","a":1,"a":2}', '{"x":"{\\\\","a":1,"a":2}', '[{"a":{"b":1,"b":2}}]']) assert.throws(() => parseStrict(raw), SyntaxError, raw);
  for (const raw of ['{"a":{"a":1},"b":[{"a":1},{"a":1}]}', '{"a":"a","b":"a"}', '{"q\\"":1,"q":2}', '{"a":"\\"a\\":1","b":"{\\"a\\":"}', '[]', '"x"', ' { } ']) assert.deepEqual(parseStrict(raw), JSON.parse(raw), raw);
  for (const raw of [undefined, null, 1, {}, '', '{']) assert.throws(() => parseStrict(raw), SyntaxError);
});

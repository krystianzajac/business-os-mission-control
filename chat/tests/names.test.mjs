// Second security review: a malformed person refuses the directory.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { handle } from '../functions/_lib/server.js';
import { generateKey, hashKey } from '../functions/_lib/keys.js';
import { fakeD1 } from './helpers.mjs';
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
  ['sam@example.com', 'human:m-zvww5fta7pofwdqgpe2vurkh44k7ta2lwjr6eux6x6p2oop52pla'],
  ['sam@example.org', 'human:m-wc3zw5lwzkdxs2utgeixx6lc4cfr2qiu6mfh2jj5srgeopst2nfa'],
  ['a+b.c@example.com', 'human:m-37y6gbxugvmvfuupvyte3b375g2xij4w4cxhp7ptw643dd4pe3aa'],
];
const visible = async (s, email) => (await s.call('GET', 'me', { email })).json.directory.principals.map((p) => p.id).sort();
const withPeople = (...p) => ({ ...DIR, principals: [...DIR.principals, ...p] });
const edit = (id, change, dir = DIR) => ({ ...dir, principals: dir.principals.map((p) => (p.id === id ? { ...p, ...change } : p)) });

// ---------- R2 malformed person ----------
const RAVI = 'ravi@example.org';
const refused = async (s, who) => {
  const before = ['audit_log', 'people_lookup'].map(s.rows);
  for (const email of [RAVI, OWNER, A, B]) assert.equal((await s.call('GET', 'me', { email })).status, 403, `${who} ${email}`);
  assert.equal((await s.call('GET', 'agent/inbox', { key: 'com' })).status, 401, who);
  assert.deepEqual(['audit_log', 'people_lookup'].map(s.rows), before, 'nothing written');
};
const BAD_EMAILS = [[` ${RAVI}`], [`${RAVI} `], RAVI, [`${RAVI}\n`], [RAVI, ''], [RAVI, null], [RAVI, 1], [[RAVI]], [{ email: RAVI }], null, undefined, {}, { 0: RAVI }, true, 1, '', ['ravi'], ['@example.org'], ['ravi@'], ['ravi@localhost'], ['ravi@@example.org'], [`mailto:${RAVI}`], [`Ravi <${RAVI}>`], [`${RAVI},x@example.org`], ['r\u0430vi@example.org'], ['ravi@ex\u00E4mple.org'], [`ravi\u200B@example.org`], [`${'a'.repeat(250)}@example.org`]];
for (const status of ['SUSPENDED', 'RETIRED', 'ACTIVE']) for (const emails of BAD_EMAILS) {
  test(`R2: ${status} person, emails ${JSON.stringify(emails)?.slice(0, 40)}: the directory is refused, nobody becomes a member`, async () => {
    const s = await setup(JSON.stringify(MAP), withPeople(person('ravi', emails, { status })));
    await refused(s, 'emails');
  });
}
test('R2: a misspelt emails key refuses the directory too', async () => {
  for (const key of ['email', 'Emails', 'e-mails', 'emails ']) { const { emails, ...p } = person('ravi', [RAVI], { status: 'SUSPENDED' }); await refused(await setup(JSON.stringify(MAP), withPeople({ ...p, [key]: [RAVI] })), key); }
});
for (const status of ['suspended', 'Suspended', 'SUSPENDED ', ' RETIRED', 'DISABLED', 'active', '', null, undefined, true, 0, ['SUSPENDED'], {}]) {
  test(`R2: a person with status ${JSON.stringify(status)} refuses the directory`, async () => { await refused(await setup(JSON.stringify(MAP), withPeople(person('ravi', [RAVI], { status }))), 'status'); });
}
test('R2: wherever the person stands in the list', async () => {
  const bad = person('ravi', [` ${RAVI}`], { status: 'SUSPENDED' });
  for (const ps of [[bad, ...DIR.principals], [...DIR.principals.slice(0, 3), bad, ...DIR.principals.slice(3)]]) await refused(await setup(JSON.stringify(MAP), { ...DIR, principals: ps }), 'position');
});
test('R2: well-formed people of every schema status load, and only the right ones get in', async () => {
  for (const [status, want] of [['ACTIVE', 200], ['DEGRADED', 200], ['UNKNOWN', 403], ['SUSPENDED', 403], ['RETIRED', 403]]) {
    const s = await setup(JSON.stringify(MAP), withPeople(person('ravi', [RAVI, 'Ravi.Two@Example.ORG'], { status })));
    for (const email of [RAVI, 'ravi.two@example.org']) assert.equal((await s.call('GET', 'me', { email })).status, want, `${status} ${email}`);
    assert.equal((await s.call('GET', 'me', { email: OWNER })).status, 200, 'others are unaffected');
  }
  const s = await setup(JSON.stringify(MAP), withPeople(person('no-mail', [])));
  assert.equal((await s.call('GET', 'me', { email: OWNER })).status, 200, 'an empty list is well formed');
});
test('R2: an agent with a bad status only loses its own access', async () => {
  const s = await setup(JSON.stringify(MAP), edit('agent:com', { status: 'active' }));
  assert.equal((await s.call('GET', 'me', { email: OWNER })).status, 200);
  assert.equal((await s.call('GET', 'agent/inbox', { key: 'com' })).status, 401);
});

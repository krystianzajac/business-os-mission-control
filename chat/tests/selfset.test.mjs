// Third security review: agents set nothing about themselves, suspension cannot be undone by a missing
// address, every name carries its kind and domain, and a stop lives in the database.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { handle } from '../functions/_lib/server.js';
import { generateKey, hashKey } from '../functions/_lib/keys.js';
import { publicDirectory } from '../lib/attribution.js';
import { fakeD1 } from './helpers.mjs';
import { issuer } from './jwt.mjs';

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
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
const profile = (s, key, body) => s.call('PUT', 'agents/me/profile', { key, body });

// ---------- 1. nothing self-set ----------
test('the profile and avatar endpoints are gone, for agents and people, and write nothing', async () => {
  const s = await setup(); const changes = () => s.db.raw.prepare("SELECT count(*) AS n FROM audit_log WHERE event NOT IN ('sign_in', 'agent_key_use')").get().n;
  for (const body of [{ tagline: 'x' }, { display_name: 'x' }, { avatar: null }, {}]) for (const m of ['PUT', 'POST', 'PATCH', 'DELETE']) {
    for (const path of ['agents/me/profile', 'agent/agents/me/profile', 'agents/agent%3Acom/profile', 'agent/profile', 'agents/me/avatar']) {
      const r = await s.call(m, path, { key: 'com', body }); assert.ok([401, 404].includes(r.status), `${m} ${path} ${r.status}`);
    }
    assert.equal((await s.call(m, 'agents/me/profile', { email: OWNER, body })).status, 404);
  }
  assert.equal((await s.call('GET', 'agents/agent%3Acom/avatar', { email: OWNER })).status, 404);
  assert.equal(changes(), 0);
});
test('/me has no profiles, and nothing stored about an agent is ever read', async () => {
  const s = await setup();
  s.db.raw.exec("DROP TABLE IF EXISTS agent_profiles"); // the table is not needed at all
  const r = await s.call('GET', 'me', { email: OWNER });
  assert.equal(r.status, 200); assert.deepEqual(Object.keys(r.json).sort(), ['directory', 'groups', 'me', 'voice']);
  const c = (await s.start(OWNER, 'com')).json.conversation; assert.equal((await s.say(OWNER, c)).status, 201);
  assert.ok(!/agent_profiles/.test(read('../schema.sql')) && !/agent_profiles|avatar/.test(read('../functions/_lib/server.js')));
  assert.ok(!existsSync(new URL('../functions/_lib/profile.js', import.meta.url)));
});
test('a tagline comes only from the directory', async () => {
  const s = await setup(JSON.stringify(MAP), edit('agent:com', { tagline: 'Launches' }, edit('agent:com2', { tagline: { x: 1 } })));
  const p = Object.fromEntries((await s.call('GET', 'me', { email: A })).json.directory.principals.map((x) => [x.id, x.tagline]));
  assert.deepEqual(p, { 'agent:com': 'Launches', 'agent:com2': undefined });
});
test('the client has no avatar images, profiles or self-set text', () => {
  const app = read('../app.js') + read('../fixtures/demo.js');
  assert.ok(!/avatarUrl|avatar_url|has_avatar|S\.profiles|init\.profiles|DEMO_PROFILES/.test(app));
});

// ---------- 2. kind and domain beside a name ----------
test('the server gives each visible principal its domain, and the caller theirs', async () => {
  const s = await setup();
  const dom = async (email) => { const r = (await s.call('GET', 'me', { email })).json; return [r.me.domain, Object.fromEntries(r.directory.principals.map((p) => [p.id, p.domain]))]; };
  assert.deepEqual(await dom(A), ['example.com', { 'agent:com': 'example.com', 'agent:com2': 'example.com' }]);
  assert.deepEqual(await dom('colleague@example.org'), ['example.org', { 'human:colleague': 'example.org', 'agent:org': 'example.org' }]);
  const [own, all] = await dom(OWNER);
  assert.equal(own, 'example.com'); assert.equal(all['agent:org'], 'example.org'); assert.equal(all['agent:none'], null); assert.equal(all['human:colleague'], 'example.org');
});
test('a person with addresses in two domains is tagged with the one they signed in with', async () => {
  const s = await setup(JSON.stringify(MAP), withPeople(person('both', ['both@example.com', 'both@example.org'])));
  for (const d of ['example.com', 'example.org']) { const r = (await s.call('GET', 'me', { email: `both@${d}` })).json; assert.deepEqual([r.me.domain, r.directory.principals.find((p) => p.id === 'human:both').domain], [d, d]); }
});
test('a domain written into a directory entry is ignored', () => {
  assert.equal(publicDirectory({ principals: [{ ...agent('com'), domain: 'example.org' }] }).principals[0].domain, null);
});
test('who.js: kind and domain, for every kind of id', async () => {
  const { whoTag } = await import('../lib/who.js');
  const dir = { principals: [{ id: 'agent:com', domain: 'example.com' }, { id: 'agent:none', domain: null }, { id: 'human:x', domain: 'example.org' }, { id: 'service:s', domain: null }] };
  assert.deepEqual(['agent:com', 'agent:none', 'human:x', 'service:s', 'agent:gone', 'human:m-abc', 'odd', '', null].map((id) => whoTag(id, dir)),
    ['Agent · example.com', 'Agent · no domain', 'Person · example.org', 'Service · no domain', 'Agent · not in the directory', 'Person · not in the directory', 'Unknown · not in the directory', 'Unknown · not in the directory', 'Unknown · not in the directory']);
  assert.equal(whoTag('human:m-abc', dir, { principal: 'human:m-abc', domain: 'example.com' }), 'Person · example.com', 'the viewer');
});
test('every place in the client that shows a name goes through a helper that adds the tag', () => {
  const lines = read('../app.js').split('\n');
  const bare = lines.map((l, i) => [i + 1, l]).filter(([, l]) => /\b(nameOf|realName)\(/.test(l) && !/tagEl\(|named\(|tagOf\(|^const (nameOf|realName|named|labelOf|convName)\b|initials\(|toLowerCase\(\)\.includes|alias\(key\)/.test(l));
  assert.deepEqual(bare, []);
});

// ---------- 3. suspension ----------
for (const status of ['SUSPENDED', 'RETIRED', 'UNKNOWN']) {
  test(`a ${status} person without an address refuses the directory`, async () => {
    const s = await setup(JSON.stringify(MAP), withPeople(person('ravi', [], { status }))); const before = s.rows('audit_log');
    for (const email of ['ravi@example.org', OWNER, A]) assert.equal((await s.call('GET', 'me', { email })).status, 403, email);
    assert.equal((await s.call('GET', 'agent/inbox', { key: 'com' })).status, 401); assert.equal(s.rows('audit_log'), before);
  });
  test(`a ${status} person never comes back as a member, whatever form their address takes`, async () => {
    const s = await setup(JSON.stringify(MAP), withPeople(person('ravi', ['Ravi.Patel@example.org', 'rp@example.com'], { status })));
    for (const email of ['ravi.patel@example.org', 'RAVI.PATEL@EXAMPLE.ORG', 'ravipatel@example.org', 'r.avi.patel@example.org', 'ravi.patel+x@example.org', 'ravipatel+a+b@example.org', 'rp@example.com', 'r.p+new@example.com']) assert.equal((await s.call('GET', 'me', { email })).status, 403, email);
    assert.equal(s.rows('people_lookup'), 0);
    for (const email of ['ravi.patell@example.org', 'ravi.patel@example.com', 'rp@example.org', B]) assert.equal((await s.call('GET', 'me', { email })).status, 200, `${email} is somebody else`);
  });
}
test('an active person without an address is allowed, and an active person’s variants are ordinary members', async () => {
  const s = await setup(JSON.stringify(MAP), withPeople(person('no-mail', []), person('zoe', ['zoe.a@example.org'])));
  assert.equal((await s.call('GET', 'me', { email: OWNER })).status, 200);
  assert.match((await s.call('GET', 'me', { email: 'zoea@example.org' })).json.me.principal, /^human:m-/);
  assert.equal((await s.call('GET', 'me', { email: 'zoe.a@example.org' })).json.me.principal, 'human:zoe');
});
test('a listed active person whose address resembles a suspended one is still themselves', async () => {
  const s = await setup(JSON.stringify(MAP), withPeople(person('old', ['sam.lee@example.org'], { status: 'RETIRED' }), person('new', ['samlee@example.org'])));
  assert.equal((await s.call('GET', 'me', { email: 'samlee@example.org' })).json.me.principal, 'human:new');
});

// ---------- 4. stop, settings and schema check ----------
test('a stop in the database refuses everyone at once, agents included, and no setting undoes it', async () => {
  const s = await setup(); const c = (await s.start(OWNER, 'com')).json.conversation; const q = (await s.say(OWNER, c)).json.message;
  const before = ['audit_log', 'messages', 'people_lookup'].map(s.rows);
  s.db.raw.exec("INSERT INTO service_stop (stopped_at, reason) VALUES ('2026-11-30T00:00:00Z', 'test')");
  for (const env of [{}, { CHAT_DOMAIN_AGENTS: '{}' }, { CHAT_ALLOWED_DOMAINS: 'example.com' }, { CHAT_ADMINS: 'human:owner' }]) {
    Object.assign(s.env, env);
    for (const who of [{ email: OWNER }, { email: A }, { key: 'com' }, {}]) for (const [m, p, body] of [['GET', 'me'], ['GET', 'admin/keys'], ['GET', 'admin/people'], ['GET', 'conversations'], ['GET', 'agent/inbox'], ['POST', `conversations/${c.id}/messages`, { text: 'x' }], ['POST', `agent/conversations/${c.id}/messages`, { type: 'ACK', in_reply_to: q.id }], ['GET', 'nothing']]) {
      const r = await s.call(m, p, { ...who, body }); assert.deepEqual([r.status, r.json], [503, { error: 'Agent Chat is stopped' }], `${m} ${p}`);
    }
  }
  assert.deepEqual(['audit_log', 'messages', 'people_lookup'].map(s.rows), before, 'nothing written while stopped');
  s.db.raw.exec('DELETE FROM service_stop');
  assert.equal((await s.call('GET', 'me', { email: OWNER })).status, 200);
});
test('without the stop table nothing is served', async () => {
  const s = await setup(); s.db.raw.exec('DROP TABLE service_stop');
  for (const who of [{ email: OWNER }, { key: 'com' }]) assert.equal((await s.call('GET', who.key ? 'agent/inbox' : 'me', who)).status, 500);
});
test('a newline or space after the Access settings does not lock the founder out', async () => {
  const s = await setup();
  for (const [t, a] of [['t\n', 'a\n'], [' t', ' a '], ['t\r\n', 'a\r\n']]) { Object.assign(s.env, { CF_ACCESS_TEAM: t, CF_ACCESS_AUD: a, CHAT_ADMINS: 'human:owner\n', CHAT_ALLOWED_DOMAINS: 'example.com\n' }); assert.equal((await s.call('GET', 'admin/keys', { email: OWNER })).status, 200, JSON.stringify([t, a])); }
  for (const [t, a] of [['', 'a'], ['t', ''], ['\n', 'a'], ['t', '\n'], [undefined, 'a'], ['t', undefined], ['t u', 'a']]) { Object.assign(s.env, { CF_ACCESS_TEAM: t, CF_ACCESS_AUD: a }); assert.equal((await s.call('GET', 'me', { email: OWNER })).status, 401, JSON.stringify([t, a])); }
});
const check = (db) => db.prepare(read('../schema-check.sql')).all().map((r) => r.missing);
const fresh = () => { const db = new DatabaseSync(':memory:'); db.exec(read('../schema.sql')); return db; };
const defined = () => fresh().prepare("SELECT type, name, sql, tbl_name AS tbl FROM sqlite_master WHERE sql IS NOT NULL AND name NOT GLOB 'sqlite_*' ORDER BY name").all();
test('schema-check.sql: a new database is accepted; an empty one misses everything that schema.sql makes', () => { assert.deepEqual(check(fresh()), []); assert.deepEqual(check(new DatabaseSync(':memory:')).sort(), defined().map((x) => `not as defined: ${x.name}`).sort()); assert.ok(defined().length > 50); });
for (const x of defined()) test(`schema-check.sql: without ${x.type} ${x.name}, or with another one of that name, the database is refused`, () => {
  const without = fresh(); without.exec(`PRAGMA foreign_keys = OFF; DROP ${x.type} ${x.name}`); assert.ok(check(without).includes(`not as defined: ${x.name}`));
  const other = { table: `CREATE TABLE ${x.name} (zz)`, index: `CREATE INDEX ${x.name} ON ${x.tbl} (${x.sql.includes('reply') ? 'id' : 'rowid + 0'})`, view: `CREATE VIEW ${x.name} AS SELECT 1 AS stop WHERE 0`, trigger: `CREATE TRIGGER ${x.name} BEFORE DELETE ON ${x.tbl} WHEN 0 BEGIN SELECT RAISE(ABORT, 'x'); END` }[x.type]; if (x.type === 'index') return; without.exec(other); assert.ok(check(without).includes(`not as defined: ${x.name}`));
});
for (const x of defined().filter((y) => y.type === 'table')) for (const col of fresh().prepare(`SELECT name FROM pragma_table_info('${x.name}')`).all()) test(`schema-check.sql: ${x.name} with another column beside ${col.name}, or a column named otherwise, is refused`, () => { for (const sql of [x.sql.replace(/\)$/, ', zz TEXT)'), x.sql.replace(new RegExp(`\\b${col.name}\\b`), 'zz')]) { const d = new DatabaseSync(':memory:'); try { d.exec(sql); } catch { continue; } assert.ok(check(d).includes(`not as defined: ${x.name}`)); } });
const OLDER = { 'sent_keys with a foreign key': (d) => { const q = d.prepare("SELECT sql FROM sqlite_master WHERE name = 'sent_keys'").get().sql; d.exec(`DROP TABLE sent_keys; ${q.replace('record TEXT NOT NULL', 'record TEXT NOT NULL REFERENCES messages(id)')}; ${defined().filter((x) => x.tbl === 'sent_keys' && x.type === 'trigger').map((x) => x.sql).join('; ')}`); return 'not as defined: sent_keys'; },
  'messages with the list item': (d) => { d.exec('ALTER TABLE messages ADD COLUMN in_reply_to_item TEXT'); return 'not as defined: messages'; }, 'a table that is not in it': (d) => { d.exec('CREATE TABLE likes (x)'); return 'not in schema.sql: likes'; }, 'another trigger': (d) => { d.exec("CREATE TRIGGER more AFTER INSERT ON service_stop BEGIN DELETE FROM service_stop; END"); return 'not in schema.sql: more'; }, 'another view': (d) => { d.exec('CREATE VIEW more AS SELECT 1'); return 'not in schema.sql: more'; }, 'another index': (d) => { d.exec('CREATE INDEX more ON messages (author)'); return 'not in schema.sql: more'; },
  'the older rule for stopped': (d) => { const q = d.prepare("SELECT sql FROM sqlite_master WHERE name = 'chat_stopped'").get().sql; const old = q.replace(/\s+AND NOT EXISTS \(SELECT 1 FROM audit_log a[^)]*\)/, ''); assert.notEqual(old, q); d.exec(`DROP VIEW chat_stopped; ${old}`); return 'not as defined: chat_stopped'; }, 'an audit log without unverified': (d) => { const q = d.prepare("SELECT sql FROM sqlite_master WHERE name = 'audit_log'").get().sql; d.exec('DROP TABLE audit_log'); d.exec(q.replace(", 'unverified'", '')); d.exec(defined().filter((x) => x.tbl === 'audit_log' && x.type !== 'table').map((x) => x.sql).join('; ')); return 'not as defined: audit_log'; } };
for (const [why, f] of Object.entries(OLDER)) test(`schema-check.sql: another layout is refused: ${why}`, () => { const d = fresh(); const want = f(d); assert.deepEqual(check(d), [want]); });
const CF = { 'a trigger': "CREATE TRIGGER _cf_x BEFORE INSERT ON audit_log BEGIN SELECT RAISE(IGNORE); END", 'a trigger with Cloudflare’s name': "CREATE TRIGGER _cf_KV AFTER INSERT ON service_stop BEGIN DELETE FROM service_stop; END", 'a view': 'CREATE VIEW _cf_METADATA AS SELECT 1', 'an index': 'CREATE INDEX _cf_KV ON messages (author)', 'another table': 'CREATE TABLE _cf_other (x)', 'a name in other letters': 'CREATE TABLE _cf_kv (x)' };
for (const [why, sql] of Object.entries(CF)) test(`schema-check.sql: a name like Cloudflare’s own does not pass: ${why}`, () => { const d = fresh(); d.exec(sql); assert.deepEqual(check(d), [`not in schema.sql: ${/_cf_\w+/.exec(sql)[0]}`]); });
test('schema-check.sql: the two tables that D1 keeps for itself pass, and their triggers do not', () => { const d = fresh(); d.exec('CREATE TABLE _cf_KV (key TEXT PRIMARY KEY, value BLOB); CREATE TABLE _cf_METADATA (key INTEGER PRIMARY KEY, value BLOB)'); assert.deepEqual(check(d), []); d.exec('CREATE TRIGGER t AFTER INSERT ON _cf_KV BEGIN SELECT 1; END'); assert.deepEqual(check(d), ['not in schema.sql: t']); });
/** The same part made from another text: a database with only that part, and what the check says of it. */
const saysOf = (x, sql) => { const d = fresh(); d.exec('PRAGMA foreign_keys = OFF'); const rest = defined().filter((y) => y.tbl === x.tbl && y.type !== 'table' && y.name !== x.name); try { d.exec(`DROP ${x.type} ${x.name}; ${sql}`); if (x.type === 'table') d.exec(rest.map((y) => y.sql).join('; ')); } catch { return null; } return check(d); };
for (const x of defined()) for (const [k, q] of [...x.sql.matchAll(/'[^']*'/g)].entries()) test(`schema-check.sql: ${x.name}: another text inside quotes is seen (${k + 1}: ${q[0].slice(0, 40)})`, () => {
  const t = q[0].slice(1, -1); const others = new Set([`${t} `, ` ${t}`, t.replace(/ /g, ''), t.replace(/ /, '  '), t.replace(/(.)/, '$1 '), `${t}\n`, `\n${t}`, t.replace(/ /, '\n'), `${t}x`, t.toUpperCase(), t.slice(1), '']); others.delete(t); let seen = 0;
  for (const o of others) { const r = saysOf(x, `${x.sql.slice(0, q.index)}'${o}'${x.sql.slice(q.index + q[0].length)}`); if (r === null) continue; seen += 1; assert.deepEqual(r, [`not as defined: ${x.name}`], JSON.stringify(o)); } assert.ok(seen > 0);
});
test('schema-check.sql: a changed default is seen, spaces and all', () => { const x = defined().find((y) => y.name === 'audit_log'); for (const d of ["'{ }'", "'{}  '", "' {}'", "'{\n}'", "''"]) assert.deepEqual(saysOf(x, x.sql.replace("'{}'", d)), ['not as defined: audit_log'], d); assert.deepEqual(saysOf(x, x.sql), [], 'the control'); });
test('schema-check.sql holds the exact text of every part, and the mark it writes for a line end is in none', () => { const c = read('../schema-check.sql'); for (const x of defined()) { assert.ok(!x.sql.includes('~'), x.name); assert.ok(c.includes(`('${x.name}', '${x.sql.replace(/'/g, "''").replace(/\n/g, '~')}')`), x.name); } assert.ok(!/replace\(m\.sql/.test(c)); });
test('schema.sql is for a new database only: a second run is refused and changes nothing', () => { const d = fresh(); assert.throws(() => d.exec(read('../schema.sql'))); assert.deepEqual(check(d), []); assert.ok(!/IF NOT EXISTS|IF EXISTS|ALTER TABLE|DROP /.test(read('../schema.sql'))); });
test('without the view that says what is stopped, nothing is served or written', async () => { const s = await setup(JSON.stringify(MAP)); s.db.raw.exec('DROP VIEW chat_stopped'); for (const who of [{ email: OWNER }, { key: 'com' }]) assert.ok((await s.call('GET', who.key ? 'agent/inbox' : 'me', who)).status >= 500); });
test('the guide runs the schema check on a new database, before every upload; the only upgrade is upgrade.sql, between two checks', () => { const g = read('../DEPLOY.md'); const check = g.indexOf('chat/upgrade-check.sql'); const up = g.indexOf('--file <clone>/chat/upgrade.sql'); const ready = g.lastIndexOf('--command "$(cat <clone>/chat/ready-check.sql)"', up); assert.ok(check > 0 && up > check, 'the check comes first'); assert.ok(ready > g.indexOf('## 1.') && ready < up && ready > g.lastIndexOf('\n\n', check), 'the ready check against the binding, right before the first write of the upgrade'); assert.match(g, /before the upgrade's first write, the check again after, then the schema check/); const at = [...g.matchAll(/schema-check\.sql/g)].map((m) => m.index); assert.ok(at[0] < g.indexOf('## 2.')); assert.ok(at.some((i) => i > g.indexOf('## 4.') && i < g.indexOf('pages deploy --branch main'))); assert.ok(!/ALTER TABLE|run `schema\.sql`|DROP TRIGGER/.test(g)); });
test('schema-check.sql: survives being passed on a command line', () => { assert.ok(!/["`$\\]/.test(read('../schema-check.sql')) && !read('../schema-check.sql').startsWith('-') && !/^--/m.test(read('../schema-check.sql'))); });

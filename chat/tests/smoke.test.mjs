// The smoke script against the real front door and router, behind a stand-in for Access.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { handle } from '../functions/_lib/server.js';
import { smoke } from './walk.mjs';
import { enter } from '../functions/_lib/front.js';
import { fakeD1, directory } from './helpers.mjs';
import { issuer } from './jwt.mjs';

const ONE = { ...directory, principals: directory.principals.filter((p) => p.id !== 'human:ops-manager') };
async function stack({ accessOn = true, accessForAll = false, agentApp = true, front = true, middleware = true, otherOpen = false, published = false, mutate = (r) => r, service = {}, env: extra = {}, broken = null } = {}) {
  const iss = await issuer(); const now = Date.now(); const db = fakeD1(); const t = now / 1000;
  for (const [n, v] of Object.entries({ admins: 'human:owner', directory: JSON.stringify(ONE), domain: 'example.com', min_version: '1', ...service })) db.raw.prepare('INSERT INTO service VALUES (?, ?)').run(n, v);
  const env = { CHAT_DB: db, CHAT_HOST: 'chat.example', CF_ACCESS_TEAM: 't', CF_ACCESS_AUD: 'a', CHAT_RELEASE: 'a'.repeat(40), ...extra }; const opts = { getKeys: async () => [iss.jwk] };
  const jwt = await iss.sign({ iss: 'https://t.cloudflareaccess.com', aud: ['a'], email: 'owner@example.com', exp: t + 600, iat: t - 5 }); const machine = await iss.sign({ iss: 'https://t.cloudflareaccess.com', aud: ['agents'], common_name: 'x', exp: t + 600, iat: t - 5 });
  const seen = [];
  const f = async (url, init = {}) => {
    const u = new URL(url); const headers = new Headers(init.headers); const cookies = headers.get('cookie') || ''; seen.push([u.hostname, cookies, headers.get('cf-access-client-secret') || '', headers.get('authorization') || '']); if (broken) broken(u, init);
    if (u.hostname === 'chat.example') { headers.delete('cf-access-jwt-assertion'); if (accessOn) { const token = headers.get('cf-access-client-secret') === 'sec' && agentApp && u.pathname.startsWith('/api/agent');
      if (token) headers.set('cf-access-jwt-assertion', machine); else { if (!accessForAll && !cookies.includes(`CF_Authorization=${jwt}`)) return u.pathname.startsWith('/api/agent') ? new Response('Forbidden', { status: 403 }) : new Response('', { status: 302, headers: { location: 'https://t.cloudflareaccess.com/login' } }); headers.set('cf-access-jwt-assertion', jwt); } } }
    const request = new Request(url, { method: init.method, headers, body: init.body });
    if (otherOpen && u.hostname !== 'chat.example') return new Response('x');
    const door = front ? await enter(request, env, opts) : { env: { ...env, CHAT_DIRECTORY_JSON: JSON.stringify(ONE), CHAT_ADMINS: 'human:owner', CHAT_ALLOWED_DOMAINS: 'example.com' } };
    const api = u.pathname.startsWith('/api/') && !u.pathname.includes('//'); if (door.refused && (api || middleware)) return mutate(door.refused, u, init);
    if (api) return mutate(await handle(request, door.env, opts), u, init); return new Response('x', { status: ['/', '/lib/who.js'].includes(u.pathname) || published ? 200 : 404 });
  };
  return { db, f, seen, jwt, vars: { BASE: 'https://chat.example', OTHER: 'https://p.pages.example', ACCESS_JWT: jwt, AGENT_CLIENT_ID: 'cid', AGENT_CLIENT_SECRET: 'sec', FOUNDER_ID: 'human:owner', AGENT_ID: 'agent:gtm', SECOND_AGENT_ID: 'agent:finance' } };
}
const run = async (o, stop) => { const s = await stack(o); const out = []; const r = await smoke(s.vars, s.f, (l) => out.push(l), stop); return { ...r, out: out.join('\n'), s }; };
const live = (s) => s.db.raw.prepare('SELECT count(*) AS n FROM agent_keys WHERE revoked_at IS NULL').get().n;

test('a correct founder-only deployment passes every check, leaves no live key and prints no secret', async () => {
  const r = await run();
  assert.equal(r.failed, 0, r.out); assert.match(r.out, /PASSED: 29 of 29/); assert.equal(live(r.s), 0);
  assert.ok(!r.out.includes('business_os_ak_') && !r.out.includes(r.s.jwt) && !r.out.includes('@'));
  assert.ok(r.s.seen.every(([h, c, sec, key]) => h === 'chat.example' || (!c.includes(r.s.jwt) && !sec && !key)), 'no credential goes to another address'); assert.ok(!r.out.includes('sec,') && !r.out.includes('cid'));
});
const BROKEN = {
  'Access is off': { accessOn: false }, 'Access lets everyone in': { accessForAll: true }, 'agents cannot pass Access': { agentApp: false }, 'the front door is not there': { front: false }, 'the middleware is not there': { middleware: false }, 'another address is open': { otherOpen: true }, 'source files are published': { published: true },
  'no host is set': { env: { CHAT_HOST: undefined } }, 'another host is set': { env: { CHAT_HOST: 'p.pages.example' } }, 'the audience is wrong': { env: { CF_ACCESS_AUD: 'other' } }, 'a later version is required': { service: { min_version: '2' } }, 'the directory is broken': { service: { directory: '{' } }, 'no domain': { service: { domain: '' } }, 'the founder is not an administrator': { service: { admins: 'human:x' } },
  'the founder has no flag': { service: { directory: JSON.stringify(ONE).replace(/"chat_access":"all",?/, '') } }, 'revoking does nothing': { mutate: (r, u, i) => (u.pathname.endsWith('/admin/keys') && /revoke/.test(i.body || '') ? new Response('{"keys_revoked":0}') : r) }, 'the API answers 200 to everyone': { mutate: () => new Response('{}') },
};
for (const [name, o] of Object.entries(BROKEN)) test(`the smoke test fails when ${name}`, async () => { const r = await run(o); assert.ok(r.failed > 0, r.out); assert.match(r.out, /^FAILED/m); });
for (const table of ['people_lookup', 'service_stop', 'service']) test(`the smoke test fails, not crashes, without ${table}`, async () => { const s = await stack(); s.db.raw.exec(`DROP TABLE ${table}`); assert.ok((await smoke(s.vars, s.f, () => {})).failed > 0); });
test('the smoke test fails while stopped', async () => { const s = await stack(); s.db.raw.exec("INSERT INTO service_stop VALUES ('now', 'x')"); assert.ok((await smoke(s.vars, s.f, () => {})).failed > 0); assert.equal(live(s), 0); });
test('an interrupt after the key is issued still revokes it', async () => {
  const stop = { requested: false }; const r = await run({ mutate: (x, u, i) => { if (u.pathname.endsWith('/admin/keys') && /create/.test(i.body || '')) stop.requested = true; return x; } }, stop);
  assert.ok(r.failed > 0); assert.match(r.out, /interrupted/); assert.equal(live(r.s), 0);
});
test('a lost answer to the key request still revokes it', async () => {
  const r = await run({ mutate: (x, u, i) => { if (u.pathname.endsWith('/admin/keys') && /create/.test(i.body || '')) throw new Error('lost'); return x; } });
  assert.ok(r.failed > 0); assert.equal(live(r.s), 0);
});
test('bad settings stop it before any request', async () => {
  const s = await stack(); const bad = Object.keys(s.vars).map((k) => [k, '']).concat([['BASE', 'http://chat.example'], ['BASE', 'https://chat.example/chat'], ['BASE', 'https://u@chat.example'], ['OTHER', 'http://p.pages.example'], ['OTHER', 'https://chat.example']]);
  for (const [k, v] of bad) { let calls = 0; await assert.rejects(smoke({ ...s.vars, [k]: v }, async () => { calls += 1; }, () => {}), new RegExp(k)); assert.equal(calls, 0); }
});

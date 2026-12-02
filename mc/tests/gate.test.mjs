// The site gate: Access on one host, the password on every other, and exactly the agent routes of Chat let
// through on the password hosts, answered by Chat's own handler and never by the site behind the gate.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { makeGate } from '../gate/gate.js';
import { agentRoute, normalisePath } from '../gate/agent-route.js';
import { verifyAccessJwt, accessKeys } from '../../chat/functions/_lib/access.js';

const APP = 'app.example.com'; const PW = 'site.pages.example';
const ENV = { PREVIEW_PASSWORD: 'pw', GATE_ACCESS_HOST: APP, CF_ACCESS_TEAM: 't', CF_ACCESS_AUD: 'a' };
const b64u = (b) => Buffer.from(b).toString('base64url');
async function issuer() {
  const pair = await crypto.subtle.generateKey({ name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['sign', 'verify']);
  const jwk = { ...(await crypto.subtle.exportKey('jwk', pair.publicKey)), kid: 'k' };
  const sign = async (c, alg = 'RS256') => { const i = `${b64u(JSON.stringify({ alg, kid: 'k' }))}.${b64u(JSON.stringify(c))}`; return `${i}.${b64u(new Uint8Array(await crypto.subtle.sign('RSASSA-PKCS1-v1_5', pair.privateKey, new TextEncoder().encode(i))))}`; };
  return { jwk, sign };
}
const iss = await issuer(); const exp = () => Date.now() / 1000 + 600;
const good = await iss.sign({ iss: 'https://t.cloudflareaccess.com', aud: ['a'], email: 'someone@example.com', exp: exp() });

function setup({ env = {}, chat = async () => new Response('{"chat":true}', { status: 200 }) } = {}) {
  const calls = { next: [], chat: [] };
  const gate = makeGate({ handle: async (request, e) => { calls.chat.push({ request, env: e }); return chat(request, e); }, verifyAccessJwt, accessKeys });
  const go = async (url, init = {}) => {
    const request = typeof url === 'string' ? new Request(url, init) : url;
    const res = await gate({ request, env: { ...ENV, ...env }, getKeys: async () => [iss.jwk], next: async (r) => { calls.next.push(r || request); return new Response('SITE', { status: 200 }); } });
    return { status: res.status, text: await res.text(), headers: res.headers };
  };
  return { calls, go };
}
const login = async (s) => (await s.go(`https://${PW}/x`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: 'password=pw' })).headers.get('set-cookie').split(';')[0];

// ---------- the routes ----------
const ID = '3f2b8c1e-0000-4000-8000-000000000000'; const MSG = 'MC-CHAT-MX1O48NK-ABCDEFGHIJ12345';
const ROUTES = [['GET', '/chat/api/agent/inbox'], ['GET', '/chat/api/agent/conversations'], ['GET', `/chat/api/agent/conversations/${ID}/messages`], ['POST', `/chat/api/agent/conversations/${ID}/messages`], ['GET', `/chat/api/agent/files/${ID}/1`]];
const METHODS = ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'];
for (const [m, p] of ROUTES) {
  test(`agent route: ${m} ${p.replace(ID, ':id').replace(MSG, ':id')} goes to Chat's handler, never to the site`, async () => {
    const s = setup(); const r = await s.go(`https://${PW}${p}`, { method: m, headers: { authorization: 'Bearer k' }, body: m === 'POST' ? '{"a":1}' : undefined, ...(m === 'POST' ? { duplex: 'half' } : {}) });
    assert.deepEqual([r.status, r.text, s.calls.chat.length, s.calls.next.length], [200, '{"chat":true}', 1, 0]);
    const q = s.calls.chat[0].request; assert.deepEqual([q.method, new URL(q.url).pathname], [m, p]);
    if (m === 'POST') assert.equal(await q.text(), '{"a":1}');
    assert.equal(r.headers.get('x-robots-tag'), 'noindex, nofollow'); assert.equal(r.headers.get('cache-control'), 'no-store');
  });
}
test('only the method each route has', () => { for (const [, p] of ROUTES) for (const m of METHODS) assert.equal(agentRoute(m, `https://${PW}${p}`), ROUTES.some(([a, b]) => a === m && b === p), `${m} ${p}`); });

// ---------- every other spelling ----------
function variants() {
  const out = new Set();
  for (const [, p] of ROUTES) {
    const segs = p.split('/').slice(1);
    for (let i = 0; i <= segs.length; i++) for (const ins of ['', '.', '..', '%2e', '%2E%2e', '%2f', '%5c', '\\', ' ', '%20', '%00', '%09', ';', ';a=1', '%3b', '...', '%252e', '%252f', '%c0%af', '%ef%bc%8f', '~', '*', '@', ':']) { const c = [...segs]; c.splice(i, 0, ins); out.add(`/${c.join('/')}`); }
    for (let i = 0; i < segs.length; i++) for (const suf of ['.', '..', '%2e', '%20', '%00', ';', ';x', '%2f', '%5c', '\\', '/', '//', '%', '%zz', '.html', '.js', '~', '%0a', '%09']) { const c = [...segs]; c[i] += suf; out.add(`/${c.join('/')}`); const d = [...segs]; d[i] = suf + d[i]; out.add(`/${d.join('/')}`); }
    for (const sep of ['//', '///', '\\', '%2f', '%2F', '%5c', '%5C', '/./', '/x/../', '%252f']) for (let i = 1; i < segs.length; i++) out.add(`/${segs.slice(0, i).join('/')}${sep}${segs.slice(i).join('/')}`);
    for (let i = 1; i < p.length; i++) if (/[a-z]/i.test(p[i])) { out.add(p.slice(0, i) + `%${p.charCodeAt(i).toString(16)}` + p.slice(i + 1)); if (i < 16) out.add(p.slice(0, i) + p[i].toUpperCase() + p.slice(i + 1)); }
    for (const pre of ['/', '//', '/.', '/./', '/%2f', '/\\', '/x/..']) out.add(pre + p); for (const suf of ['/', '//', '.', '..', '?', '?x=1', '#x', '%20', '/.', '/..', '/%2e%2e', '%3f', '%23', '/x']) out.add(p + suf);
    out.add(p.toUpperCase()); out.add(p.replace('agent', 'AGENT')); out.add(p.slice(0, -1)); out.add(`${p}s`); out.add(p.replace('/api/', '/api/agents/'));
  }
  for (const x of ['/', '/chat/', '/chat/api', '/chat/api/', '/chat/api//x', '/chat/api/x', '/chat/api/me', '/chat/api/conversations', '/chat/api/admin/keys', '/chat/api/admin/people', '/chat/api/agent', '/chat/api/agent/', '/chat/api/agent/me', '/chat/api/agent/admin/keys', '/chat/api/agent/admin/people', `/chat/api/agent/conversations/${ID}`, `/chat/api/agent/conversations/${ID}/hide`, '/chat/api/agent/conversations//messages', '/chat/api/agent/conversations/a.b/messages', `/chat/api/agent/conversations/${'a'.repeat(65)}/messages`, '/api/answers', '/chat/lib/who.js', '/functions/chat/api/agent/inbox']) out.add(x);
  for (const [, p] of ROUTES) out.delete(p);
  return [...out];
}
const ALL = variants();
test(`no other spelling is an agent route, and none reaches the site or Chat without the password (${ALL.length} paths)`, async () => {
  const s = setup(); let n = 0;
  for (const p of ALL) for (const m of METHODS) {
    const url = `https://${PW}${p}`; let req; try { req = new Request(url, { method: m }); } catch { continue; }
    // The address as it arrived, even where Request has already tidied it up.
    const asIs = new Proxy(req, { get: (t, k) => (k === 'url' ? url : typeof t[k] === 'function' ? t[k].bind(t) : t[k]) });
    assert.equal(agentRoute(m, url), false, `${m} ${p}`);
    const r = await s.go(asIs); assert.equal(r.status, 401, `${m} ${p}`); assert.match(r.text, /Private preview/); n += 1;
  }
  assert.deepEqual([s.calls.next.length, s.calls.chat.length], [0, 0]); assert.ok(n > 5000, String(n));
});
test('credentials in the address, and other schemes, are not an agent route', () => { for (const u of [`https://u@${PW}/chat/api/agent/inbox`, `https://u:p@${PW}/chat/api/agent/inbox`, `ftp://${PW}/chat/api/agent/inbox`, 'not a url', '', null]) assert.equal(agentRoute('GET', u), false, String(u)); });

// ---------- what Chat receives ----------
test('Chat receives only the key, the content type and the request id: no cookie, no Access identity', async () => {
  const s = setup(); await s.go(`https://${PW}/chat/api/agent/inbox`, { headers: { authorization: 'Bearer k', 'content-type': 'application/json', 'cf-ray': 'r', cookie: 'CF_Authorization=x; mc_preview=y', 'cf-access-jwt-assertion': good, 'cf-access-authenticated-user-email': 'a@example.com', 'x-business-os-chat': '1', origin: 'https://x.example', 'x-forwarded-host': APP, 'x-original-url': '/chat/api/admin/keys', 'x-http-method-override': 'DELETE' } });
  assert.deepEqual([...s.calls.chat[0].request.headers.keys()].sort(), ['authorization', 'cf-ray', 'content-type']);
});
test('an error in Chat is a plain 500, and the site is still not reached', async () => {
  const s = setup({ chat: async () => { throw new Error('secret detail'); } }); const r = await s.go(`https://${PW}/chat/api/agent/inbox`);
  assert.equal(r.status, 500); assert.ok(!/secret|SITE/.test(r.text)); assert.equal(s.calls.next.length, 0);
});
test('a Chat answer is passed on as it is, whatever its status', async () => { for (const status of [200, 201, 400, 401, 403, 404, 409, 500, 503]) { const s = setup({ chat: async () => new Response('{"e":1}', { status, headers: { 'content-type': 'application/json' } }) }); const r = await s.go(`https://${PW}/chat/api/agent/inbox`); assert.deepEqual([r.status, r.text, s.calls.next.length], [status, '{"e":1}', 0]); } });

// ---------- the two hosts ----------
test('signed-in host: no agent exception, whatever the path or key', async () => {
  for (const [m, p] of ROUTES) for (const host of [APP, 'APP.Example.com', `${APP}.`, `${APP}:8443`]) {
    const s = setup(); const r = await s.go(`https://${host}${p}`, { method: m, headers: { authorization: 'Bearer k' } });
    assert.deepEqual([r.status, r.text, s.calls.chat.length, s.calls.next.length], [401, 'Sign in through Cloudflare Access', 0, 0], `${host} ${p}`);
  }
});
test('signed-in host: a valid token reaches the site, an invalid one and the password do not', async () => {
  const s = setup(); const cookie = await login(s);
  assert.equal((await s.go(`https://${APP}/`, { headers: { 'cf-access-jwt-assertion': good } })).text, 'SITE');
  const bad = { none: {}, cookie: { cookie }, email: { 'cf-access-authenticated-user-email': 'a@example.com' }, junk: { 'cf-access-jwt-assertion': 'x.y.z' },
    issuer: { 'cf-access-jwt-assertion': await iss.sign({ iss: 'https://u.cloudflareaccess.com', aud: ['a'], email: 'a@example.com', exp: exp() }) }, audience: { 'cf-access-jwt-assertion': await iss.sign({ iss: 'https://t.cloudflareaccess.com', aud: ['b'], email: 'a@example.com', exp: exp() }) },
    expired: { 'cf-access-jwt-assertion': await iss.sign({ iss: 'https://t.cloudflareaccess.com', aud: ['a'], email: 'a@example.com', exp: exp() - 9999 }) }, alg: { 'cf-access-jwt-assertion': await iss.sign({ iss: 'https://t.cloudflareaccess.com', aud: ['a'], email: 'a@example.com', exp: exp() }, 'none') } };
  const before = s.calls.next.length;
  for (const [n, headers] of Object.entries(bad)) for (const p of ['/', '/chat/api/me', '/chat/api//x', '/api/answers']) for (const m of ['GET', 'POST']) assert.equal((await s.go(`https://${APP}${p}`, { method: m, headers })).status, 401, `${n} ${m} ${p}`);
  assert.equal((await s.go(`https://${APP}/`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: 'password=pw' })).status, 401, 'the password is not accepted there');
  assert.equal(s.calls.next.length, before);
});
test('signed-in host: private, no-store and noindex', async () => { const r = await setup().go(`https://${APP}/`, { headers: { 'cf-access-jwt-assertion': good } }); assert.equal(r.headers.get('cache-control'), 'private, no-store'); assert.equal(r.headers.get('x-robots-tag'), 'noindex, nofollow'); });
test('password hosts: the password opens the site, nothing else does, and an Access token is worth nothing there', async () => {
  for (const host of [PW, 'abc123.site.pages.example', 'x.app.example.com', 'app.example.com.evil.example', 'example.com']) {
    const s = setup(); const cookie = await login(s);
    assert.match(cookie, /^mc_preview=[0-9a-f]{64}$/);
    assert.equal((await s.go(`https://${host}/`, { headers: { cookie } })).text, 'SITE');
    const before = s.calls.next.length;
    for (const headers of [{}, { cookie: 'mc_preview=' }, { cookie: 'mc_preview=pw' }, { cookie: `${cookie}0` }, { cookie: cookie.toUpperCase() }, { cookie: `x${cookie}` }, { cookie: '__proto__=1' }, { cookie: '=' }, { 'cf-access-jwt-assertion': good }, { cookie: `CF_Authorization=${good}` }, { authorization: 'Bearer k' }]) for (const p of ['/', '/chat/', '/chat/api/me', '/chat/api//x', '/api/answers']) assert.equal((await s.go(`https://${host}${p}`, { headers })).status, 401, `${host} ${p} ${JSON.stringify(headers)}`);
    assert.equal(s.calls.next.length, before);
  }
});
test('password hosts: with the password, an Access token is removed before anything behind the gate sees it', async () => {
  const s = setup(); const cookie = await login(s);
  for (const p of ['/', '/chat/api/me', '/chat/api/admin/keys']) { await s.go(`https://${PW}${p}`, { headers: { cookie, 'cf-access-jwt-assertion': good, 'Cf-Access-Authenticated-User-Email': 'a@example.com', 'x-keep': '1' } }); const h = s.calls.next.at(-1).headers; assert.deepEqual([h.get('cf-access-jwt-assertion'), h.get('cf-access-authenticated-user-email'), h.get('x-keep')], [null, null, '1'], p); }
  await s.go(`https://${PW}/api/answers`, { method: 'POST', headers: { cookie, 'content-type': 'application/json' }, body: '{"id":1}' }); const r = s.calls.next.at(-1); assert.deepEqual([r.method, await r.text(), new URL(r.url).pathname], ['POST', '{"id":1}', '/api/answers'], 'method, body and path are unchanged');
});
test('the login form: right, wrong, and bodies that are not a form', async () => {
  const s = setup(); const form = (body, type = 'application/x-www-form-urlencoded') => s.go(`https://${PW}/a`, { method: 'POST', headers: type ? { 'content-type': type } : {}, body });
  const ok = await form('password=pw'); assert.equal(ok.status, 303); assert.equal(ok.headers.get('location'), '/a'); assert.match(ok.headers.get('set-cookie'), /; Path=\/; HttpOnly; Secure; SameSite=Lax; Max-Age=2592000$/);
  for (const b of ['password=', 'password=pw2', 'password=PW', 'x=pw', '', 'password[]=pw', 'password=pw%20']) assert.equal((await form(b)).status, 401, b);
  for (const t of ['application/json', 'text/plain', null, 'multipart/form-data']) assert.equal((await form('{"password":"pw"}', t)).status, 401, String(t));
  assert.equal(s.calls.next.length, 0);
});
test('after logging in at //other.example the browser stays on this site', async () => { for (const p of ['//other.example/', '/\\other.example/', '///other.example', '//other.example/%2f..']) { const s = setup(); const r = await s.go(`https://${PW}${p}`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: 'password=pw' }); assert.equal(r.status, 303); assert.equal(new URL(r.headers.get('location'), `https://${PW}/`).host, PW, p); } });

// ---------- fail closed ----------
for (const k of Object.keys(ENV)) for (const v of [undefined, '', ' ', '\n']) test(`without ${k} (${JSON.stringify(v)}) every host and path answers 503`, async () => {
  const s = setup({ env: { [k]: v } });
  for (const host of [APP, PW]) for (const p of ['/', '/chat/api/me', '/chat/api/agent/inbox']) assert.equal((await s.go(`https://${host}${p}`, { headers: { 'cf-access-jwt-assertion': good, authorization: 'Bearer k' } })).status, 503, `${host}${p}`);
  assert.deepEqual([s.calls.next.length, s.calls.chat.length], [0, 0]);
});
for (const v of ['https://app.example.com', 'app.example.com/', 'app.example.com:443', '*.example.com', 'app', 'a b.example.com']) test(`GATE_ACCESS_HOST ${v} is not a hostname: 503, never the password in place of Access`, async () => { const s = setup({ env: { GATE_ACCESS_HOST: v } }); assert.equal((await s.go(`https://${APP}/`)).status, 503); });
test('a newline after a setting changes nothing', async () => { const s = setup({ env: { GATE_ACCESS_HOST: `${APP}\n`, CF_ACCESS_TEAM: 't\n', CF_ACCESS_AUD: 'a\n' } }); assert.equal((await s.go(`https://${APP}/`, { headers: { 'cf-access-jwt-assertion': good } })).text, 'SITE'); assert.equal((await s.go(`https://${APP}/`)).status, 401); });
test('the gate files name no host, team, audience or password', () => { for (const f of ['_middleware.js', 'gate.js', 'agent-route.js']) { const t = readFileSync(new URL(`../gate/${f}`, import.meta.url), 'utf8'); assert.ok(!/[0-9a-f]{32}|[a-z0-9-]+\.(com|org|net|dev|uk)\b/.test(t), f); } });
test('the agent exception cannot call next: the route file and its branch have no access to it', () => { const g = readFileSync(new URL('../gate/gate.js', import.meta.url), 'utf8'); assert.equal((g.match(/context\.next\(/g) || []).length, 2); assert.ok(!/next/.test(readFileSync(new URL('../gate/agent-route.js', import.meta.url), 'utf8'))); });

test('normalisePath: every spelling of a path has one form, and only that form is unchanged', () => {
  const N = '/chat/api/agent/inbox';
  assert.equal(normalisePath(N), N);
  for (const p of ['//chat/api/agent/inbox', '/chat//api/agent/inbox', '/chat/api/agent/inbox/', '/chat/./api/agent/inbox', '/x/../chat/api/agent/inbox', '/chat/api/agent%2finbox', '/chat/api/agent%252finbox', '/chat/api/agent%25252finbox', '/chat/api/agent\\inbox', '/chat/api/agent%5cinbox', '/chat/api/agent/inbox.', '/chat/api/agent/inbox...', '/chat/api/agent./inbox', '/chat/api/agent/inbox%20', '/chat/api/agent/inbox%2e', '/chat/api/agent/inbox;x=1', '/chat/api;a/agent/inbox', '/%63hat/api/agent/inbox', '/%2563hat/api/agent/inbox', '/chat/api/agent/%2e/inbox', '/a/%2e%2e/chat/api/agent/inbox', '/../chat/api/agent/inbox', '/..%2fchat/api/agent/inbox']) assert.equal(normalisePath(p), N, p);
  for (const p of ['/%', '/%zz', '/%c0%af']) assert.equal(normalisePath(p), null, p);
  assert.equal(normalisePath('/'), '/'); assert.equal(normalisePath('/..'), '/');
  for (const p of ['/chat/api/agent/conversations//messages', '/chat/api/agent/conversations/./messages']) assert.equal(agentRoute('GET', `https://h.example${p}`), false, p);
});

test('GATE_ACCESS_HOST in any case names the same host: still Access there, never the password', async () => {
  for (const v of ['APP.EXAMPLE.COM', 'App.Example.com']) {
    const s = setup({ env: { GATE_ACCESS_HOST: v } }); const cookie = await login(s);
    assert.equal((await s.go(`https://${APP}/`, { headers: { cookie } })).status, 401, v); assert.equal((await s.go(`https://${APP}/`, { headers: { 'cf-access-jwt-assertion': good } })).text, 'SITE', v);
  }
});
test('the cookie depends on the password: one made from a constant, an empty or another password opens nothing', async () => {
  const { createHash } = await import('node:crypto'); const sha = (t) => createHash('sha256').update(t).digest('hex');
  const s = setup(); assert.equal(await login(s), `mc_preview=${sha('mc:pw')}`);
  for (const t of ['mc:', 'mc:undefined', 'mc:null', 'mc:other', 'mc', '', 'pw', 'mc:pw ', 'mc:PW']) assert.equal((await s.go(`https://${PW}/`, { headers: { cookie: `mc_preview=${sha(t)}` } })).status, 401, t);
  const other = setup({ env: { PREVIEW_PASSWORD: 'other' } }); assert.equal((await other.go(`https://${PW}/`, { headers: { cookie: `mc_preview=${sha('mc:pw')}` } })).status, 401, 'changing the password ends every session'); assert.deepEqual([s.calls.next.length, other.calls.next.length], [0, 0]);
});

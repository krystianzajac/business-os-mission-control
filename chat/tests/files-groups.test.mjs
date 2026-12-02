// Files and the whole decision on a conversation: whoever may read a message may read its files, and nobody else; former members and company scope included.
import test from 'node:test';
import { readFileSync as rfs } from 'node:fs';
const readText = (f) => rfs(new URL(f, import.meta.url), 'utf8');
import assert from 'node:assert/strict';
import { handle, loadDirectory } from '../functions/_lib/server.js';
import { hashKey, generateKey } from '../functions/_lib/keys.js';
import { fakeD1, membersOf } from './helpers.mjs';
import { issuer } from './jwt.mjs';

const person = (n, o = {}) => ({ id: `human:${n}`, display_name: n, role: 'r', vendor: 'human', emails: [`${n}@example.com`], transports: [], wake: { mode: 'HUMAN_ASSISTED' }, status: 'ACTIVE', ...o });
const agent = (n, o = {}) => ({ id: `agent:${n}`, display_name: n, role: 'r', vendor: 'other', transports: [], wake: { mode: 'EVENT' }, status: 'ACTIVE', ...o });
const DIR = { schema_version: '0.1', principals: [person('owner', { chat_access: 'all' }), person('anna'), person('ben'), person('cyr'), person('dora', { status: 'SUSPENDED' }), person('old', { status: 'RETIRED' }), person('far', { emails: ['far@example.org'] }), agent('gtm'), agent('fin'), agent('eng'), agent('weak', { status: 'DEGRADED' }), agent('off', { status: 'SUSPENDED' })] };
const COMPANY = JSON.stringify({ 'example.com': DIR.principals.filter((p) => p.id.startsWith('agent:')).map((p) => p.id) });
const NOW0 = Date.parse('2026-11-30T10:00:00Z');
async function setup(directory = DIR, extra = {}) {
  let clock = NOW0; let k = 0; const db = fakeD1(); const iss = await issuer(); const keys = {};
  const env = { CHAT_DB: db, CF_ACCESS_TEAM: 't', CF_ACCESS_AUD: 'a', CHAT_ALLOWED_DOMAINS: 'example.com', CHAT_DOMAIN_AGENTS: COMPANY, CHAT_LISTED_ONLY: '1', CHAT_ADMINS: 'human:owner', CHAT_DIRECTORY_JSON: JSON.stringify(directory), ...extra };
  for (const p of DIR.principals.filter((x) => x.id.startsWith('agent:'))) { keys[p.id] = generateKey(); db.raw.prepare('INSERT INTO agent_keys (principal, key_hash, created_at, domain) VALUES (?, ?, ?, ?)').run(p.id, await hashKey(keys[p.id]), 'now', 'example.com'); }
  /** as: a name of the directory or an address; agents by their id. */
  const call = async (as, method, path, body) => { clock += 1000; const a = as.startsWith('agent:'); const h = { 'x-business-os-chat': '1' }; if (a) h.authorization = `Bearer ${keys[as]}`; else h['cf-access-jwt-assertion'] = await iss.sign({ iss: 'https://t.cloudflareaccess.com', aud: ['a'], email: as.includes('@') ? as : `${as}@example.com`, iat: clock / 1000 - 5, exp: clock / 1000 + 600 });
    const r = await handle(new Request(`https://chat.example/api/${a ? 'agent/' : ''}${path}`, { method, headers: h, body: body instanceof FormData ? body : body && JSON.stringify(body) }), env, { now: () => clock, getKeys: async () => [iss.jwk] }); return { status: r.status, json: r.headers.get('content-type')?.includes('json') ? await r.json() : null }; };
  const s = { db, env, call, keys, tick: (ms) => { clock += ms; }, key: () => `key-${String(k++).padStart(20, '0')}`, set: (d) => { env.CHAT_DIRECTORY_JSON = JSON.stringify(d); } };
  s.start = async (as, people = [], agents = ['agent:gtm'], more = {}) => call(as, 'POST', 'conversations', { agents, people: people.map((p) => `human:${p}`), ...more });
  s.room = () => db.raw.prepare('SELECT max(id) AS n FROM members WHERE conversation_id = ?').get(s.c.id).n;
  s.say = (as, text, o = {}) => call(as, 'POST', `conversations/${s.c.id}/messages`, { text, room: s.room(), ...o });
  s.ans = (as, m, o = {}) => call(as, 'POST', `conversations/${s.c.id}/messages`, { text: 'answer', type: 'RESULT', in_reply_to: m.id, room: s.room(), send_key: s.key(), ...o });
  s.ack = (as, m, o = {}) => call(as, 'POST', `conversations/${s.c.id}/messages`, { type: 'ACK', in_reply_to: m.id, ...o });
  s.change = (as, b) => call(as, 'POST', `conversations/${s.c.id}/members`, { room: s.room(), ...b });
  s.read = async (as) => { const r = await call(as, 'GET', `conversations/${s.c.id}/messages`); return r.status === 200 ? r.json.messages.map((m) => m.body || `(${m.envelope.type})`) : r.status; };
  s.list = async (as) => (await call(as, 'GET', 'conversations')).json.conversations; s.box = async (a) => (await call(a, 'GET', 'inbox')).json.inbox.map((m) => m.body);
  s.n = (t) => db.raw.prepare(`SELECT count(*) AS n FROM ${t}`).get().n; s.all = () => JSON.stringify(['messages', 'members', 'conversations', 'sent_keys'].map((t) => db.raw.prepare(`SELECT * FROM ${t}`).all()));
  return s;
}

const u16 = (n) => [(n >> 8) & 255, n & 255]; const seg = (m, body) => Buffer.concat([Buffer.from([0xff, m, ...u16(body.length + 2)]), body]);
const jpeg = (w = 64) => Buffer.concat([Buffer.from([0xff, 0xd8]), seg(0xdb, Buffer.alloc(65, 1)), seg(0xc0, Buffer.from([8, ...u16(48), ...u16(w), 1, 1, 0x11, 0])), seg(0xda, Buffer.from([1, 1, 0, 0, 0x3f, 0])), Buffer.from([1, 2, 3, 0xff, 0xd9])]);
async function room() { const s = await setup(); const r = await s.start('owner', ['anna'], ['agent:gtm']); assert.equal(r.status, 201, JSON.stringify(r.json)); s.c = r.json.conversation; s.photo = async (as, w) => { const f = new FormData(); f.append('message', JSON.stringify({ text: `from ${as}`, room: s.room(), to: ['agent:gtm'], send_key: `00000000-0000-4000-8000-${String(w).padStart(12, '0')}` })); f.append('file', new Blob([jpeg(w)]), 'a.jpg'); const x = await s.call(as, 'POST', `conversations/${s.c.id}/messages`, f); assert.equal(x.status, 201, JSON.stringify(x.json)); return x.json.message.id; }; return s; }
/** For every message with a file: its file is read exactly when the message is. */
async function agree(s, as, ids) { const l = await s.call(as, 'GET', `conversations/${s.c.id}/messages`); const seen = l.status === 200 ? new Set(l.json.messages.map((m) => m.id)) : new Set(); const out = {}; for (const id of ids) { const f = await s.call(as, 'GET', `files/${id}/1`); assert.equal(f.status === 200, seen.has(id), `${as} ${id}: file ${f.status}, message ${seen.has(id) ? 'read' : 'not read'}`); out[id] = f.status; } return out; }
test('the people in it and its agent read its files; somebody outside reads neither', async () => { const s = await room(); const a = await s.photo('anna', 10); const o = await s.photo('owner', 11); for (const who of ['owner', 'anna', 'agent:gtm']) assert.deepEqual(Object.values(await agree(s, who, [a, o])), [200, 200], who); for (const who of ['ben', 'agent:fin']) assert.deepEqual(Object.values(await agree(s, who, [a, o])), [404, 404], who); });
test('who left reads the files of what they wrote, as they read the messages, and no other', async () => { const s = await room(); const a = await s.photo('anna', 20); const o = await s.photo('owner', 21); assert.equal((await s.change('anna', { leave: true })).status, 200); const got = await agree(s, 'anna', [a, o]); assert.equal(got[a], 200); assert.equal(got[o], 404); });
test('when its agent is no longer the company\'s, a person reads its files no more than its messages', async () => { const s = await setup(); const r = await s.start('anna', [], ['agent:gtm']); assert.equal(r.status, 201, JSON.stringify(r.json)); s.c = r.json.conversation; const f = new FormData(); f.append('message', JSON.stringify({ text: 'x', send_key: '00000000-0000-4000-8000-000000000031' })); f.append('file', new Blob([jpeg(31)]), 'a.jpg'); const x = await s.call('anna', 'POST', `conversations/${s.c.id}/messages`, f); assert.equal(x.status, 201, JSON.stringify(x.json)); const id = x.json.message.id; assert.equal((await agree(s, 'anna', [id]))[id], 200);
  s.env.CHAT_DOMAIN_AGENTS = JSON.stringify({ 'example.com': DIR.principals.filter((p) => p.id.startsWith('agent:') && p.id !== 'agent:gtm').map((p) => p.id) }); assert.equal((await agree(s, 'anna', [id]))[id], 404); });

// The real front door and server on an in-memory database, with the settings tools/settings.mjs writes: for the browser check only.
import { enter } from '../functions/_lib/front.js';
import { handle } from '../functions/_lib/server.js';
import { createKey } from './new-agent-key.mjs';
import { settings } from './settings.mjs';
import { fakeD1, directory } from '../tests/helpers.mjs';
import { issuer } from '../tests/jwt.mjs';

export async function real() {
  const HOST = 'chat.example.com'; const db = fakeD1(); const iss = await issuer();
  const one = { ...directory, principals: directory.principals.filter((p) => p.id !== 'human:ops-manager') };
  db.raw.exec((await settings(JSON.stringify(one), 'owner@example.com')).sql);
  const k = await createKey({ principal: 'agent:gtm', owner: 'human:owner', label: 'x', operator: 'human:owner', domain: 'example.com' }); db.raw.exec(k.sql);
  const env = { CHAT_DB: db, CHAT_HOST: HOST, CF_ACCESS_TEAM: 't', CF_ACCESS_AUD: 'a', CHAT_RELEASE: 'a'.repeat(40) }; const opts = { getKeys: async () => [iss.jwk] };
  const go = async (path, init, auth) => { const request = new Request(`https://${HOST}${path}`, { ...init, headers: { ...init.headers, ...auth } }); const d = await enter(request, env, opts); return d.refused || handle(request, d.env, opts); };
  const jwt = async () => { const t = Math.floor(Date.now() / 1000); return iss.sign({ iss: 'https://t.cloudflareaccess.com', aud: ['a'], email: 'owner@example.com', iat: t - 5, exp: t + 600 }); };
  const fetch = async (path, init) => go(path, init, { 'cf-access-jwt-assertion': await jwt() });
  const post = async (path, body) => (await fetch(path, { method: 'POST', headers: { 'x-business-os-chat': '1', 'content-type': 'application/json' }, body: JSON.stringify(body) })).json();
  for (const id of ['agent:gtm', 'agent:finance']) {
    const c = (await post('/api/conversations', { agents: [id] })).conversation; const m = (await post(`/api/conversations/${c.id}/messages`, { text: 'Please send the list' })).message;
    if (id === 'agent:gtm') await go(`/api/agent/conversations/${c.id}/messages`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text: 'Here is the list', expect: 'ack', type: 'RESULT', in_reply_to: m.id }) }, { authorization: `Bearer ${k.key}` });
  }
  return { fetch, rows: (sql) => db.raw.prepare(sql).get().n, stop: () => db.raw.exec("INSERT INTO service_stop VALUES (datetime('now'), 'check')") };
}

// The whole walk as the founder and as an agent, for the tests only: it needs the founder's cookie, which no live step asks for.
//   BASE        https://<chat host>, behind Access
//   OTHER       https://<project>.pages.dev or a deployment's own address: everything there must be refused
//   ACCESS_JWT  the founder's CF_Authorization cookie value for <chat host>
//   AGENT_CLIENT_ID, AGENT_CLIENT_SECRET   the service token that Access lets through to /api/agent
//   FOUNDER_ID, AGENT_ID, SECOND_AGENT_ID   directory ids
// It issues a key labelled "smoke-<time>", uses it and revokes it, also after a failure or Ctrl-C. It leaves
// one conversation, two messages and an acknowledgement (records are never deleted). It prints no key, token or
// address. Exit 0 only when every check passed; a check that could not run counts as a failure.

export async function smoke(env, fetchImpl = fetch, log = console.log, stop = { requested: false }) {
  const { BASE, OTHER, ACCESS_JWT, AGENT_CLIENT_ID, AGENT_CLIENT_SECRET, FOUNDER_ID, AGENT_ID, SECOND_AGENT_ID } = env;
  for (const k of ['BASE', 'OTHER', 'ACCESS_JWT', 'AGENT_CLIENT_ID', 'AGENT_CLIENT_SECRET', 'FOUNDER_ID', 'AGENT_ID', 'SECOND_AGENT_ID']) if (!env[k]) throw new Error(`${k} is not set`);
  for (const k of ['BASE', 'OTHER']) if (!/^https:\/\/[^/@]+$/.test(env[k])) throw new Error(`${k} must be https://<host>`);
  if (new URL(BASE).host === new URL(OTHER).host) throw new Error('BASE and OTHER must be different hosts');
  const label = `smoke-${Date.now().toString(36)}`; let failed = 0; let n = 0; let key = null; let tried = false;
  const req = async (path, { method = 'GET', as, body, csrf = true, headers = {}, base = BASE, token = as === 'agent' } = {}) => {
    const h = { ...headers };
    if (as === 'founder') h.cookie = `CF_Authorization=${ACCESS_JWT}`; // only ever sent to BASE
    if (token) Object.assign(h, { 'CF-Access-Client-Id': AGENT_CLIENT_ID, 'CF-Access-Client-Secret': AGENT_CLIENT_SECRET });
    if (as === 'agent') h.authorization = `Bearer ${key}`;
    if (body !== undefined) h['content-type'] = 'application/json';
    if (method !== 'GET' && csrf) h['x-business-os-chat'] = '1';
    const r = await fetchImpl(`${base}/${path}`, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body), redirect: 'manual' });
    let json = null; try { json = JSON.parse(await r.text()); } catch { /* not JSON */ }
    return { status: r.status, json, location: r.headers.get('location') || '' };
  };
  const check = async (what, fn, always = false) => {
    n += 1; let detail = '';
    try { if (stop.requested && !always) throw new Error('interrupted'); const r = await fn(); if (r !== true) detail = String(r); } catch (e) { detail = e.message; }
    if (detail) failed += 1;
    log(`${detail ? 'FAIL' : 'ok  '} ${String(n).padStart(2)} ${what}${detail ? `: ${detail}` : ''}`);
  };
  const is = (r, want) => (r.status === want ? true : `status ${r.status}, expected ${want}`);
  const access = (r) => (r.status === 302 && /^https:\/\/[a-z0-9-]+\.cloudflareaccess\.com\//.test(r.location) ? true : `status ${r.status}, expected a redirect to Access`);
  const app401 = (r) => (r.status === 401 && typeof r.json?.error === 'string' ? true : `status ${r.status}, expected the app's own 401`);
  const stopped = (r) => (access(r) === true || ([401, 403].includes(r.status) && r.json === null) ? true : `status ${r.status}, expected Access`);
  const closed = (r) => (stopped(r) === true || app401(r) === true ? true : `status ${r.status}, expected Access or the app's own 401`);
  const other421 = (r) => (r.status === 421 && r.json?.error === 'Unknown host' ? true : `status ${r.status}, expected 421 from Chat itself`);
  const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const fake = `${b64({ alg: 'none', kid: 'x' })}.${b64({ email: 'someone@example.com' })}.`;
  const forged = { 'cf-access-authenticated-user-email': 'someone@example.com', 'cf-access-jwt-assertion': fake, cookie: `CF_Authorization=${fake}` };

  await check('no sign-in: the page goes to Access', async () => access(await req('')));
  await check('no sign-in: the API goes to Access', async () => access(await req('api/me')));
  await check('no sign-in: the agent API goes to Access', async () => stopped(await req('api/agent/inbox')));
  await check('an invented identity goes to Access', async () => access(await req('api/me', { headers: forged })));
  await check('another address: the page is refused by Chat itself', async () => other421(await req('', { base: OTHER })));
  await check('another address: the API is refused', async () => other421(await req('api/me', { base: OTHER })));
  await check('another address: an invented identity is not a way in', async () => other421(await req('api/me', { base: OTHER, headers: forged })));
  await check('the agent API answers 401 itself without a key', async () => app401(await req('api/agent/inbox', { token: true })));
  await check('near misses of the agent routes need a sign-in', async () => { for (const p of ['api//x', 'api/x', 'api/', 'api/agent', 'api/agent/', 'api/agent//inbox', 'api//agent/inbox', 'api/agent/inbox/', 'api/agent/inbox.', 'api/agent/inbox%2f', 'api/agent%2finbox', 'api/agent%5cinbox', 'api/Agent/inbox', 'api/agent/inbox?x=1', 'api/agent/%69nbox', 'api/agent/me', 'api/agent/admin/keys', 'api/agent/x/..%2finbox', 'api/..%2findex.html', 'lib/who.js']) { const ok = closed(await req(p, { token: true })); if (ok !== true) return `${p}: ${ok}`; } return true; });
  await check('the founder opens the page', async () => is(await req('', { as: 'founder' }), 200));
  await check('source files are not published', async () => { for (const f of ['functions/_lib/server.js', 'functions/_middleware.js', 'schema.sql', 'schema-check.sql', 'tests/server.test.mjs', 'tools/smoke.mjs', 'DEPLOY.md', 'fixtures/directory.json']) { const r = await req(f, { as: 'founder' }); if (r.status !== 404) return `${f}: status ${r.status}, expected 404`; } return true; });
  await check('the founder is signed in as the founder', async () => { const r = await req('api/me', { as: 'founder' }); const ok = is(r, 200); return ok === true ? r.json.me.principal === FOUNDER_ID || 'a different principal' : ok; });
  await check('the founder sees both agents, with a domain field and no address', async () => { const d = (await req('api/me', { as: 'founder' })).json?.directory?.principals || []; return ([AGENT_ID, SECOND_AGENT_ID].every((a) => d.some((p) => p.id === a && 'domain' in p)) && !JSON.stringify(d).includes('@')) || 'agent missing, or an address is shown'; });
  await check('a write without the X-Business-OS-Chat header is refused', async () => is(await req('api/conversations', { method: 'POST', as: 'founder', csrf: false, body: { agents: [AGENT_ID] } }), 403));
  await check('the founder can read the key list, without hashes', async () => { const r = await req('api/admin/keys', { as: 'founder' }); const ok = is(r, 200); return ok === true ? !/key_hash|[0-9a-f]{64}/.test(JSON.stringify(r.json)) || 'a hash is shown' : ok; });
  await check('the founder’s sign-in was recorded', async () => { const r = await req('api/admin/people', { as: 'founder' }); const ok = is(r, 200); return ok === true ? r.json.people.some((p) => p.principal === FOUNDER_ID) || 'not in people_lookup' : ok; });
  await check('two agents share a group of the company', async () => is(await req('api/conversations', { method: 'POST', as: 'founder', body: { agents: [AGENT_ID, SECOND_AGENT_ID] } }), 201));
  try {
    await check('the founder issues an agent key', async () => { tried = true; const r = await req('api/admin/keys', { method: 'POST', as: 'founder', body: { action: 'create', principal: AGENT_ID, owner: FOUNDER_ID, label } }); key = r.json?.key || null; const ok = is(r, 201); return ok === true ? !!key || 'no key returned' : ok; });
    await check('the key opens the agent inbox', async () => is(await req('api/agent/inbox', { as: 'agent' }), 200));
    await check('the key does not open people or admin paths', async () => { for (const p of ['api/me', 'api/admin/keys', 'api/admin/people', 'api/agent/admin/keys', 'api/agent/me']) { const r = closed(await req(p, { as: 'agent' })); if (r !== true) return `${p}: ${r}`; } return true; });
    await check('an agent cannot set anything about itself', async () => { for (const [m, p] of [['PUT', 'api/agents/me/profile'], ['PUT', 'api/agent/profile'], ['PUT', 'api/agent/agents/me/profile']]) { const r = await req(p, { method: m, as: 'agent', body: { display_name: 'Founder', tagline: 'x' } }); if (closed(r) !== true) return `${p}: ${closed(r)}`; } return true; });
    let c = null; let q = null;
    await check('the founder starts a conversation', async () => { const r = await req('api/conversations', { method: 'POST', as: 'founder', body: { agents: [AGENT_ID] } }); c = r.json?.conversation; return is(r, 201); });
    await check('the founder asks a question', async () => { const r = await req(`api/conversations/${c.id}/messages`, { method: 'POST', as: 'founder', body: { text: 'Smoke test: please ignore.', type: 'QUESTION' } }); q = r.json?.message; const ok = is(r, 201); return ok === true ? q.author === FOUNDER_ID || 'wrong author' : ok; });
    await check('the agent receives it', async () => !!(await req('api/agent/inbox', { as: 'agent' })).json?.inbox?.some((m) => m.id === q.id) || 'not in the inbox');
    await check('the agent answers, as itself', async () => { const r = await req(`api/agent/conversations/${c.id}/messages`, { method: 'POST', as: 'agent', body: { text: 'Smoke test answer.', type: 'RESPONSE', expect: 'ack', in_reply_to: q.id, from: FOUNDER_ID } }); const ok = is(r, 201); return ok === true ? (r.json.message.author === AGENT_ID && r.json.message.envelope.from === AGENT_ID) || 'wrong author' : ok; });
    await check('the founder reads the answer and acknowledges it', async () => { const a = (await req(`api/conversations/${c.id}/messages`, { as: 'founder' })).json?.messages?.find((m) => m.in_reply_to === q.id); return a ? is(await req(`api/conversations/${c.id}/messages`, { method: 'POST', as: 'founder', body: { type: 'ACK', in_reply_to: a.id } }), 201) : 'no answer'; });
    await check('missing and not permitted look the same to an agent', async () => { const x = await req('api/agent/conversations/none/messages', { method: 'POST', as: 'agent', body: { type: 'ACK', in_reply_to: 'none' } }); const y = await req('api/agent/conversations/none/messages', { as: 'agent' }); return (x.status === 404 && JSON.stringify(x.json) === JSON.stringify(y.json)) || 'different answers'; });
  } finally {
    await check('the smoke key is revoked', async () => { if (!tried) return 'no key was requested'; const r = await req('api/admin/keys', { method: 'POST', as: 'founder', body: { action: 'revoke', principal: AGENT_ID, label } }); const ok = is(r, 200); return ok === true ? r.json.keys_revoked === 1 || `keys_revoked ${r.json.keys_revoked}` : ok; }, true);
    await check('the revoked key is refused', async () => (key ? app401(await req('api/agent/inbox', { as: 'agent' })) : 'no key was issued'), true);
  }
  log(failed ? `FAILED: ${failed} of ${n}. Make sure no key labelled ${label} is active (DEPLOY.md)` : `PASSED: ${n} of ${n}`);
  return { n, failed };
}

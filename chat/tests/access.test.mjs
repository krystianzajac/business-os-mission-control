import { test } from 'node:test';
import assert from 'node:assert/strict';
import { verifyAccessJwt, accessKeys, certsUrl } from '../functions/_lib/access.js';
import { issuer } from './jwt.mjs';

const NOW = Date.parse('2026-11-29T10:00:00Z');
const T = NOW / 1000;
const team = 'example-team';
const AUD = 'aud-123';
const good = { iss: `https://${team}.cloudflareaccess.com`, aud: [AUD], email: 'Owner@Example.com', iat: T - 10, exp: T + 600, sub: 'x' };

test('valid token yields the lower-cased email', async () => {
  const { jwk, sign } = await issuer();
  const r = await verifyAccessJwt(await sign(good), { team, aud: AUD, now: NOW, getKeys: async () => [jwk] });
  assert.equal(r.ok, true);
  assert.equal(r.email, 'owner@example.com');
});

test('rejects wrong audience, expired, bad signature, wrong issuer, other algorithms and junk', async () => {
  const { jwk, sign } = await issuer();
  const other = await issuer();
  const opts = { team, aud: AUD, now: NOW, getKeys: async () => [jwk] };
  const cases = {
    'wrong audience': await sign({ ...good, aud: ['other'] }),
    expired: await sign({ ...good, exp: T - 3600 }),
    'not yet valid': await sign({ ...good, nbf: T + 3600 }),
    'wrong issuer': await sign({ ...good, iss: 'https://evil.cloudflareaccess.com' }),
    'no email': await sign({ ...good, email: undefined }),
    'bad signature': (await other.sign(good)),
    'tampered payload': (await sign(good)).replace(/^([^.]+)\.[^.]+/, (m, h) => `${h}.${Buffer.from(JSON.stringify({ ...good, email: 'boss@example.com' })).toString('base64url')}`),
    'alg none': `${Buffer.from(JSON.stringify({ alg: 'none', kid: 'k1' })).toString('base64url')}.${Buffer.from(JSON.stringify(good)).toString('base64url')}.`,
    'hs256': (await sign(good, { alg: 'HS256', kid: 'k1' })),
    junk: 'abc',
  };
  for (const [name, token] of Object.entries(cases)) {
    const r = await verifyAccessJwt(token, opts);
    assert.equal(r.ok, false, name);
  }
  assert.equal((await verifyAccessJwt(await sign(good), { ...opts, aud: '' })).ok, false, 'unconfigured audience');
  assert.equal((await verifyAccessJwt(await sign(good), { ...opts, team: 'evil.com/x' })).ok, false, 'team must be a bare name');
});

test('unknown kid refreshes keys once (rotation)', async () => {
  const { jwk, sign } = await issuer('new');
  let calls = 0;
  const getKeys = async (force) => { calls += 1; return force ? [jwk] : []; };
  assert.equal((await verifyAccessJwt(await sign(good), { team, aud: AUD, now: NOW, getKeys })).ok, true);
  assert.equal(calls, 2);
});

test('certs are fetched from the team domain and cached', async () => {
  const urls = [];
  const f = async (u) => { urls.push(u); return { ok: true, json: async () => ({ keys: [{ kid: 'a' }] }) }; };
  await accessKeys(team, f, false, NOW);
  await accessKeys(team, f, false, NOW + 1000);
  assert.deepEqual(urls, [certsUrl(team)]);
  assert.equal(certsUrl(team), 'https://example-team.cloudflareaccess.com/cdn-cgi/access/certs');
});

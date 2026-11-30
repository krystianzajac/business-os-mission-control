// Cloudflare Access JWT verification (RS256, WebCrypto). Provider-neutral: whichever identity
// provider the business enabled in Access (Google Workspace, Microsoft Entra ID, one-time PIN),
// the Function only verifies Access's own signed token and reads its email claim.

import { asciiLower } from '../../lib/attribution.js';

const te = new TextEncoder();
const b64url = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4)), (c) => c.charCodeAt(0));
const json = (s) => JSON.parse(new TextDecoder().decode(b64url(s)));

export const teamOk = (team) => typeof team === 'string' && /^[a-z0-9][a-z0-9-]{0,62}$/.test(team);
export const certsUrl = (team) => `https://${team}.cloudflareaccess.com/cdn-cgi/access/certs`;

const REFRESH_MS = 60e3;
let cache = { url: '', at: 0, keys: [] };
let forced = { url: '', at: -Infinity };
/**
 * Fetch the team's signing keys, cached for ten minutes. `force` asks for a refresh after a key rotation, at most once a
 * minute: a token can ask for one, so without the limit anybody could make this fetch on every request.
 */
export async function accessKeys(team, fetchImpl = fetch, force = false, now = Date.now()) {
  const url = certsUrl(team);
  const have = cache.url === url;
  if (force && have) {
    if (forced.url === url && now - forced.at < REFRESH_MS && now >= forced.at) return cache.keys;
    forced = { url, at: now }; // before the request, so that failures count too
  } else if (!force && have && now - cache.at < 600e3) return cache.keys;
  const res = await fetchImpl(url);
  if (!res.ok) throw new Error(`certs fetch failed: ${res.status}`);
  const body = await res.json();
  cache = { url, at: now, keys: Array.isArray(body.keys) ? body.keys : [] };
  return cache.keys;
}

/**
 * Verify an Access JWT. getKeys(force) returns JWKs. Returns { ok: true, email, claims } or { ok: false, error }.
 * Checks: RS256 signature by a published key, iss is the team domain, aud contains `aud`, exp and nbf.
 */
export async function verifyAccessJwt(token, { team, aud, getKeys, now = Date.now(), skewSeconds = 60 }) {
  try {
    if (!teamOk(team) || !aud) return { ok: false, error: 'Access is not configured' };
    const parts = String(token || '').split('.');
    if (parts.length !== 3) return { ok: false, error: 'malformed token' };
    const header = json(parts[0]);
    const claims = json(parts[1]);
    if (header.alg !== 'RS256') return { ok: false, error: 'unexpected algorithm' };
    const find = async (force) => (await getKeys(force)).find((k) => k.kid === header.kid);
    const verifies = async (jwk) => crypto.subtle.verify('RSASSA-PKCS1-v1_5', await crypto.subtle.importKey('jwk', { kty: jwk.kty, n: jwk.n, e: jwk.e, alg: 'RS256', ext: true }, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']),
      b64url(parts[2]), te.encode(`${parts[0]}.${parts[1]}`));
    const jwk = await find(false);
    let good = !!jwk && await verifies(jwk);
    if (!good) { // an unknown id, or a key replaced under the same id: one refresh, then the answer stands
      const fresh = await find(true);
      if (!fresh && !jwk) return { ok: false, error: 'unknown signing key' };
      good = !!fresh && (!jwk || fresh.n !== jwk.n || fresh.e !== jwk.e) && await verifies(fresh);
    }
    if (!good) return { ok: false, error: 'bad signature' };
    if (claims.iss !== `https://${team}.cloudflareaccess.com`) return { ok: false, error: 'wrong issuer' };
    const auds = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
    if (!auds.includes(aud)) return { ok: false, error: 'wrong audience' };
    const t = now / 1000;
    if (typeof claims.exp !== 'number' || claims.exp < t - skewSeconds) return { ok: false, error: 'expired' };
    if (claims.nbf !== undefined && typeof claims.nbf !== 'number') return { ok: false, error: 'bad nbf' };
    if (claims.nbf > t + skewSeconds) return { ok: false, error: 'not yet valid' };
    if (typeof claims.email !== 'string' || !claims.email.includes('@')) return { ok: false, error: 'no email in token' };
    return { ok: true, email: asciiLower(claims.email), claims };
  } catch {
    return { ok: false, error: 'invalid token' };
  }
}

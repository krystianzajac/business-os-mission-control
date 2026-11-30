// The site gate. Two ways in, one per host, and nothing is served without one of them:
//   GATE_ACCESS_HOST   Cloudflare Access. Its token is verified here (signature, issuer, audience, expiry); the
//                      email header is never trusted and the password is not accepted.
//   every other host   the site password. An Access token is worth nothing there: it is removed before
//                      anything behind the gate sees it, so a token cannot outlive its session at Access.
// One exception, on password hosts only: exactly the agent routes of Agent Chat, for callers that hold an
// agent key. They are answered by Chat's own handler, called directly. They never reach the site behind the
// gate, because what lies behind it (the static server) reads addresses more loosely than any rule here.
import { agentRoute } from './agent-route.js';

const COOKIE = 'mc_preview';
const CLOSED = { 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex, nofollow' };
const HOST_RE = /^[a-z0-9-]+(\.[a-z0-9-]+)+$/;

async function digest(text) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

function page(message = '') {
  return `<!doctype html><html lang="en-GB"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow"><title>Private preview</title>
<style>body{font:17px/1.6 system-ui,sans-serif;background:#fbfaf7;color:#1d1d1b;display:grid;place-items:center;min-height:100vh;margin:0}
form{box-sizing:border-box;background:#fff;border:1px solid #e6e3dc;border-radius:14px;padding:28px;width:min(360px,90vw)}
input{width:100%;padding:10px;border:1px solid #ccc;border-radius:8px;font:inherit;box-sizing:border-box}
button{margin-top:12px;width:100%;padding:11px;border:0;border-radius:10px;background:#2f5d50;color:#fff;font:600 1rem system-ui}
p.err{color:#a3261f}</style></head><body>
<form method="post"><h1 style="font:600 1.3rem Georgia,serif;margin:0 0 12px">Private preview</h1>
<label for="pw">Password</label><input id="pw" name="password" type="password" autocomplete="current-password" required autofocus>
${message ? `<p class="err" role="alert">${message}</p>` : ''}<button type="submit">Enter</button></form></body></html>`;
}

/** Chat's answer to an agent route. The request is rebuilt: the key, the body, and nothing that names a person. */
async function askChat(handle, request, env) {
  const headers = new Headers();
  for (const h of ['authorization', 'content-type', 'cf-ray']) if (request.headers.get(h)) headers.set(h, request.headers.get(h));
  try {
    const body = request.method === 'POST' ? await request.text() : undefined;
    const res = await handle(new Request(request.url, { method: request.method, headers, body }), env);
    const out = new Response(res.body, res);
    for (const [k, v] of Object.entries(CLOSED)) out.headers.set(k, v);
    return out;
  } catch {
    return new Response('{"error":"Server error"}', { status: 500, headers: { ...CLOSED, 'Content-Type': 'application/json' } });
  }
}

export function makeGate({ handle, verifyAccessJwt, accessKeys }) {
  return async function gate(context) {
    const { request, env } = context;
    const set = (k) => String(env[k] ?? '').trim();
    const secret = env.PREVIEW_PASSWORD; const accessHost = set('GATE_ACCESS_HOST').toLowerCase(); const team = set('CF_ACCESS_TEAM'); const aud = set('CF_ACCESS_AUD');
    // Fail closed: without every setting, in every environment, nothing is served.
    if (!set('PREVIEW_PASSWORD') || !HOST_RE.test(accessHost) || !team || !aud) return new Response('Not configured', { status: 503, headers: CLOSED });
    const host = new URL(request.url).hostname.toLowerCase().replace(/\.+$/, '');

    if (host === accessHost) {
      const v = await verifyAccessJwt(request.headers.get('Cf-Access-Jwt-Assertion'), { team, aud, getKeys: context.getKeys || ((force) => accessKeys(team, fetch, force)) });
      if (!v.ok) return new Response('Sign in through Cloudflare Access', { status: 401, headers: CLOSED });
      const res = await context.next();
      const out = new Response(res.body, res);
      out.headers.set('X-Robots-Tag', 'noindex, nofollow');
      out.headers.set('Cache-Control', 'private, no-store');
      return out;
    }

    if (agentRoute(request.method, request.url)) return askChat(handle, request, env);

    const expected = await digest(`mc:${secret}`);
    const cookies = Object.fromEntries((request.headers.get('Cookie') || '').split(/;\s*/).filter(Boolean).map((c) => c.split('=')));
    if (cookies[COOKIE] === expected) {
      const inner = new Request(request);
      for (const h of [...inner.headers.keys()]) if (h.startsWith('cf-access-')) inner.headers.delete(h);
      const res = await context.next(inner);
      const out = new Response(res.body, res);
      out.headers.set('X-Robots-Tag', 'noindex, nofollow');
      return out;
    }
    const headers = { 'Content-Type': 'text/html; charset=utf-8', ...CLOSED };
    if (request.method === 'POST') {
      let given = ''; try { given = String((await request.formData()).get('password') || ''); } catch { /* not a form */ }
      if (given === secret) {
        // One leading slash, so that "//other.example" is a path here and not another site.
        return new Response(null, { status: 303, headers: { ...CLOSED, Location: new URL(request.url).pathname.replace(/^[/\\]+/, '/'),
          'Set-Cookie': `${COOKIE}=${expected}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=2592000` } });
      }
      return new Response(page('Incorrect password.'), { status: 401, headers });
    }
    return new Response(page(), { status: 401, headers });
  };
}

// Before every request of the project, the page and the API alike.
import { enter } from './_lib/front.js';
import { voiceName } from './_lib/voice.js';
export const onRequest = async (context) => {
  const r = await enter(context.request, context.env); if (r.refused) return r.refused;
  const own = { 'cache-control': 'private, no-store', 'x-robots-tag': 'noindex, nofollow', 'permissions-policy': `microphone=(${voiceName(r.env) ? 'self' : ''}), camera=(), geolocation=(), display-capture=()` };
  try { const res = await context.next(); const out = new Response(res.body, res); for (const [k, v] of Object.entries(own)) out.headers.set(k, v); return out; } catch { return new Response('{"error":"Server error"}', { status: 500, headers: { ...own, 'content-type': 'application/json' } }); }
};

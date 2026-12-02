// The front door of Agent Chat, in its own Pages project: nothing in front of it is trusted, and every request passes here first.
//   1. One host, exactly CHAT_HOST, over https. Every other address of the project (pages.dev, any deployment's own) is refused.
//   2. The database says who may come in (people, administrators, domain) and the lowest version that may serve, so that a
//      change takes effect on every deployment at once, and a setting frozen in an old one can grant nothing.
//   3. People need a verified Access sign-in, not older than a day, of somebody listed. The agent routes (four, and adding and taking back a reaction) need the agent's
//      key, which the router checks. The page and everything else need the sign-in too.
import { humanForEmail, principalById } from '../../lib/attribution.js';
import { accessKeys, verifyAccessJwt } from './access.js';
import { loadDirectory } from './server.js';

/** Raised when an older deployment must not serve any more: set min_version in the database to this number. */
export const VERSION = 1;
const HOST_RE = /^[a-z0-9-]+(\.[a-z0-9-]+)+$/; const DAY = 86400; const SKEW = 60;
const ID = '[A-Za-z0-9-]{1,64}';
const EMOJI_PATH = '(?:[0-9*]|%[0-9A-Fa-f]{2}){1,64}'; // one emoji as encodeURIComponent writes it: a keycap begins with its digit or *, the rest percent-encoded in either case; the server checks it is one emoji
const AGENT = [/^GET \/api\/agent\/(?:inbox|conversations)$/, new RegExp(`^(?:GET|POST) /api/agent/conversations/${ID}/messages$`), new RegExp(`^POST /api/agent/conversations/${ID}/messages/${ID}/reactions$`), new RegExp(`^DELETE /api/agent/conversations/${ID}/messages/${ID}/reactions/${EMOJI_PATH}$`), new RegExp(`^GET /api/agent/files/${ID}/[1-4]$`)];
export const isAgentRoute = (method, url) => { const m = /^https:\/\/[a-z0-9.-]+(\/[^?#]*)$/.exec(String(url)); return !!m && AGENT.some((re) => re.test(`${method} ${m[1]}`)); };

/** The company's agents are those of its directory, whatever their status: who is active is asked where they act. */
const companyAgents = (domain, raw) => JSON.stringify({ [domain]: loadDirectory({ CHAT_DIRECTORY_JSON: raw, CHAT_LISTED_ONLY: '1' }).principals.map((p) => p.id).filter((id) => id.startsWith('agent:')) });

const NAMES = ['admins', 'directory', 'domain', 'min_version'];
const no = (status, error) => ({ refused: new Response(JSON.stringify({ error }), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'private, no-store', 'x-content-type-options': 'nosniff', 'x-robots-tag': 'noindex, nofollow' } }) });

/** Returns { env } with what the database says, or { refused: Response }. opts: { now, fetch, getKeys } for tests. */
export async function enter(request, env, opts = {}) {
  try {
    const host = env.CHAT_HOST; const url = new URL(request.url);
    if (typeof host !== 'string' || !HOST_RE.test(host)) return no(503, 'Not configured');
    if (!/^[0-9a-f]{40}$/.test(env.CHAT_RELEASE)) return no(503, 'Not configured');
    if (url.protocol !== 'https:' || url.host !== host || url.username || url.password) return no(421, 'Unknown host');
    // In one reading: the settings, and the number of their last change. Who may join is written only if it is still that one.
    const { results: all } = await env.CHAT_DB.prepare("SELECT name, value, 0 AS n FROM service UNION ALL SELECT '~', NULL, (SELECT COALESCE(max(id), 0) FROM audit_log WHERE event = 'settings_change') ORDER BY name").all();
    const results = all.filter((r) => r.name !== '~'); const settings = all.find((r) => r.name === '~').n;
    const s = Object.fromEntries(results.map((r) => [r.name, r.value]));
    if (results.map((r) => r.name).join() !== NAMES.join() || !/^[1-9]\d{0,5}$/.test(s.min_version) || Number(s.min_version) > VERSION) return no(503, 'Not configured');
    const own = { CHAT_DB: env.CHAT_DB, CF_ACCESS_TEAM: env.CF_ACCESS_TEAM, CF_ACCESS_AUD: env.CF_ACCESS_AUD, CHAT_DIRECTORY_JSON: s.directory, CHAT_ADMINS: s.admins, CHAT_ALLOWED_DOMAINS: s.domain, CHAT_DOMAIN_AGENTS: companyAgents(s.domain, s.directory), CHAT_LISTED_ONLY: '1', CHAT_SETTINGS: settings, CHAT_RELEASE: env.CHAT_RELEASE, CHAT_VOICE: env.CHAT_VOICE, CHAT_VOICE_MINUTES: env.CHAT_VOICE_MINUTES, CHAT_FILES_MB: env.CHAT_FILES_MB, AI: env.AI };
    if (isAgentRoute(request.method, request.url)) return { env: own };
    const now = opts.now ? opts.now() : Date.now(); const team = String(env.CF_ACCESS_TEAM || '').trim(); const aud = String(env.CF_ACCESS_AUD || '').trim();
    const v = await verifyAccessJwt(request.headers.get('cf-access-jwt-assertion'), { team, aud, now, getKeys: opts.getKeys || ((force) => accessKeys(team, opts.fetch || fetch, force)) });
    if (!v.ok) return no(401, 'Sign in through Cloudflare Access');
    const iat = v.claims.iat; const t = now / 1000; if (typeof iat !== 'number' || !(iat <= t + SKEW) || !(t - iat <= DAY)) return no(401, 'Sign in again');
    const directory = loadDirectory(own); const h = directory.ok ? await humanForEmail(v.email, directory, [s.domain]) : null;
    return h && principalById(directory, h.id) ? { env: own } : no(403, 'Your account is signed in but not allowed to use Agent Chat');
  } catch { return no(503, 'Not configured'); }
}

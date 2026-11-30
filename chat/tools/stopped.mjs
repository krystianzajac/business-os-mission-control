// The refusals of a deployment that is stopped, asked from outside. It only reads, and writes nothing anywhere. See DEPLOY.md, step 5.
//   BASE=https://<host> OTHER=https://<project>.pages.dev AGENT_CLIENT_ID=.. node chat/tools/stopped.mjs
import { createInterface } from 'node:readline';
import { isMain } from './main.mjs';

export const CHECKS = 9;
export async function refusals({ BASE, OTHER, AGENT_CLIENT_ID, AGENT_CLIENT_SECRET }, f = fetch, log = console.log) {
  let n = 0; let ok = 0;
  const req = async (path, { base = BASE, token = false, headers = {} } = {}) => { const r = await f(`${base}/${path}`, { method: 'GET', redirect: 'manual', headers: { ...headers, ...(token ? { 'CF-Access-Client-Id': AGENT_CLIENT_ID, 'CF-Access-Client-Secret': AGENT_CLIENT_SECRET } : {}) } }); let json = null; try { json = JSON.parse(await r.text()); } catch { /* not JSON */ } return { status: r.status, json, location: r.headers.get('location') || '' }; };
  const check = async (what, fn) => { n += 1; let r; try { r = await fn(); } catch (e) { r = e.message; } if (r === true) ok += 1; log(`${r === true ? 'ok  ' : 'FAIL'} ${n} ${what}${r === true ? '' : `: ${r || 'no'}`}`); };
  const access = (r) => (r.status === 302 && /^https:\/\/[a-z0-9-]+\.cloudflareaccess\.com\//.test(r.location)) || ([401, 403].includes(r.status) && r.json === null) || `status ${r.status}, expected Access`;
  const own = (s, error) => (r) => (r.status === s && r.json?.error === error) || `status ${r.status}, expected Chat's own ${s}`; const other = own(421, 'Unknown host'); const closed = (r) => access(r) === true || (r.status === 401 && typeof r.json?.error === 'string') || `status ${r.status}`;
  const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url'); const fake = `${b64({ alg: 'none', kid: 'x' })}.${b64({ email: 'someone@example.com' })}.`; const forged = { 'cf-access-authenticated-user-email': 'someone@example.com', 'cf-access-jwt-assertion': fake, cookie: `CF_Authorization=${fake}` };
  await check('no sign-in: the page goes to Access', async () => access(await req(''))); await check('no sign-in: the API goes to Access', async () => access(await req('api/me'))); await check('no service token: the agent API is closed', async () => access(await req('api/agent/inbox'))); await check('an invented identity is not a way in', async () => access(await req('api/me', { headers: forged })));
  await check('another address: the page', async () => other(await req('', { base: OTHER }))); await check('another address: the API', async () => other(await req('api/me', { base: OTHER }))); await check('another address: an invented identity', async () => other(await req('api/me', { base: OTHER, headers: forged })));
  await check('with the service token the agent API says that it is stopped', async () => own(503, 'Agent Chat is stopped')(await req('api/agent/inbox', { token: true })));
  await check('near misses of the agent routes need a sign-in', async () => { for (const p of ['api//x', 'api/', 'api/agent', 'api/agent/', 'api/agent//inbox', 'api//agent/inbox', 'api/agent/inbox/', 'api/agent/inbox%2f', 'api/agent%2finbox', 'api/agent%5cinbox', 'api/Agent/inbox', 'api/agent/%69nbox', 'api/agent/me', 'api/agent/admin/keys', 'api/agent/x/..%2finbox', 'api/..%2findex.html', 'lib/who.js']) { const r = closed(await req(p, { token: true })); if (r !== true) return `${p}: ${r}`; } return true; });
  log(ok === CHECKS && n === CHECKS ? `PASSED: ${ok} of ${CHECKS}` : `NOT PASSED: ${ok} of ${CHECKS}`); return ok === CHECKS && n === CHECKS;
}
if (isMain(import.meta.url)) {
  const { BASE, OTHER, AGENT_CLIENT_ID } = process.env; const url = (u) => /^https:\/\/[a-z0-9.-]+$/.test(u || ''); if (!url(BASE) || !url(OTHER) || BASE === OTHER || !AGENT_CLIENT_ID) { console.error('BASE, OTHER (https://<host>, not the same) or AGENT_CLIENT_ID is not set'); process.exit(2); }
  const rl = createInterface({ input: process.stdin, output: process.stdin.isTTY ? process.stdout : undefined, terminal: !!process.stdin.isTTY }); rl._writeToOutput = () => {}; process.stdout.write('Client secret of the service token (not shown): '); const secret = (await new Promise((r) => { rl.once('line', r); rl.once('close', () => r('')); })).trim(); rl.close(); console.log(''); if (!secret) { console.error('no secret'); process.exit(2); }
  process.exit((await refusals({ BASE, OTHER, AGENT_CLIENT_ID, AGENT_CLIENT_SECRET: secret })) ? 0 : 1);
}

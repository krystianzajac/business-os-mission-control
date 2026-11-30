// Prints the SQL that says who may use Agent Chat, or why it would lock the founder out. It prints no address when it refuses.
//   node chat/tools/settings.mjs DIRECTORY.json FOUNDER_EMAIL [--retired ID,ID] > settings.sql
// --retired names exactly the entries with status RETIRED: that can't be undone, SUSPENDED can.
// The directory has the founder, the only one with "chat_access": "all" and the only administrator, and any other people of the
// company, each with exactly one address of its domain, which is nobody else's. The domain is the one of the founder's address.
import { readFileSync } from 'node:fs';
import { isMain } from './main.mjs';
import { VERSION } from '../functions/_lib/front.js';
import { loadDirectory } from '../functions/_lib/server.js';
import { requireAdmin } from '../functions/_lib/admin.js';
import { canonicalEmail, humanForEmail, isActive, principalById } from '../lib/attribution.js';

const q = (s) => `'${String(s).replace(/'/g, "''")}'`;
export async function settings(raw, email, { retired = [] } = {}) {
  const problems = []; const no = (bad, t) => { if (bad) problems.push(t); };
  const d = loadDirectory({ CHAT_DIRECTORY_JSON: raw, CHAT_LISTED_ONLY: '1' }); no(!d.ok, 'the directory is refused: nobody could sign in'); no(/\0/.test(raw), 'the directory holds a null character');
  const e = canonicalEmail(email); no(!e, 'the address is not a plain one'); const domain = e ? e.slice(e.lastIndexOf('@') + 1) : '';
  const h = d.ok && e ? await humanForEmail(e, d, [domain]) : null; const p = h && principalById(d, h.id); no(!p, 'the address is not an active person in the directory');
  const people = d.principals.filter((x) => String(x.id).startsWith('human:')); const all = people.flatMap((x) => x.emails || []).map(canonicalEmail);
  no(people.some((x) => (x.emails || []).some((a) => String(a).includes('+'))) || String(email).includes('+'), 'an address has a plus: it would be taken for another person');
  no(new Set(all).size !== all.length, 'an address belongs to two people'); no(people.some((x) => isActive(x) && x.emails?.length !== 1), 'an active person does not have exactly one address');
  no(!!e && people.some((x) => isActive(x) && (x.emails || []).some((a) => !String(canonicalEmail(a)).endsWith(`@${domain}`))), 'an active person is of another company');
  no(d.principals.filter((x) => x.chat_access === 'all').length !== 1 || (!!p && p.chat_access !== 'all'), 'the founder is not the only one with "chat_access": "all"');
  // RETIRED can't be undone, so that each is named by hand too.
  const gone = d.principals.filter((x) => x.status === 'RETIRED').map((x) => x.id);
  no([...retired].sort().join() !== [...gone].sort().join(), `RETIRED is for good: the directory retires ${gone.length}: name exactly those with --retired, from the file`);
  no(!d.principals.some((x) => String(x.id).startsWith('agent:') && isActive(x)), 'the directory has no active agent');
  if (p) try { requireAdmin({ kind: 'human', principal: p.id }, { CHAT_ADMINS: p.id }, d); } catch { problems.push('the founder would not be an administrator: "chat_access": "all" is missing'); }
  if (problems.length) return { problems };
  const rows = [['admins', p.id], ['directory', raw], ['domain', domain], ['min_version', VERSION]];
  // The minimum version is written only when there is none: a trigger lets it go up and never down.
  const who = `INSERT INTO service (name, value) SELECT column1, column2 FROM (VALUES ${rows.map(([n, v]) => `(${q(n)}, ${q(v)})`).join(', ')}) WHERE column1 <> 'min_version' OR NOT EXISTS (SELECT 1 FROM service WHERE name = 'min_version') ON CONFLICT (name) DO UPDATE SET value = excluded.value;\n`;
  return { problems, sql: who };
}
if (isMain(import.meta.url)) {
  const [f, email, ...rest] = process.argv.slice(2); let raw = ''; let retired = [];
  try {
    if (!email) throw new Error('usage');
    const k = rest.indexOf('--retired'); if (k >= 0) { if (rest[k + 1] === undefined) throw new Error('usage'); retired = rest[k + 1].split(',').filter(Boolean); rest.splice(k, 2); }
    if (rest.length) throw new Error('usage'); raw = readFileSync(f, 'utf8');
  } catch { console.error('usage: settings.mjs DIRECTORY.json FOUNDER_EMAIL [--retired ID,ID]'); process.exit(2); }
  const r = await settings(raw, email, { retired });
  if (r.sql) process.stdout.write(r.sql); else { console.error(`NOT READY\n  ${r.problems.join('\n  ')}`); process.exit(1); }
}

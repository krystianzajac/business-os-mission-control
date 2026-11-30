// BOOTSTRAP AND BREAK-GLASS ONLY. Normal key management uses the admin endpoints (/api/admin/keys), where
// the audit actor is the human verified by Cloudflare Access. This tool cannot authenticate anyone: it only
// prints SQL. Its audit rows therefore record actor 'operator_unverified' (actor_kind 'unverified'), with
// the typed --operator kept in the detail as claimed_operator. Never read those rows as an authenticated person.
// Prints the SQL to run with `wrangler d1 execute`; keys are shown once, hashes never listed.
//   node chat/tools/new-agent-key.mjs create --principal agent:gtm --owner human:owner --label scheduler --operator human:owner [--domain example.com] [--db business-os-chat]
//   node chat/tools/new-agent-key.mjs rotate --principal agent:gtm --operator human:owner [--create-if-missing --owner human:owner --label scheduler]
//   node chat/tools/new-agent-key.mjs revoke --principal agent:gtm --operator human:owner [--label scheduler]
//   node chat/tools/new-agent-key.mjs list
// Audit rows are written only when the change happened: each audit INSERT is guarded by changes() or by
// the new key's presence, and comes after the change it records.
import { isMain } from './main.mjs';
import { generateKey, hashKey } from '../functions/_lib/keys.js';
import { PRINCIPAL_RE } from '../lib/envelope.js';
import { isDomain } from '../lib/attribution.js';

const LABEL_RE = /^[A-Za-z0-9][A-Za-z0-9 ._:-]{0,59}$/;
const q = (s) => (s == null ? 'NULL' : `'${s}'`); // inputs are validated to contain no quotes, backslashes or dollar signs
const agent = (p) => { if (!PRINCIPAL_RE.test(p || '') || !p.startsWith('agent:')) throw new Error('--principal must be agent:<id>'); return p; };
const human = (p, flag) => { if (!PRINCIPAL_RE.test(p || '') || !p.startsWith('human:')) throw new Error(`${flag} must be human:<id>`); return p; };
const label = (l) => { if (l != null && !LABEL_RE.test(l)) throw new Error('--label: 1 to 60 letters, digits, spaces or . _ : -'); return l; };
/** The company the agent is in (CHAT_DOMAIN_AGENTS). Without it the key is bound to none, and works only for an agent in none. */
const company = (d) => { if (d != null && !(isDomain(d) && /^[a-z0-9.-]+$/.test(d))) throw new Error('--domain must be a lower-case domain'); return d; };
const operatorOf = (o) => human(o, '--operator');
export const UNVERIFIED_ACTOR = 'operator_unverified';
export const WARNING = 'WARNING: bootstrap and break-glass only. The audit actor is recorded as operator_unverified: --operator is typed text, not an authenticated identity. Use the admin endpoints (/api/admin/keys) for normal key management.';
/** Detail as json_object(...) pairs: SQL values, so the SQL holds no double quotes for the shell. */
const obj = (pairs) => `json_object(${Object.entries(pairs).map(([k, v]) => `${q(k)}, ${v}`).join(', ')})`;
const audit = (at, operator, event, detail, where) =>
  `INSERT INTO audit_log (at, actor, actor_kind, event, detail) SELECT ${q(at)}, ${q(UNVERIFIED_ACTOR)}, 'unverified', ${q(event)}, ${obj({ ...detail, claimed_operator: q(operator) })} WHERE ${where};`;

/** Pure builders: return { key?, sql }. `now` is an ISO string. */
export async function createKey({ principal, owner, label: l, operator, domain, now = new Date().toISOString() }) {
  agent(principal); human(owner, '--owner'); label(l); operatorOf(operator); company(domain);
  if (!l) throw new Error('--label is required');
  const key = generateKey();
  return { key, sql: `INSERT INTO agent_keys (principal, key_hash, created_at, owner, label, domain) VALUES (${q(principal)}, ${q(await hashKey(key))}, ${q(now)}, ${q(owner)}, ${q(l)}, ${q(domain)}); `
    + audit(now, operator, 'key_create', { principal: q(principal), owner: q(owner), label: q(l) }, 'changes() > 0') };
}

/**
 * New key inherits owner and label from the latest active key; every active key of the principal is
 * revoked in the same command. With no active key the command aborts (no key, no audit row) unless
 * createIfMissing, which then needs owner and label.
 */
export async function rotateKey({ principal, operator, createIfMissing = false, owner, label: l, domain, now = new Date().toISOString() }) {
  agent(principal); operatorOf(operator); label(l); company(domain);
  if (createIfMissing) { human(owner, '--owner'); if (!l) throw new Error('--create-if-missing needs --owner and --label'); }
  const key = generateKey(); const h = await hashKey(key);
  const activeKeys = `SELECT 1 FROM agent_keys WHERE principal = ${q(principal)} AND revoked_at IS NULL`;
  const sql = [
    createIfMissing ? null : `INSERT INTO key_tool_guard (refused) SELECT 'rotate' WHERE NOT EXISTS (${activeKeys});`,
    `INSERT INTO agent_keys (principal, key_hash, created_at, owner, label, domain) SELECT principal, ${q(h)}, ${q(now)}, owner, label, ${q(domain)} FROM agent_keys WHERE principal = ${q(principal)} AND revoked_at IS NULL ORDER BY created_at DESC LIMIT 1;`,
    createIfMissing ? `INSERT INTO agent_keys (principal, key_hash, created_at, owner, label, domain) SELECT ${q(principal)}, ${q(h)}, ${q(now)}, ${q(owner)}, ${q(l)}, ${q(domain)} WHERE NOT EXISTS (SELECT 1 FROM agent_keys WHERE key_hash = ${q(h)});` : null,
    `UPDATE agent_keys SET revoked_at = ${q(now)} WHERE principal = ${q(principal)} AND revoked_at IS NULL AND key_hash <> ${q(h)} AND EXISTS (SELECT 1 FROM agent_keys WHERE key_hash = ${q(h)});`,
    'SELECT changes() AS keys_revoked;',
    audit(now, operator, 'key_rotate', { principal: q(principal), revoked: 'changes()', ...(createIfMissing ? { create_if_missing: 'json(\'true\')' } : {}) },
      `EXISTS (SELECT 1 FROM agent_keys WHERE key_hash = ${q(h)} AND revoked_at IS NULL)`),
  ].filter(Boolean).join(' ');
  return { key, sql };
}

/** Revokes matching active keys. `keys_revoked` reports the count; with 0 nothing changed and nothing is audited. */
export function revokeKey({ principal, operator, label: l, now = new Date().toISOString() }) {
  agent(principal); operatorOf(operator); label(l);
  return { sql: `UPDATE agent_keys SET revoked_at = ${q(now)} WHERE principal = ${q(principal)} AND revoked_at IS NULL${l ? ` AND label = ${q(l)}` : ''}; `
    + 'SELECT changes() AS keys_revoked; '
    + audit(now, operator, 'key_revoke', { principal: q(principal), label: q(l || null), revoked: 'changes()' }, 'changes() > 0') };
}

export const listSql = () => 'SELECT principal, domain, owner, label, created_at, last_used_at, revoked_at FROM agent_keys ORDER BY principal, created_at;';

const BOOLEAN = new Set(['create-if-missing']);
export function flags(argv) {
  const o = {};
  for (let i = 0; i < argv.length; i++) {
    const name = argv[i].startsWith('--') ? argv[i].slice(2) : null;
    if (!name) throw new Error(`unexpected argument ${argv[i]}`);
    if (BOOLEAN.has(name)) { o[name] = true; continue; }
    if (argv[i + 1] === undefined || argv[i + 1].startsWith('--')) throw new Error(`--${name} needs a value`);
    o[name] = argv[++i];
  }
  return o;
}

async function main(argv) {
  const [cmd, ...rest] = argv; const f = flags(rest); const db = f.db || 'business-os-chat';
  if (cmd !== 'list') console.error(`${WARNING}\n`);
  const run = (sql) => `npx wrangler d1 execute ${db} --remote --command "${sql}"`;
  if (cmd === 'create' || cmd === 'rotate') {
    const r = await (cmd === 'create' ? createKey(f) : rotateKey({ ...f, createIfMissing: !!f['create-if-missing'] }));
    console.log(`New key for ${f.principal} (shown once, store it in the agent's secret store only after the command below succeeds):\n\n  ${r.key}\n`);
    console.log(`${cmd === 'rotate' ? 'Store its hash and revoke the old keys, in one command (it fails if there is no active key)' : 'Store its hash'}:\n\n  ${run(r.sql)}\n`);
  } else if (cmd === 'revoke') console.log(`Revoke (keys_revoked shows how many; 0 means nothing changed and nothing was audited):\n\n  ${run(revokeKey(f).sql)}\n`);
  else if (cmd === 'list') console.log(`List keys (hashes are never selected):\n\n  ${run(listSql())}\n`);
  else throw new Error('usage: new-agent-key.mjs create|rotate|revoke|list ...');
}

if (isMain(import.meta.url)) {
  main(process.argv.slice(2)).catch((e) => { console.error(e.message); process.exit(2); });
}

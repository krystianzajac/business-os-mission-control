// Agent key administration, behind Cloudflare Access. The caller is the human verified from the Access
// JWT; the audit actor is that principal, never a name taken from the request. Only principals listed in
// CHAT_ADMINS that are also active humans in the directory may call these endpoints.
//   GET  /api/admin/keys                       list keys (hashes are never selected)
//   GET  /api/admin/people                     human ids and the addresses they signed in with
//   POST /api/admin/keys { action: 'create', principal, owner, label }
//   POST /api/admin/keys { action: 'rotate', principal, create_if_missing?, owner?, label? }
//   POST /api/admin/keys { action: 'revoke', principal, label? }
// Each change and its audit row run in one D1 batch, with the same guards as the bootstrap tool.
import { PRINCIPAL_RE } from '../../lib/envelope.js';
import { isActive, principalById } from '../../lib/attribution.js';
import { seesAll } from './scope.js';
import { generateKey, hashKey } from './keys.js';
import { auditStmt, commit } from './audit.js';

export class AdminError extends Error { constructor(status, msg) { super(msg); this.status = status; } }
const LABEL_RE = /^[A-Za-z0-9][A-Za-z0-9 ._:-]{0,59}$/;
const REFUSED = /refused: no active agent key to rotate/;

/** The verified caller may administer keys only when listed in CHAT_ADMINS and an active directory human. */
export function requireAdmin(me, env, directory) {
  const admins = String(env.CHAT_ADMINS || '').split(',').map((s) => s.trim()).filter(Boolean);
  const p = principalById(directory, me.principal);
  // One answer for every reason, so a refusal says nothing about the setting or the directory.
  if (me.kind !== 'human' || !admins.includes(me.principal) || !seesAll(p)) throw new AdminError(403, 'Administrators only');
}

function agentOf(directory, id, mustBeActive) {
  if (typeof id !== 'string' || !PRINCIPAL_RE.test(id) || !id.startsWith('agent:')) throw new AdminError(400, 'principal must be agent:<id>');
  if (mustBeActive && !isActive(principalById(directory, id))) throw new AdminError(400, 'principal must be an active agent in the directory');
  return id;
}
function ownerOf(directory, id) {
  const p = typeof id === 'string' && id.startsWith('human:') ? principalById(directory, id) : null;
  if (!isActive(p)) throw new AdminError(400, 'owner must be an active person in the directory');
  return id;
}
function labelOf(l, required) {
  if (l == null || l === '') { if (required) throw new AdminError(400, 'label is required'); return null; }
  if (typeof l !== 'string' || !LABEL_RE.test(l)) throw new AdminError(400, 'label: 1 to 60 letters, digits, spaces or . _ : -');
  return l;
}

export async function listKeys(db) {
  const { results } = await db.prepare('SELECT principal, domain, owner, label, created_at, last_used_at, revoked_at FROM agent_keys ORDER BY principal, created_at').all();
  return results;
}

/** Who is behind each human id in the audit log (administrators only; personal data). */
export async function listPeople(db) {
  const { results } = await db.prepare('SELECT principal, email, first_seen_at FROM people_lookup ORDER BY principal, email').all();
  return results;
}

/** Run one admin action. Returns { status, body }. The generated key appears only in this response. */
export async function keyAction(db, directory, me, b, at, requestId) {
  const auditRow = (event, detail, opts) => auditStmt(db, { at, actor: me.principal, kind: 'human', event, detail, requestId }, opts);
  // The key is bound to the company its agent is in now; an agent that is in two, or in one not allowed, gets none.
  const companyOf = (id) => { if (me.scope.refused(id)) throw new AdminError(400, 'principal is listed under two domains, or under one that is not allowed'); return me.scope.agentDomain(id); };
  if (b.action === 'create') {
    const principal = agentOf(directory, b.principal, true); const owner = ownerOf(directory, b.owner); const label = labelOf(b.label, true); const domain = companyOf(principal);
    const key = generateKey();
    await commit(db, [
      db.prepare('INSERT INTO agent_keys (principal, key_hash, created_at, owner, label, domain) VALUES (?1, ?2, ?3, ?4, ?5, ?6)').bind(principal, await hashKey(key), at, owner, label, domain),
      auditRow('key_create', { principal, owner, label }, { ifChanged: true }),
    ]);
    return { status: 201, body: { key, principal, owner, label } };
  }
  if (b.action === 'rotate') {
    const principal = agentOf(directory, b.principal, true); const createIfMissing = b.create_if_missing === true; const domain = companyOf(principal);
    const owner = createIfMissing ? ownerOf(directory, b.owner) : null; const label = createIfMissing ? labelOf(b.label, true) : null;
    const key = generateKey(); const h = await hashKey(key);
    const statements = [
      // Refusal guard: with no active key (and no create_if_missing) this aborts the whole batch.
      createIfMissing ? null : db.prepare("INSERT INTO key_tool_guard (refused) SELECT 'rotate' WHERE NOT EXISTS (SELECT 1 FROM agent_keys WHERE principal = ?1 AND revoked_at IS NULL)").bind(principal),
      db.prepare('INSERT INTO agent_keys (principal, key_hash, created_at, owner, label, domain) SELECT principal, ?1, ?2, owner, label, ?4 FROM agent_keys WHERE principal = ?3 AND revoked_at IS NULL ORDER BY created_at DESC LIMIT 1').bind(h, at, principal, domain),
      createIfMissing ? db.prepare('INSERT INTO agent_keys (principal, key_hash, created_at, owner, label, domain) SELECT ?1, ?2, ?3, ?4, ?5, ?6 WHERE NOT EXISTS (SELECT 1 FROM agent_keys WHERE key_hash = ?2)').bind(principal, h, at, owner, label, domain) : null,
      db.prepare('UPDATE agent_keys SET revoked_at = ?1 WHERE principal = ?2 AND revoked_at IS NULL AND key_hash <> ?3 AND EXISTS (SELECT 1 FROM agent_keys WHERE key_hash = ?3)').bind(at, principal, h),
      auditRow('key_rotate', { principal, ...(createIfMissing ? { create_if_missing: true } : {}) },
        { countAs: 'revoked', when: { sql: 'EXISTS (SELECT 1 FROM agent_keys WHERE key_hash = ?7 AND revoked_at IS NULL)', args: [h] } }),
    ].filter(Boolean);
    let out;
    try { out = await commit(db, statements); } catch (e) {
      if (REFUSED.test(String(e && e.message))) throw new AdminError(409, 'No active key to rotate: nothing changed (use create, or create_if_missing with owner and label)');
      throw e;
    }
    const revoked = Number(out[statements.length - 2]?.meta?.changes || 0);
    return { status: 200, body: { key, principal, keys_revoked: revoked } };
  }
  if (b.action === 'revoke') {
    const principal = agentOf(directory, b.principal, false); const label = labelOf(b.label, false);
    const out = await commit(db, [
      db.prepare(`UPDATE agent_keys SET revoked_at = ?1 WHERE principal = ?2 AND revoked_at IS NULL${label ? ' AND label = ?3' : ''}`).bind(at, principal, ...(label ? [label] : [])),
      auditRow('key_revoke', { principal, label }, { ifChanged: true, countAs: 'revoked' }),
    ]);
    return { status: 200, body: { principal, keys_revoked: Number(out[0]?.meta?.changes || 0) } };
  }
  throw new AdminError(400, 'action must be create, rotate or revoke');
}

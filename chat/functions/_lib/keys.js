import { auditStmt, commit } from './audit.js';
// Agent API keys. Only the SHA-256 hash is stored; the key is shown once when issued.
const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');

export async function hashKey(key) {
  return hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(String(key))));
}

export function generateKey() {
  const b = crypto.getRandomValues(new Uint8Array(32));
  return `business_os_ak_${btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')}`;
}

/** Constant-time comparison of two equal-length strings. */
export function timingSafeEqual(a, b) {
  a = String(a); b = String(b);
  let diff = a.length ^ b.length;
  for (let i = 0; i < Math.max(a.length, b.length); i++) diff |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  return diff === 0;
}

const THROTTLE_MS = 60e3;

/**
 * The principal for a bearer key, or null when unknown or revoked. With `use` ({ now, requestId }) a
 * successful check also stamps last_used_at and writes one audit row, at most once a minute per key.
 */
export async function agentForKey(db, key, use = null, domainOf = null) {
  if (typeof key !== 'string' || !/^business_os_ak_[A-Za-z0-9_-]{20,100}$/.test(key)) return null;
  const h = await hashKey(key);
  const row = await db.prepare('SELECT principal, key_hash, label, domain FROM agent_keys WHERE key_hash = ?1 AND revoked_at IS NULL').bind(h).first();
  if (!row || !timingSafeEqual(row.key_hash, h)) return null;
  // A key belongs to the company its agent was in when it was issued. Moved since: unknown, and no trace of use.
  if (domainOf && (row.domain ?? null) !== (domainOf(row.principal) ?? null)) return null;
  if (use) {
    const at = new Date(use.now).toISOString();
    // One transaction: the audit row is written only when the stamp changed a row, and never without it.
    await commit(db, [
      db.prepare('UPDATE agent_keys SET last_used_at = ?1 WHERE key_hash = ?2 AND (last_used_at IS NULL OR last_used_at <= ?3)')
        .bind(at, h, new Date(use.now - THROTTLE_MS).toISOString()),
      auditStmt(db, { at, actor: row.principal, kind: 'agent', event: 'agent_key_use', detail: { label: row.label || null }, requestId: use.requestId }, { ifChanged: true }),
    ]);
  }
  return row.principal;
}

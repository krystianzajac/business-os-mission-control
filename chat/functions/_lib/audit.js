// Append-only audit log. This module only ever INSERTs; no route updates or deletes audit rows.
// Every audited change commits together with its audit row: callers pass the business statements and
// the audit statement to commit(), which runs them in one D1 batch (one transaction, all or nothing).
import { HttpError } from './http.js';
import { canonicalEmail } from '../../lib/attribution.js';

const INSERT = 'INSERT INTO audit_log (at, actor, actor_kind, event, detail, request_id)';

/**
 * The audit insert as a prepared statement, to run in the same batch as the change it records.
 * ifChanged: insert only when the previous statement changed rows. countAs: detail field set to that
 * statement's changes(). when: { sql, args } extra condition, its parameters numbered from ?7.
 */
export function auditStmt(db, { at, actor, kind, event, detail = {}, requestId = null }, { ifChanged = false, countAs = null, when = null } = {}) {
  if (countAs !== null && !/^[a-z_]+$/.test(countAs)) throw new Error('countAs must be a plain field name');
  const d = countAs ? `json_set(?5, '$.${countAs}', changes())` : '?5';
  const cond = [ifChanged && 'changes() > 0', when && when.sql].filter(Boolean).join(' AND ');
  return db.prepare(cond ? `${INSERT} SELECT ?1, ?2, ?3, ?4, ${d}, ?6 WHERE ${cond}` : `${INSERT} VALUES (?1, ?2, ?3, ?4, ${d}, ?6)`)
    .bind(at, actor, kind, event, JSON.stringify(detail), requestId, ...((when && when.args) || []));
}

/** Agent Chat was stopped while a request was on its way. */
export class Stopped extends Error { constructor() { super('Agent Chat is stopped'); } }
/**
 * Business statements plus their audit statement, committed atomically. Rejects (and rolls back) on any failure. The stop is
 * checked in the same transaction, first: whatever was let in before it, nothing is written after it.
 */
export async function commit(db, statements) {
  try { return (await db.batch([db.prepare("INSERT INTO stop_guard (refused) SELECT 'stopped' WHERE EXISTS (SELECT 1 FROM chat_stopped)"), ...statements])).slice(1); }
  catch (e) { if (/Agent Chat is stopped/.test(String(e && e.message))) throw new Stopped(); throw e; }
}

/**
 * One row per Access token: the first verified request. In the same batch, the address behind the actor
 * goes to people_lookup, so an administrator can resolve a member's opaque id. Audit rows hold no address.
 * The token is identified by jti, else iat, else a hash.
 */
export async function auditSignIn(db, { at, actor, email, tokenId, requestId = null, release = null, also = [] }) {
  await commit(db, [...also, db.prepare(`INSERT INTO audit_log (at, actor, actor_kind, event, detail, request_id)
    SELECT ?1, ?2, 'human', 'sign_in', ?3, ?4
    WHERE NOT EXISTS (SELECT 1 FROM audit_log WHERE actor = ?2 AND event = 'sign_in' AND json_extract(detail, '$.token') = ?5)`)
    .bind(at, actor, JSON.stringify({ token: tokenId, ...(release ? { release } : {}) }), requestId, tokenId),
  db.prepare('INSERT OR IGNORE INTO people_lookup (principal, email, first_seen_at) SELECT ?1, ?2, ?3 WHERE NOT EXISTS (SELECT 1 FROM people_lookup WHERE principal = ?1 AND email = ?2)').bind(actor, email, at)]);
}

/**
 * An id has one address, for good, and an address somebody signed in with is one id's, for good. Returns null (refused), or what the
 * sign-in has to write and to hold to in its own transaction: first of all that the id is not retired.
 */
export async function samePerson(db, principal, email) {
  const address = await addressOf(email); if (!address || await isRetired(db, principal)) return null;
  const own = await db.prepare('SELECT address FROM addresses WHERE principal = ?1').bind(principal).first();
  const used = await db.prepare('SELECT principal FROM used_addresses WHERE address = ?1').bind(address).first();
  if ((own && own.address !== address) || (used && used.principal !== principal)) return null;
  return [db.prepare('INSERT INTO retired_guard (refused) SELECT 1 WHERE EXISTS (SELECT 1 FROM retired WHERE principal = ?1)').bind(principal),
    ...(used ? [] : [db.prepare("INSERT INTO used_addresses (address, principal, at) VALUES (?1, ?2, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))").bind(address, principal)]),
    ...(own ? [] : [db.prepare("INSERT INTO addresses (principal, address, at) VALUES (?1, ?2, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))").bind(principal, address)])];
}
export const isRetired = async (db, principal) => !!(await db.prepare('SELECT 1 AS yes FROM retired WHERE principal = ?1').bind(principal).first());
/** An address as the database keeps it: enough to know it again, not the address. */
async function addressOf(email) {
  const e = canonicalEmail(email); if (!e) return null;
  return [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(e)))].map((b) => b.toString(16).padStart(2, '0')).join('');
}
/** Somebody is started with or added: the id gets the address the directory has. The database refuses another one, and one that is another id's. */
export async function holdAddress(db, principal, email, at) {
  if (!principal.startsWith('human:')) return [];
  const address = await addressOf(email); if (!address) throw new HttpError(409, 'They have no address in the directory');
  return [db.prepare('INSERT INTO addresses (principal, address, at) SELECT ?1, ?2, ?3 WHERE NOT EXISTS (SELECT 1 FROM addresses WHERE principal = ?1 AND address = ?2)').bind(principal, address, at)];
}
/** Refuses in the same transaction when the people settings are others than those the request was decided by, put back included. */
export const guardSettings = (db, me) => (me.settings === undefined ? [] : [db.prepare("INSERT INTO room_guard (refused) SELECT 1 WHERE (SELECT COALESCE(max(id), 0) FROM audit_log WHERE event = 'settings_change') IS NOT ?1").bind(me.settings)]);
export const settingsNow = (db) => db.prepare("SELECT COALESCE(max(id), 0) AS n FROM audit_log WHERE event = 'settings_change'").first();

export async function tokenId(claims, token) {
  if (claims?.jti) return `jti:${String(claims.jti).slice(0, 80)}`;
  if (typeof claims?.iat === 'number') return `iat:${claims.iat}`;
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(String(token)));
  return `sha256:${[...new Uint8Array(d)].slice(0, 12).map((b) => b.toString(16).padStart(2, '0')).join('')}`;
}

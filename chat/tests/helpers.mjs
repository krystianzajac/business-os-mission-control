// Test helpers: the real connect schema (read-only, sibling repository) and a D1 fake on node:sqlite.
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

/**
 * The connect schema directory (with its ajv node_modules): CONNECT_SCHEMA_DIR, else the first
 * `business-os-connect/schema/v0.1` found beside this repository or any parent directory, so a git
 * worktree under a staging folder still finds the sibling checkout.
 */
function findConnect() {
  const ok = (d) => existsSync(join(d, 'node_modules/ajv/dist/2020.js')) && existsSync(join(d, 'schemas/envelope.schema.json'));
  if (process.env.CONNECT_SCHEMA_DIR) return process.env.CONNECT_SCHEMA_DIR;
  for (let d = dirname(dirname(dirname(fileURLToPath(import.meta.url)))); ; d = dirname(d)) {
    const c = join(dirname(d), 'business-os-connect/schema/v0.1');
    if (ok(c)) return c;
    if (dirname(d) === d) return null;
  }
}
export const CONNECT_DIR = findConnect();
export const haveConnect = !!CONNECT_DIR && existsSync(join(CONNECT_DIR, 'node_modules/ajv/dist/2020.js'));
export const STRICT = process.env.CHAT_STRICT === '1';
const MISSING = 'connect schema with ajv not found: set CONNECT_SCHEMA_DIR to business-os-connect/schema/v0.1 and run npm install there';
/** Skip reason for schema-conformance tests; under CHAT_STRICT=1 they run and fail instead of skipping. */
export const connectSkip = !haveConnect && !STRICT && `${MISSING} (CHAT_STRICT=1 makes this a failure)`;
export function requireConnect() { if (!haveConnect) throw new Error(`CHAT_STRICT=1: ${MISSING}`); }

/** ajv validator compiled from the real envelope schema, or null when the schema repo is absent. */
export function realEnvelopeCheck() {
  if (!haveConnect) return null;
  const require = createRequire(join(CONNECT_DIR, 'package.json'));
  const Ajv2020 = require('ajv/dist/2020.js'); const addFormats = require('ajv-formats');
  const ajv = new (Ajv2020.default || Ajv2020)({ allErrors: true, strict: true, strictRequired: false });
  (addFormats.default || addFormats)(ajv);
  const load = (f) => JSON.parse(readFileSync(join(CONNECT_DIR, 'schemas', f), 'utf8'));
  ajv.addSchema(load('vocabulary.schema.json'));
  return ajv.compile(load('envelope.schema.json'));
}

/**
 * Minimal D1 interface (prepare/bind/all/first/run/batch) over node:sqlite with chat/schema.sql applied.
 * batch() runs its statements in one transaction and rolls back on any failure, as D1 does.
 */
export function fakeD1() {
  const db = new DatabaseSync(':memory:');
  db.exec(readFileSync(new URL('../schema.sql', import.meta.url), 'utf8'));
  const plain = (r) => (r ? { ...r } : null);
  return {
    raw: db,
    prepare(sql) {
      const st = db.prepare(sql); let args = [];
      const q = {
        bind(...a) { args = a; return q; },
        async all() { return { results: st.all(...args).map(plain) }; },
        async first() { return plain(st.get(...args)); },
        async run() { return q.runSync(); },
        runSync() { const r = st.run(...args); return { meta: { changes: Number(r.changes) } }; },
      };
      return q;
    },
    async batch(statements) {
      db.exec('BEGIN');
      try { const out = statements.map((s) => s.runSync()); db.exec('COMMIT'); return out; }
      catch (e) { db.exec('ROLLBACK'); throw e; }
    },
  };
}

export const directory = JSON.parse(readFileSync(new URL('../fixtures/directory.json', import.meta.url), 'utf8'));

/** What a rotation after a move does: the keys now belong to the company their agent is in. First, unrebound, they must be refused. */
export async function rebind(s, ...names) {
  const { scopeFor } = await import('../functions/_lib/scope.js'); const { loadDirectory } = await import('../functions/_lib/server.js');
  const of = scopeFor(s.env, loadDirectory(s.env)).agentDomain;
  for (const n of names) s.db.raw.prepare('UPDATE agent_keys SET domain = ? WHERE principal = ?').run(of(`agent:${n}`), `agent:${n}`);
}
export const refusedUntilRebound = async (assert, s, ...names) => {
  for (const n of names) assert.equal((await s.call('GET', 'agent/inbox', { key: n })).status, 401, `${n}: a key issued elsewhere`);
  await rebind(s, ...names);
};

/** What nothing in the product does: the members of a conversation become these, as if the rows had been written by hand. */
export function setMembers(db, id, list) {
  const now = db.prepare('SELECT principal FROM room WHERE conversation_id = ?').all(id).map((r) => r.principal); const put = (p, act) => db.prepare("INSERT INTO members (conversation_id, principal, act, by, since, at) VALUES (?, ?, ?, 'test', 0, 'now')").run(id, p, act);
  for (const p of now) if (!list.includes(p)) put(p, 'remove'); for (const p of list) if (!now.includes(p)) put(p, 'add');
}
export const membersOf = (db, id) => db.prepare('SELECT principal FROM room WHERE conversation_id = ? ORDER BY member').all(id).map((r) => r.principal);

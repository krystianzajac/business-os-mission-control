// A database in use is upgraded in place, never made anew. tools/upgrade.mjs writes upgrade.sql and
// upgrade-check.sql from the previous release's schema (tests/fixtures/schema-previous.sql) and this schema.sql, part by part (files,
// reactions), so that each part may be deployed before the other.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { settings } from '../tools/settings.mjs';
import { upgrade } from '../tools/upgrade.mjs';
import { directory } from './helpers.mjs';

const read = (f) => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
const PREV = readFileSync(new URL('./fixtures/schema-previous.sql', import.meta.url), 'utf8');
const rows = (q) => q.all().map((x) => ({ ...x }));
const run = (d, f) => rows(d.prepare(read(f)));
const dump = (d) => JSON.stringify(rows(d.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT GLOB 'sqlite_*' ORDER BY name")).map(({ name }) => [name, rows(d.prepare(`SELECT * FROM "${name}" ORDER BY rowid`))]));
const ONE = { ...directory, principals: directory.principals.filter((p) => p.id !== 'human:ops-manager') };
const PARTS = read('upgrade.sql').split(/^-- group: /m).slice(1).map((x) => [x.slice(0, x.indexOf('\n')), x.slice(x.indexOf('\n') + 1)]);

/** A synthetic migration case: a database of the previous release with settings, one conversation, three messages (one an acknowledgement),
 *  their audit trail and an agent key. */
async function previous() {
  const d = new DatabaseSync(':memory:'); d.exec('PRAGMA foreign_keys = ON'); d.exec(PREV); d.exec((await settings(JSON.stringify(ONE), 'owner@example.com')).sql);
  d.exec(`INSERT INTO agent_keys (principal, key_hash, created_at, owner, label, domain) VALUES ('agent:gtm', '${'b'.repeat(64)}', '2026-12-01T08:59:00Z', 'human:owner', 'gtm', 'example.com');
    INSERT INTO conversations (id, title, kind, created_by, created_at) VALUES ('c1', 'Chat: GTM', 'pair', 'human:owner', '2026-12-01T09:00:00Z');
    INSERT INTO members (conversation_id, principal, act, by, since, at) VALUES ('c1', 'human:owner', 'start', 'human:owner', 0, '2026-12-01T09:00:00Z'), ('c1', 'agent:gtm', 'start', 'human:owner', 0, '2026-12-01T09:00:00Z');
    INSERT INTO messages (id, conversation_id, kind, author, body, envelope, created_at) VALUES ('MC-1', 'c1', 'message', 'human:owner', 'Hello', '{"type":"STATUS","to":["agent:gtm"]}', '2026-12-01T09:02:00Z'), ('ANS-1', 'c1', 'message', 'agent:gtm', 'Here it is', '{"type":"RESULT","to":["human:owner"]}', '2026-12-01T09:03:00Z');
    INSERT INTO messages (id, conversation_id, kind, author, body, envelope, in_reply_to, created_at) VALUES ('ACK-1', 'c1', 'message', 'agent:gtm', '', '{"type":"ACK","to":["human:owner"]}', 'MC-1', '2026-12-01T09:05:00Z');
    INSERT INTO audit_log (at, actor, actor_kind, event, detail) VALUES ('2026-12-01T09:00:00Z', 'human:owner', 'human', 'conversation_create', '{"conversation":"c1"}'), ('2026-12-01T09:02:00Z', 'human:owner', 'human', 'message_post', '{"message":"MC-1"}'), ('2026-12-01T09:03:00Z', 'agent:gtm', 'agent', 'message_post', '{"message":"ANS-1"}'), ('2026-12-01T09:05:00Z', 'agent:gtm', 'agent', 'message_post', '{"message":"ACK-1","type":"ACK"}')`);
  assert.deepEqual(['conversations', 'messages', 'agent_keys'].map((x) => d.prepare(`SELECT count(*) AS n FROM ${x}`).get().n), [1, 3, 1]);
  return d;
}

test('upgrade.sql and upgrade-check.sql are what tools/upgrade.mjs writes from the previous schema and this one', () => {
  const r = upgrade(); assert.equal(read('upgrade.sql'), r.upgrade); assert.equal(read('upgrade-check.sql'), r.check); assert.ok(PARTS.length >= 1);
  assert.ok(!/\b(INSERT|UPDATE|DELETE FROM|ALTER|REPLACE INTO)\b/.test(read('upgrade.sql').replace(/\/\*[\s\S]*?\*\//g, '').replace(/CREATE TRIGGER[\s\S]*?END;/g, '')), 'it creates and makes triggers again, nothing else');
});
test('the tool stops at what a script must not do: a table changed, an object taken away, an object in no part', () => {
  const now = read('schema.sql');
  for (const [why, s] of [['a changed table', now.replace('CREATE TABLE tries (', 'CREATE TABLE tries (\n  extra TEXT,')], ['an object taken away', now.replace(/^CREATE TRIGGER messages_no_update [^\n]*\n/m, '')], ['an object in no part', `${now}\nCREATE TABLE likes (x);`]]) assert.throws(() => upgrade(PREV, s), undefined, why);
});
test('in place, on a database of the previous release with rows: the check passes before and after, schema-check after, every row stays, and again changes nothing', async () => {
  const d = await previous(); const before = dump(d);
  assert.deepEqual(run(d, 'upgrade-check.sql'), [], 'before'); assert.ok(run(d, 'schema-check.sql').length > 0, 'before: this release’s own check sees what is missing'); assert.equal(dump(d), before, 'the checks only read');
  d.exec(read('upgrade.sql')); assert.deepEqual(run(d, 'upgrade-check.sql'), [], 'after'); assert.deepEqual(run(d, 'schema-check.sql'), [], 'after: exactly this release');
  const after = new Map(JSON.parse(dump(d))); for (const [n, r] of JSON.parse(before)) assert.deepEqual(after.get(n), r, `every row of ${n}`);
  d.exec(read('upgrade.sql')); assert.deepEqual(run(d, 'schema-check.sql'), [], 'run twice: the same');
});
for (const [part] of PARTS) test(`the part "${part}" alone leaves a database the check takes, so it may be deployed first; the rest after it brings this release`, async () => {
  const d = await previous(); d.exec(PARTS.find(([p]) => p === part)[1]); assert.deepEqual(run(d, 'upgrade-check.sql'), [], 'after the part alone'); d.exec(read('upgrade.sql')); assert.deepEqual(run(d, 'schema-check.sql'), []);
});
test('upgrade-check.sql refuses what is neither: half a part, an object of the previous release changed, one object more', async () => {
  const half = PARTS[0][1].split(';\n').slice(0, 1).join(';\n');
  for (const [why, f] of [['half a part', (d) => d.exec(`${half};`)], ['a changed object', (d) => d.exec("DROP TRIGGER messages_no_update; CREATE TRIGGER messages_no_update BEFORE UPDATE ON messages WHEN 0 BEGIN SELECT 1; END")], ['one object more', (d) => d.exec('CREATE TABLE likes (x)')]]) { const d = await previous(); f(d); assert.notDeepEqual(run(d, 'upgrade-check.sql'), [], why); }
});
test('after the upgrade the rules of the new parts hold on the old rows', async () => {
  const d = await previous(); d.exec(read('upgrade.sql'));
  if (PARTS.some(([p]) => p === 'reactions')) { d.prepare("INSERT INTO reactions (message_id, who, emoji, room, created_at) VALUES ('MC-1', 'agent:gtm', '👍', (SELECT max(id) FROM members WHERE conversation_id = 'c1'), 'now')").run(); assert.throws(() => d.prepare("INSERT INTO reactions (message_id, who, emoji, room, created_at) VALUES ('ACK-1', 'agent:gtm', '👍', (SELECT max(id) FROM members WHERE conversation_id = 'c1'), 'now')").run(), undefined, 'not on an acknowledgement'); }
  if (PARTS.some(([p]) => p === 'files')) assert.throws(() => d.exec("INSERT INTO files (message_id, n, media_type, bytes, sha256, name, width, height, created_at) VALUES ('MC-1', 1, 'image/png', 1, '" + 'a'.repeat(64) + "', 'x.png', 1, 1, 'now')"), undefined, 'not to a message that is there');
});

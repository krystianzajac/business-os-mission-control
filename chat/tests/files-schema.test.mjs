// Files in a message: what the database itself holds, whatever a route does. Photos, screenshots and PDFs from a person,
// up to four, each row before its bytes, the bytes before the message, all in one transaction; kept as they came; erased only as a whole.
import test from 'node:test';
import assert from 'node:assert/strict';
import { fakeD1 } from './helpers.mjs';

const H = 'a'.repeat(64);
const db = () => { const { raw } = fakeD1(); raw.exec("PRAGMA foreign_keys = ON; PRAGMA recursive_triggers = OFF; INSERT INTO conversations (id, title, kind, created_by, created_at) VALUES ('c', '', 'group', 'human:owner', 'now')"); return raw; };
const count = (raw, t) => raw.prepare(`SELECT count(*) AS n FROM ${t}`).get().n;
const q = (s) => (s === null ? 'NULL' : s?.sql ? s.sql : typeof s === 'number' ? String(s) : `'${String(s).replace(/'/g, "''")}'`);
const IMG = { type: 'image/jpeg', bytes: 3, data: "x'000102'", w: 640, h: 480, name: 'photo.jpg', sha: H };
const PDF = { type: 'application/pdf', bytes: 2, data: "x'0001'", w: null, h: null, name: 'plan.pdf', sha: H };
const row = (id, n, f) => `INSERT INTO files (message_id, n, media_type, bytes, sha256, name, width, height, created_at) VALUES (${q(id)}, ${q(n)}, ${q(f.type)}, ${q(f.bytes)}, ${q(f.sha)}, ${q(f.name)}, ${q(f.w)}, ${q(f.h)}, 'now')`;
const data = (id, n, f) => `INSERT INTO file_bytes (message_id, n, data) VALUES (${q(id)}, ${q(n)}, ${f.data})`;
const msg = (id, { author = 'human:anna', body = '', kind = 'message' } = {}) => `INSERT INTO messages (id, conversation_id, kind, author, body, envelope, created_at) VALUES (${q(id)}, 'c', ${q(kind)}, ${q(author)}, ${q(body)}, '{"type":"STATUS"}', 'now')`;
/** One message with its files, in one transaction, in the order given: r = rows, b = bytes, m = message. */
const put = (raw, id, files = [IMG], { order = ['r', 'b', 'm'], ...m } = {}) => { raw.exec('BEGIN'); try { for (const k of order) { if (k === 'm') raw.exec(msg(id, m)); else files.forEach((f, i) => raw.exec((k === 'r' ? row : data)(id, f.n ?? i + 1, f))); } raw.exec('COMMIT'); } catch (e) { raw.exec('ROLLBACK'); throw e; } };
const refused = (raw, f, why) => { const before = ['messages', 'files', 'file_bytes'].map((t) => count(raw, t)); assert.throws(f, undefined, why); assert.deepEqual(['messages', 'files', 'file_bytes'].map((t) => count(raw, t)), before, `${why}: nothing of it is kept`); };

test('files: a photo with no words, and four files with words, a PDF among them, are taken', () => {
  const raw = db(); put(raw, 'a'); put(raw, 'b', [IMG, PDF, { ...IMG, type: 'image/png' }, { ...IMG, type: 'image/webp' }], { body: 'Here' });
  assert.deepEqual([count(raw, 'messages'), count(raw, 'files'), count(raw, 'file_bytes')], [2, 5, 5]);
  assert.deepEqual(raw.prepare("SELECT n, width, height FROM files WHERE message_id = 'b' ORDER BY n").all().map((x) => [x.n, x.width, x.height]), [[1, 640, 480], [2, null, null], [3, 640, 480], [4, 640, 480]]);
});
for (const [why, f] of [
  ['a fifth file', [IMG, IMG, IMG, IMG, IMG]], ['a file numbered 0', [{ ...IMG, n: 0 }]], ['a second file without a first', [{ ...IMG, n: 2 }]], ['a number that is not whole', [{ ...IMG, n: 1.5 }]],
  ['a GIF', [{ ...IMG, type: 'image/gif' }]], ['an SVG', [{ ...IMG, type: 'image/svg+xml' }]], ['a web page', [{ ...IMG, type: 'text/html' }]], ['no type', [{ ...IMG, type: null }]],
  ['no bytes', [{ ...IMG, bytes: 0, data: "x''" }]], ['more than 1.5 MB', [{ ...IMG, bytes: 1500001, data: 'zeroblob(1500001)' }]], ['a size that is not whole', [{ ...IMG, bytes: 2.5 }]],
  ['a hash that is not one', [{ ...IMG, sha: 'h' }]], ['a hash in capitals', [{ ...IMG, sha: 'A'.repeat(64) }]], ['a hash with another letter', [{ ...IMG, sha: `${'a'.repeat(63)}g` }]],
  ['no name', [{ ...IMG, name: null }]], ['an empty name', [{ ...IMG, name: '' }]], ['a name of 201 letters', [{ ...IMG, name: 'x'.repeat(201) }]], ['a name that is bytes', [{ ...IMG, name: { sql: "x'41'" } }]],
  ['an image without its size', [{ ...IMG, w: null, h: null }]], ['an image with one side', [{ ...IMG, h: null }]], ['an image 0 wide', [{ ...IMG, w: 0 }]], ['a PDF with a size', [{ ...PDF, w: 10, h: 10 }]],
  ['bytes of another length than the row says', [{ ...IMG, bytes: 4 }]], ['words as bytes, as long as the row says', [{ ...IMG, data: "'abc'" }]], ['words with a NUL, as long up to it', [{ ...IMG, bytes: 1, data: "CAST(x'610062' AS TEXT)" }]],
]) test(`files: refused: ${why}`, () => { const raw = db(); refused(raw, () => put(raw, 'm', f), why); });
for (const [why, o] of [
  ['the message before its bytes', { order: ['r', 'm', 'b'] }], ['the message before its rows', { order: ['m', 'r', 'b'] }], ['rows and a message, no bytes', { order: ['r', 'm'] }], ['bytes without their row', { order: ['b', 'm'], body: 'words' }],
  ['rows and bytes, and never a message', { order: ['r', 'b'] }], ['files from an agent', { author: 'agent:gtm' }], ['files on a line of the room', { kind: 'system' }],
]) test(`files: refused: ${why}`, () => { const raw = db(); refused(raw, () => put(raw, 'm', [IMG], o), why); });
test('files: a message without words, files or a voice is still refused', () => { const raw = db(); refused(raw, () => raw.exec(msg('m')), 'empty'); });
test('files: nothing is added to a message that is there, and nothing that is there changes, is replaced or goes, but the bytes for an erasure', () => {
  const raw = db(); put(raw, 'a', [IMG, PDF]); raw.exec(msg('w', { body: 'words' }));
  for (const [why, s] of [
    ['a file for a message that is there', row('w', 1, IMG)], ['a third file afterwards', row('a', 3, IMG)], ['bytes for a message that is there', `${row('x', 1, IMG)}; ${data('w', 1, IMG)}`],
    ['a row replaced', `INSERT OR REPLACE INTO files (message_id, n, media_type, bytes, sha256, name, width, height, created_at) VALUES ('a', 1, 'image/png', 3, '${H}', 'other.png', 1, 1, 'now')`],
    ['bytes replaced', "INSERT OR REPLACE INTO file_bytes (message_id, n, data) VALUES ('a', 1, x'090909')"], ['a row changed', "UPDATE files SET name = 'other.jpg'"], ['bytes changed', "UPDATE file_bytes SET data = x'090909'"],
    ['a row taken away', "DELETE FROM files WHERE message_id = 'a'"],
    ['a row put under another row’s hidden number', `INSERT OR REPLACE INTO files (rowid, message_id, n, media_type, bytes, sha256, name, width, height, created_at) SELECT rowid, 'x', 1, 'image/png', 3, '${H}', 'x.png', 1, 1, 'now' FROM files LIMIT 1`],
    ['bytes put under another’s hidden number', "INSERT OR REPLACE INTO file_bytes (rowid, message_id, n, data) SELECT rowid, 'a', 2, x'0001' FROM file_bytes WHERE n = 1"],
  ]) { raw.exec('SAVEPOINT s'); const was = JSON.stringify([raw.prepare('SELECT * FROM files ORDER BY message_id, n').all(), raw.prepare('SELECT message_id, n, hex(data) AS d FROM file_bytes ORDER BY message_id, n').all()]); assert.throws(() => raw.exec(s), undefined, why); raw.exec('ROLLBACK TO s; RELEASE s'); assert.equal(JSON.stringify([raw.prepare('SELECT * FROM files ORDER BY message_id, n').all(), raw.prepare('SELECT message_id, n, hex(data) AS d FROM file_bytes ORDER BY message_id, n').all()]), was, why); }
});
test('files: an erasure takes all the bytes of a message, after them, once; the rows and the message stay, and nothing puts the bytes back', () => {
  const raw = db(); put(raw, 'a', [IMG, PDF]); raw.exec(msg('w', { body: 'words' }));
  for (const [why, s] of [['while bytes are there', "INSERT INTO files_erased VALUES ('a', 'human:owner', 'now')"], ['while one of them is there', "DELETE FROM file_bytes WHERE n = 1; INSERT INTO files_erased VALUES ('a', 'human:owner', 'now')"], ['of a message without files', "INSERT INTO files_erased VALUES ('w', 'human:owner', 'now')"], ['of no message', "INSERT INTO files_erased VALUES ('none', 'human:owner', 'now')"], ['of nothing', "DELETE FROM file_bytes; INSERT INTO files_erased VALUES (NULL, 'human:owner', 'now')"]]) { raw.exec('SAVEPOINT s'); assert.throws(() => raw.exec(s), undefined, why); raw.exec('ROLLBACK TO s; RELEASE s'); }
  raw.exec("BEGIN; DELETE FROM file_bytes WHERE message_id = 'a'; INSERT INTO files_erased VALUES ('a', 'human:owner', 'now'); COMMIT");
  assert.deepEqual([count(raw, 'messages'), count(raw, 'files'), count(raw, 'file_bytes'), count(raw, 'files_erased')], [2, 2, 0, 1]);
  for (const [why, s] of [['the bytes put back', data('a', 1, IMG)], ['the erasure again', "INSERT OR REPLACE INTO files_erased VALUES ('a', 'human:x', 'later')"], ['the erasure changed', "UPDATE files_erased SET erased_by = 'human:x'"], ['the erasure taken away', 'DELETE FROM files_erased'], ['the erasure under its hidden number', "INSERT OR REPLACE INTO files_erased (rowid, message_id, erased_by, erased_at) SELECT rowid, 'w', 'human:x', 'now' FROM files_erased"]]) { raw.exec('SAVEPOINT s'); assert.throws(() => raw.exec(s), undefined, why); raw.exec('ROLLBACK TO s; RELEASE s'); }
  assert.deepEqual([count(raw, 'file_bytes'), raw.prepare('SELECT erased_by FROM files_erased').get().erased_by], [0, 'human:owner']);
});
test('files: what a person stored in a day only grows, for nobody else, and never under NULL', () => {
  const raw = db(); raw.exec("INSERT INTO file_use VALUES ('human:ben', 'd', 5); UPDATE file_use SET bytes = bytes + 5; INSERT INTO file_use VALUES ('human:ben', 'd', 20) ON CONFLICT (principal, day) DO UPDATE SET bytes = excluded.bytes; INSERT INTO file_use VALUES ('human:cyr', 'd', 1)");
  assert.equal(raw.prepare("SELECT bytes FROM file_use WHERE principal = 'human:ben'").get().bytes, 20);
  for (const [why, s] of [['less', 'UPDATE file_use SET bytes = 1'], ['less by the upsert', "INSERT INTO file_use VALUES ('human:ben', 'd', 2) ON CONFLICT (principal, day) DO UPDATE SET bytes = excluded.bytes"], ['taken away', 'DELETE FROM file_use'], ['moved to another', "UPDATE file_use SET principal = 'human:x' WHERE principal = 'human:ben'"], ['another day', "UPDATE file_use SET day = 'e'"], ['replaced', "INSERT OR REPLACE INTO file_use VALUES ('human:ben', 'd', 1)"], ['under another’s hidden number', "INSERT OR REPLACE INTO file_use (rowid, principal, day, bytes) SELECT rowid, 'human:x', 'd', 99 FROM file_use WHERE principal = 'human:ben'"], ['nothing', "INSERT INTO file_use VALUES ('human:x', 'd', 0)"], ['not a whole number', "INSERT INTO file_use VALUES ('human:x', 'd', 1.5)"], ['under NULL', "INSERT INTO file_use VALUES (NULL, 'd', 1)"]]) { raw.exec('SAVEPOINT s'); assert.throws(() => raw.exec(s), undefined, why); raw.exec('ROLLBACK TO s; RELEASE s'); }
  assert.deepEqual(raw.prepare('SELECT principal, bytes FROM file_use ORDER BY principal').all().map((x) => [x.principal, x.bytes]), [['human:ben', 20], ['human:cyr', 1]]);
});
test('files: a retired id stores nothing more and erases nothing', () => {
  const raw = db(); raw.exec("INSERT INTO file_use VALUES ('human:ben', 'd', 5); INSERT INTO retired VALUES ('human:ben', 'now'); INSERT INTO retired VALUES ('human:gone', 'now')"); put(raw, 'a');
  for (const [why, s] of [['more of it', 'UPDATE file_use SET bytes = 9'], ['a new day', "INSERT INTO file_use VALUES ('human:ben', 'e', 1)"], ['an erasure by it', "DELETE FROM file_bytes; INSERT INTO files_erased VALUES ('a', 'human:gone', 'now')"]]) { raw.exec('SAVEPOINT s'); assert.throws(() => raw.exec(s), /retired/, why); raw.exec('ROLLBACK TO s; RELEASE s'); }
  refused(raw, () => put(raw, 'b', [IMG], { author: 'human:gone' }), 'a message with files from it');
});

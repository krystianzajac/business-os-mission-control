// One rule says who sees which message: the view `seen`. A query that reads messages otherwise fails here before it can leak.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';

const dir = new URL('../functions/', import.meta.url); const files = readdirSync(dir, { recursive: true }).map(String).filter((f) => f.endsWith('.js'));
const text = (f) => readFileSync(new URL(f, dir), 'utf8').replace(/\/\*[\s\S]*?\*\/|^\s*\/\/[^\n]*/gm, '');
const READS = /\b(?:FROM|JOIN)\s+(messages|attachments|attachment_sounds|transcripts)\b/gi;
/** The only readings beside the view, word for word: the number of the last message, and whether a message that is already seen has its words. */
const ALLOWED = [/SELECT COALESCE\(max\(n\), 0\) FROM messages/g, /EXISTS \(SELECT 1 FROM attachments WHERE message_id = m\.id\)/g, /EXISTS \(SELECT 1 FROM messages WHERE in_reply_to = m\.id AND author = t\.value AND json_extract\(envelope, '\$\.type'\) = 'ACK'\)/g, /EXISTS \(SELECT 1 FROM transcripts WHERE message_id = m\.id AND state = 'made'\)/g];
const others = (t) => { for (const a of ALLOWED) t = t.replace(a, ''); return [...t.matchAll(READS)].map((m) => m[0]); };
test('no file of the server reads messages, sounds or transcripts but through the view, or in the four named ways', () => { assert.ok(files.length > 8); for (const f of files) assert.deepEqual(others(text(f)), [], f); });
test('the control: it finds every other way', () => { for (const q of ['SELECT * FROM messages', 'select body from  messages m', 'JOIN messages m ON 1', 'SELECT sound FROM attachment_sounds WHERE message_id = ?1', 'SELECT text FROM transcripts', 'SELECT max(n) FROM messages', "EXISTS (SELECT 1 FROM attachments WHERE message_id = ?1)"]) assert.equal(others(q).length, 1, q); });
test('every reading of the view names its viewer, and it is the caller, but for one yes or no', () => { let n = 0, yes = 0; const OTHER = 'EXISTS (SELECT 1 FROM seen z WHERE z.viewer = t.value AND z.id = m.id)'; for (const f of files) { const all = text(f); yes += all.split(OTHER).length - 1; for (const m of all.replace(OTHER, '').matchAll(/(?:FROM|JOIN) seen( [a-z]+)?\b/g)) { n++; const rest = all.replace(OTHER, '').slice(m.index, m.index + 160); assert.match(rest, /viewer = \?\d/, `${f}: ${rest.slice(0, 80)}`); } } assert.ok(n > 10, String(n)); assert.equal(yes, 1, 'one reading for another than the caller, and it is a yes or no'); });

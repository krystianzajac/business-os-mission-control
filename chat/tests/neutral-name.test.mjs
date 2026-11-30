// The old short form of the product's name is nowhere in this folder: no file, no text, nothing sent or stored.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { generateKey } from '../functions/_lib/keys.js';
import * as attribution from '../lib/attribution.js';

const ROOT = fileURLToPath(new URL('..', import.meta.url)); const BYTES = new RegExp(['a', 'b', 'o', 's'].join(''), 'i');
const files = readdirSync(ROOT, { recursive: true }).filter((f) => !/(^|\/)node_modules\//.test(f) && statSync(join(ROOT, f)).isFile());
test('no file, by its name or anything in it, says it; written apart, in capitals or with signs between neither', () => { assert.ok(files.length > 40); for (const f of files) { assert.doesNotMatch(f, BYTES); const t = readFileSync(join(ROOT, f)).toString('latin1'); const m = BYTES.exec(t) || (/\.(mjs|js|html|css|md|sql|json)$/.test(f) ? /\ba[-_. ]b[-_. ]o[-_. ]s\b/i.exec(t) : null); assert.equal(m && t.slice(m.index - 20, m.index + 20), null, f); } });
test('the control: the rule finds it however it is written', () => { const x = ['a', 'b', 'o', 's']; for (const t of [x.join(''), x.join('').toUpperCase(), `x${x.join('')}y`]) assert.match(t, BYTES); assert.match(x.join('.'), /\ba[-_. ]b[-_. ]o[-_. ]s\b/i); });
test('the new ones: the header, the key prefix and the id in the hash of a member', async () => { assert.match(generateKey(), /^business_os_ak_[A-Za-z0-9_-]{20,100}$/); const server = readFileSync(join(ROOT, 'functions/_lib/server.js'), 'utf8'); assert.match(server, /headers\.get\('x-business-os-chat'\) !== '1'/); assert.match(readFileSync(join(ROOT, 'app.js'), 'utf8'), /'x-business-os-chat': '1'/); const h = createHash('sha256').update('business-os-chat member v1:someone@example.com').digest('hex'); const bin = [...h].map((c) => parseInt(c, 16).toString(2).padStart(4, '0')).join('').padEnd(260, '0'); assert.equal(await attribution.memberId('someone@example.com'), `human:m-${bin.match(/.{5}/g).map((x) => 'abcdefghijklmnopqrstuvwxyz234567'[parseInt(x, 2)]).join('')}`); });

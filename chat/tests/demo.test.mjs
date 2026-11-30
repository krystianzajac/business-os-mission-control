import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (f) => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
const { demoPresent } = await import('../lib/demo.js').catch(() => ({ demoPresent: undefined }));
const JS = { status: 200, type: 'text/javascript; charset=utf-8' }; const JSON_ = { status: 200, type: 'application/json' };
const world = (a = JS, b = JSON_) => { const asked = []; const f = async (u, o) => { asked.push([u, o]); const x = u.endsWith('.js') ? a : b; if (x instanceof Error) throw x; return { status: x.status, ok: x.status >= 200 && x.status < 300, redirected: !!x.redirected, headers: new Headers(x.type ? { 'content-type': x.type } : {}) }; }; f.asked = asked; return f; };

test('the demo is there only when both its files really are', async () => {
  for (const type of ['text/javascript', 'application/javascript; charset=utf-8', 'TEXT/JAVASCRIPT']) assert.equal(await demoPresent(world({ status: 200, type })), true, type);
  for (const x of [{ status: 404, type: 'text/javascript' }, { status: 401, type: 'text/html' }, { status: 200, type: 'text/html; charset=utf-8' }, { status: 200 }, { ...JS, redirected: true }, { ...JS, status: 500 }, { status: 200, type: 'text/html; x=text/javascript' }, new TypeError('network')]) assert.equal(await demoPresent(world(x)), false, JSON.stringify(x));
  for (const x of [{ status: 404, type: 'application/json' }, { status: 200, type: 'text/html' }, { ...JSON_, redirected: true }, new TypeError('network')]) assert.equal(await demoPresent(world(JS, x)), false, JSON.stringify(x));
  const f = world(); await demoPresent(f); assert.deepEqual(f.asked.map((x) => x[0]), ['fixtures/demo.js', 'fixtures/directory.json']); for (const [, o] of f.asked) assert.equal(o.method, 'HEAD');
});
test('the files it looks for are the files demo mode loads', () => { const app = read('app.js'); for (const u of ['fixtures/demo.js', 'fixtures/directory.json']) assert.ok(app.includes(u), u); });
test('the link ships hidden, and only the check shows it', () => {
  assert.match(read('index.html'), /<a [^>]*id="demo-link"[^>]* hidden[^>]*>See a demo<\/a>/); assert.equal(read('index.html').split('demo=1').length, 2, 'no other way to it');
  assert.match(read('app.js'), /\$\('demo-link'\)\.hidden = !\(await demoPresent\(/); assert.match(read('styles.css'), /\[hidden\]\s*\{\s*display:\s*none\s*!important/);
});
test('demo mode without its files says so instead of an empty page: it starts inside the same try', () => { const main = read('app.js').slice(read('app.js').indexOf('async function main()')); assert.ok(main.indexOf('try {') < main.indexOf('demoSource()') && main.indexOf('demoSource()') < main.indexOf('} catch (e)')); });
test('the page names no sign-in provider: which one is used is set in Access', () => { const app = read('app.js'); assert.match(app, /Agent Chat is not switched on yet\. It needs your sign-in to be set up\./); for (const f of ['app.js', 'index.html']) assert.doesNotMatch(read(f), /Google sign-in|sign in with Google/i, f); });

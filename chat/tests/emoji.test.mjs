// Our own list for the reaction picker and :shortcodes: (no third-party data file; names we chose).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { EMOJI, GROUPS, findEmoji, emojiOf } from '../lib/emoji.js';

test('every entry is one emoji the server takes, once, with a name and its own shortcodes, in one of the groups', () => {
  const server = readFileSync(new URL('../functions/_lib/server.js', import.meta.url), 'utf8'); assert.match(server, /const ONE_EMOJI = \/\^\\p\{RGI_Emoji\}\$\/v;/); assert.match(server, /emoji\.length > 16/);
  const one = /^\p{RGI_Emoji}$/v; assert.ok(EMOJI.length >= 300, String(EMOJI.length)); assert.equal(GROUPS.length, 10);
  for (const x of EMOJI) { assert.ok(one.test(x.e) && x.e.length <= 16, x.e); assert.ok(GROUPS.includes(x.group), x.e); assert.match(x.name, /^[a-z0-9 +\-]+$/, x.e); for (const c of x.codes) assert.match(c, /^:[a-z0-9_+\-]+:$/, c); }
  assert.equal(new Set(EMOJI.map((x) => x.e)).size, EMOJI.length, 'an emoji twice'); const codes = EMOJI.flatMap((x) => x.codes); assert.equal(new Set(codes).size, codes.length, 'a shortcode twice');
  for (const q of ['👍', '❤️', '👎', '😂', '🎉']) assert.ok(EMOJI.some((x) => x.e === q), `the quick set: ${q}`);
});
test('search: a whole name or code first, then a start, then a word; nothing for nonsense; a whole :code: is one emoji', () => {
  assert.equal(findEmoji('thumbs up')[0].e, '👍'); assert.equal(findEmoji(':+1')[0].e, '👍'); assert.equal(findEmoji('tada')[0].e, '🎉'); assert.equal(findEmoji('JOY')[0].e, '😂');
  assert.deepEqual(findEmoji('thu').slice(0, 2).map((x) => x.e), ['👍', '👎']); assert.ok(findEmoji('heart').length > 10); assert.deepEqual(findEmoji('zzqx'), []); assert.deepEqual(findEmoji(''), []); assert.equal(findEmoji('a', 6).length, 6);
  for (const [c, e] of [[':tada:', '🎉'], ['joy', '😂'], [':+1:', '👍'], [':thumbs_up:', '👍'], [':red_heart:', '❤️'], [':nope:', null], ['', null]]) assert.equal(emojiOf(c), e, c);
});

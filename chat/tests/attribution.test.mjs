import { test } from 'node:test';
import assert from 'node:assert/strict';
import { attribute, humanForEmail, publicDirectory } from '../lib/attribution.js';
import { directory } from './helpers.mjs';

test('known principals are verified with name and role', () => {
  assert.deepEqual(attribute('agent:gtm', { from: 'agent:gtm' }, directory), { principal: 'agent:gtm', name: 'Remy', role: 'GTM', verified: true, note: '' });
});

test('unknown authors are shown as sender not verified', () => {
  const a = attribute('agent:unlisted-helper', null, directory);
  assert.equal(a.verified, false);
  assert.equal(a.name, 'unlisted-helper');
  assert.match(a.note, /sender not verified/);
});

test('an envelope claiming someone else is flagged', () => {
  const a = attribute('agent:gtm', { from: 'agent:finance' }, directory);
  assert.equal(a.verified, false);
  assert.match(a.note, /claims agent:finance/);
});

test('verified emails map to directory people first, then allowed domains', async () => {
  assert.equal((await humanForEmail('Owner@Example.com', directory, ['example.com'])).id, 'human:owner');
  const jo = await humanForEmail('jo.bloggs+x@corp.example', directory, ['corp.example']);
  assert.match(jo.id, /^human:m-[a-z2-7]{52}$/);
  assert.deepEqual([jo.name, jo.role], ['jo.bloggs+x@corp.example', 'member']);
  assert.equal(await humanForEmail('someone@elsewhere.example', directory, ['corp.example']), null);
  assert.match((await humanForEmail('owner@corp.example', directory, ['corp.example'])).id, /^human:m-/, 'a stranger cannot take a directory identity');
  assert.equal(await humanForEmail('not-an-email', directory, ['corp.example']), null);
});

test('the browser directory drops emails and transports', () => {
  const p = publicDirectory(directory).principals.find((x) => x.id === 'human:owner');
  assert.equal(p.emails, undefined);
  assert.equal(p.transports, undefined);
});

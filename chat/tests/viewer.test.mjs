import { test } from 'node:test';
import assert from 'node:assert/strict';
import { viewerState } from '../lib/viewer.js';

const memStorage = () => { const m = new Map(); return { m, getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)) }; };
const conv = (id, lastAt, author = 'agent:gtm') => ({ id, last: { author, created_at: lastAt } });

test('read marks persist in storage and survive a reload', () => {
  const st = memStorage();
  const v = viewerState(st, 'p');
  const c = conv('c1', '2026-11-29T10:00:00.000Z');
  assert.equal(v.isUnread(c, 'human:owner'), true);
  v.markRead('c1', c.last.created_at);
  assert.equal(v.isUnread(c, 'human:owner'), false);
  assert.equal(viewerState(st, 'p').isUnread(c, 'human:owner'), false);
  assert.equal(v.isUnread(conv('c1', '2026-11-29T11:00:00.000Z'), 'human:owner'), true, 'a newer message is unread again');
  assert.equal(v.isUnread(conv('c2', '2026-11-29T11:00:00.000Z', 'human:owner'), 'human:owner'), false, 'my own message is never unread');
  assert.equal(viewerState(st, 'other').isUnread(c, 'human:owner'), true, 'state is per viewer prefix');
});

test('pins, mutes, and archive toggle and persist', () => {
  const st = memStorage();
  const v = viewerState(st, 'p');
  assert.equal(v.togglePin('agent:gtm'), true); assert.equal(v.togglePin('agent:gtm'), false); v.togglePin('agent:finance');
  v.toggleMute('c1'); v.toggleArchive('c2');
  const w = viewerState(st, 'p');
  assert.deepEqual(w.pins(), ['agent:finance']);
  assert.ok(w.isMuted('c1') && w.isArchived('c2'));
});

test('storage that throws (private mode) still works for the session', () => {
  const bad = { getItem() { throw new Error('denied'); }, setItem() { throw new Error('denied'); } };
  const v = viewerState(bad, 'p');
  v.markRead('c1', '2020-01-01T00:00:00Z'); v.togglePin('agent:gtm');
  assert.equal(v.isUnread(conv('c1', '2020-01-01T00:00:00Z'), 'x'), false);
  assert.deepEqual(v.pins(), ['agent:gtm']);
  assert.deepEqual(viewerState(null, 'p').pins(), []);
});

test('a private name or section stored by an older page is not shown: nothing reads it', () => {
  const st = memStorage(); st.setItem('p:aliases', JSON.stringify({ 'agent:gtm': 'Owner' })); const v = viewerState(st, 'p');
  for (const k of ['alias', 'setAlias', 'sections', 'sectionOf', 'markUnread']) assert.equal(v[k], undefined, k);
});

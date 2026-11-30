import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { render, analyse, envelopeOf, snapshotDoubt } from '../tools/status.mjs';
const fx = (f) => JSON.parse(readFileSync(new URL(`../fixtures/${f}`, import.meta.url), 'utf8'));
const NOW = '2026-01-10T12:00:00Z';

test('empty queue on a fresh source shows the promise line', () => {
  assert.match(render(fx('empty.json'), { now: NOW }), /\*\*No decision is raised in GitHub right now\.\*\*/);
});
test('the status page never claims an empty queue from a source it cannot prove was read', () => {
  const ok = fx('empty.json');
  for (const repos of [undefined, null, [], {}, [null], [{ name: 'a' }], [{ ...ok.repos[0], issues: null }], [{ ...ok.repos[0], comments: undefined }], [{ ...ok.repos[0], read_error: 'x' }], [{ ...ok.repos[0], name: '' }], [{ ...ok.repos[0], issues: [{ title: 'x' }] }]]) {
    const s = render({ ...ok, repos }, { now: NOW }); assert.doesNotMatch(s, /No decision is raised|Nothing requires/, JSON.stringify(repos)); assert.match(s, /Unknown/);
  }
});
test('the promise line is never shown when the source is stale or unreadable', () => {
  const stale = render({ ...fx('empty.json'), observed_at: '2026-01-10T09:00:00Z' }, { now: NOW });
  assert.doesNotMatch(stale, /No decision is raised/); assert.match(stale, /Source stale or unreadable/);
  const broken = render({ observed_at: null, repos: [], read_error: 'x' }, { now: NOW });
  assert.doesNotMatch(broken, /No decision is raised/);
});
test('decision queue: labelled issues plus unanswered founder-addressed envelopes, oldest first', () => {
  const a = analyse(fx('snapshot.json'), NOW);
  assert.deepEqual(a.decisions.map((d) => [d.source, d.title]), [['label', 'Decide product name'], ['envelope', 'Approve launch']]);
  assert.equal(a.decisions[1].overdue, true); assert.equal(a.decisions[1].message_id, 'EX-1'); assert.equal(a.decisions[0].message_id, undefined);
});
test('a reply (in_reply_to) closes a request and yields a latency sample', () => {
  const a = analyse(fx('snapshot.json'), NOW);
  assert.deepEqual(a.openRequests.map((r) => r.env.message_id).sort(), ['EX-1', 'EX-4']);
  assert.equal(a.latencySamples, 1); assert.equal(Math.round(a.latencyMedianHours * 60), 30);
});
test('architecture WIP is counted against the cap and flagged when over', () => {
  const md = render(fx('snapshot.json'), { now: NOW });
  assert.match(md, /Architecture work items \(Playbooks\) \| 4 \| 3 .*over limit/);
});
const withBroken = () => { const s = fx('snapshot.json'); s.repos[0].comments.push({ id: 15, issue_number: 1, html_url: 'https://example.invalid/c/15', created_at: '2026-01-10T08:00:00Z', user: { login: 'x', id: 5 }, body: '<!-- connect-envelope v0.1 -->\n```json\n{broken\n```' }); return s; };
test('message bodies never appear; a malformed envelope is not counted, and is reported as doubt', () => {
  const md = render(withBroken(), { now: NOW });
  assert.equal(md.includes('SECRET-BODY-CANARY'), false); assert.equal(md.includes('Summary text'), false);
  assert.equal(envelopeOf('<!-- connect-envelope v0.1 -->\n```json\n{broken\n```'), null);
  assert.equal(envelopeOf(null), null);
  assert.equal(snapshotDoubt(withBroken()).length, 1); assert.equal(snapshotDoubt(fx('snapshot.json')).length, 0);
});
test('insufficient data is stated, not invented', () => {
  assert.match(render(fx('empty.json'), { now: NOW }), /Median reply time \| insufficient data/);
});

test('agent roster: attribution, last activity and requests waiting, from the directory', () => {
  const dir = fx('directory.json');
  const md = render(fx('snapshot.json'), { now: NOW, directory: dir });
  assert.match(md, /\| Engineer \| anthropic \| ACTIVE \| SESSION \| yes \| 2\.2 h ago \| 0 \|/);
  assert.match(md, /\| Architect \| openai \| DEGRADED \| SCHEDULED \| \*\*no\*\* \(shared or missing identity\) \| unknown \| 1 \|/);
  assert.doesNotMatch(md, /example-owner/);
});
test('without a directory the roster is omitted, not invented', () => {
  assert.doesNotMatch(render(fx('snapshot.json'), { now: NOW }), /Who is who/);
});

test('the status page says what it could not read even when it lists something, and links only https', () => {
  const s = fx('snapshot.json'); const ok = render(s, { now: NOW }); assert.doesNotMatch(ok, /Not fully read/);
  const part = render({ ...s, repos: [...s.repos, { name: 'b' }] }, { now: NOW }); assert.match(part, /Not fully read/); assert.match(part, /at least \d+ decision/); assert.doesNotMatch(part, /\*\*2 decisions waiting/); assert.match(part, /counts below may be too low/);
  const evil = structuredClone(s); for (const r of evil.repos) { for (const i of r.issues) i.html_url = 'javascript:alert(1)'; for (const c of r.comments) c.html_url = 'javascript:alert(1)'; }
  assert.doesNotMatch(render(evil, { now: NOW }), /javascript:/);
});

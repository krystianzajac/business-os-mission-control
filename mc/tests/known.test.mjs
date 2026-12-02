import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { mkdtempSync } from '../tools/temp.mjs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { snapshotDoubt } from '../tools/status.mjs';
import { section, row, line, text, both } from './pages.mjs';
import { buildModel } from '../tools/model.mjs';
import { build, applyBndp } from '../tools/build.mjs';
import { calmState } from '../tools/foryou.mjs';

const NOW = '2026-01-10T12:00:00Z'; const AT = '2026-01-10T11:58:00Z';
const defs = JSON.parse(readFileSync(new URL('../kpis/functions.example.json', import.meta.url), 'utf8'));
const dir = JSON.parse(readFileSync(new URL('../fixtures/directory.json', import.meta.url), 'utf8'));
const issue = (o) => ({ number: 1, title: 'I', html_url: 'https://github.com/o/r/issues/1', created_at: AT, updated_at: AT, labels: [], draft: false, pull_request: false, author: { id: 1 }, assignees: [], ...o });
const item = (o) => ({ occurrence_id: 'W@2026-01-12', responsibility_id: 'W', title: 'T', state: 'scheduled', due_at: '2026-01-12T17:00:00Z', ready_at: AT, acting_owner: 'agent:eng', automation: 'AUTOMATED', ...o });
// A proven, empty world. Every case below breaks exactly one thing.
const world = () => ({
  snapshot: { observed_at: AT, repos: [{ name: 'r', issues: [issue()], comments: [], closed: [], merged: [] }] },
  commitments: { from: AT, to: '2026-01-24T12:00:00Z', items: [item()], ready_open: [], exceptions: [{ level: 'info', kind: 'not_automated', occurrence_id: null, responsibility_id: 'W', acting_owner: 'agent:eng' }] },
  asks: { generated_at: AT, answers_read_at: AT, asks: [] },
});
const load = (w, extra) => Object.assign(buildModel(w.snapshot, defs, dir, NOW), { commitments: w.commitments, asks: w.asks }, extra);
const html = (w, extra) => { const out = mkdtempSync(join(tmpdir(), 'mck-')); build(load(w, extra), out); return readFileSync(join(out, 'index.html'), 'utf8') + readFileSync(join(out, 'records.html'), 'utf8'); };
const CALM = /Nothing is waiting for you|Nothing (else )?we track|class="calm (big|mid)/;

test('calm needs every source to prove its shape, read and age', () => {
  assert.equal(calmState(load(world())).calm, true); assert.match(html(world()), /Nothing is waiting for you/);
});

const JUNK = [undefined, null, {}, 'x', 5, true, [null], [5], ['x'], [[]]];
const cases = [];
const bad = (name, f) => cases.push([name, f]);
const each = (name, values, f) => values.forEach((v) => bad(`${name} = ${JSON.stringify(v)}`, (w) => f(w, v)));
each('snapshot', [null, {}, [], 'x'], (w, v) => { w.snapshot = v; });
each('observed_at', [undefined, null, 'x', 5, '2026-01-10T11:00:00Z', '2026-01-10T12:00:01Z', '2026-01-10'], (w, v) => { w.snapshot.observed_at = v; });
bad('snapshot read_error', (w) => { w.snapshot.read_error = 'x'; });
each('repos', [...JUNK, []], (w, v) => { w.snapshot.repos = v; });
each('repo name', [undefined, null, '', 5], (w, v) => { w.snapshot.repos[0].name = v; });
for (const k of ['issues', 'comments', 'closed', 'merged']) each(`repo ${k}`, JUNK, (w, v) => { w.snapshot.repos[0][k] = v; });
for (const k of ['issues', 'comments', 'closed']) bad(`${k} cut off at the collector limit`, (w) => { w.snapshot.repos[0][k] = Array.from({ length: 1000 }, () => (k === 'issues' ? issue() : { id: 1, body: 'x', number: 1, closed_at: AT, created_at: AT })); });
bad('repo read_error', (w) => { w.snapshot.repos[0].read_error = 'x'; });
const C = (body) => ({ id: 1, issue_number: 1, html_url: 'https://github.com/o/r/issues/1#c', created_at: AT, user: { id: 1, login: 'x' }, body });
const MARK = '<!-- connect-envelope v0.1 -->\n```json\n';
each('comment body', [undefined, null, 5, {}, []], (w, v) => { w.snapshot.repos[0].comments = [C(v)]; });
for (const j of ['{', '{}', '{"message_id":5}', '{"message_id":"A-B-1"}', '{"message_id":"A-B-1","to":"human:founder"}', '{"message_id":"A-B-1","to":[5]}', '{"message_id":"A-B-1","to":[]}', '{"message_id":"A-B-1","to":["human:founder"],"expected_response":null}', '{"message_id":"A-B-1","to":["human:founder"],"expected_response":{}}', '{"message_id":"A-B-1","to":["human:founder"],"expected_response":"decision"}']) bad(`envelope ${j}`, (w) => { w.snapshot.repos[0].comments = [C(`${MARK}${j}\n\`\`\`\n`)]; });
bad('envelope with no json block', (w) => { w.snapshot.repos[0].comments = [C('<!-- connect-envelope v0.1 --> hello')]; });
bad('two envelopes in one comment', (w) => { const e = `${MARK}{"message_id":"A-B-1","to":["agent:eng"]}\n\`\`\`\n`; w.snapshot.repos[0].comments = [C(e + e)]; });
bad('second repo unread', (w) => { w.snapshot.repos.push({ name: 'b' }); });
each('issue labels', [undefined, null, 'founder-decision', {}], (w, v) => { w.snapshot.repos[0].issues = [issue({ labels: v })]; });
each('commitments', [...JUNK, []], (w, v) => { w.commitments = v; });
each('from', [undefined, null, 'x', 5, '2026-01-10T11:00:00Z', '2026-01-10T12:00:01Z', '2026-01-10'], (w, v) => { w.commitments.from = v; });
each('to', [undefined, null, 'x', '2026-01-10T11:58:00Z', '2026-01-09T00:00:00Z'], (w, v) => { w.commitments.to = v; });
for (const k of ['items', 'exceptions', 'ready_open']) each(k, JUNK, (w, v) => { w.commitments[k] = v; });
each('owner', [undefined, null, '', 'Human:founder', 'founder', 'human:', 'human:Founder', ' human:founder', 5, {}, 'agent:eng_other'], (w, v) => { w.commitments.items = [item({ acting_owner: v })]; });
each('state', [undefined, null, '', 'COMPLETED', 'odd', 5], (w, v) => { w.commitments.items = [item({ state: v })]; });
each('item id', [undefined, null, '', 5], (w, v) => { w.commitments.items = [item({ occurrence_id: v })]; });
each('ready owner', [undefined, null, '', 'Human:founder', 'founder', 5], (w, v) => { w.commitments.ready_open = [item({ acting_owner: v })]; });
each('ready state', [undefined, null, '', 'odd', 5], (w, v) => { w.commitments.ready_open = [item({ state: v })]; });
each('ready due', [undefined, null, 'x'], (w, v) => { w.commitments.ready_open = [item({ due_at: v })]; });
each('ready id', [undefined, null, '', 5], (w, v) => { w.commitments.ready_open = [item({ occurrence_id: v })]; });
for (const kind of ['unreadable_record', 'orphan_record', 'invalid_responsibility']) for (const acting_owner of [null, 'agent:eng']) bad(`Connect ${kind} ${acting_owner}`, (w) => { w.commitments.exceptions = [{ level: 'action', kind, occurrence_id: null, responsibility_id: 'W', acting_owner }]; });
for (const kind of ['unreadable_record', 'invalid_responsibility']) bad(`info ${kind}`, (w) => { w.commitments.exceptions = [{ level: 'info', kind, occurrence_id: null, responsibility_id: 'W', acting_owner: null }]; });
each('item due', [undefined, null, 'x', '5'], (w, v) => { w.commitments.items = [item({ due_at: v })]; });
for (const kind of ['source_unreadable', 'checker_stale', 'no_owner', 'brand_new_kind', undefined, '']) bad(`exception ${kind}`, (w) => { w.commitments.exceptions = [{ level: 'action', kind, responsibility_id: 'W', acting_owner: null }]; });
for (const kind of ['source_unreadable', 'checker_stale', 'no_owner', 'brand_new_kind']) bad(`exception ${kind} with a valid owner`, (w) => { w.commitments.exceptions = [{ level: 'action', kind, responsibility_id: 'W', acting_owner: 'agent:eng' }]; });
for (const kind of ['checker_stale', 'brand_new_kind']) bad(`info ${kind}`, (w) => { w.commitments.exceptions = [{ level: 'info', kind, responsibility_id: 'W', acting_owner: 'agent:eng' }]; });
each('exception level', [undefined, null, 'ACTION', 'warn'], (w, v) => { w.commitments.exceptions = [{ level: v, kind: 'missed', occurrence_id: 'W@2026-01-09', responsibility_id: 'W', acting_owner: 'agent:eng' }]; });
each('exception owner', [undefined, null, '', 'Human:founder'], (w, v) => { w.commitments.exceptions = [{ level: 'action', kind: 'missed', occurrence_id: 'W@2026-01-09', responsibility_id: 'W', acting_owner: v }]; });
each('asks', [...JUNK, [], { generated_at: AT }, { asks: [] }, { generated_at: AT, asks: null }, { generated_at: AT, asks: {} }, { generated_at: AT, asks: [null] }, { generated_at: AT, asks: ['x'] }, { generated_at: AT, asks: [{}] }], (w, v) => { w.asks = v; });
each('generated_at', [null, 'x', 5, '2026-01-10T11:00:00Z', '2026-01-10T12:00:01Z', '2026-01-10'], (w, v) => { w.asks.generated_at = v; });

test('breaking any one source is never calm, never crashes, and says the list may be incomplete', () => {
  for (const [name, f] of cases) {
    const w = world(); f(w); let h;
    assert.doesNotThrow(() => { h = html(w); }, name);
    const s = section(h, 'waiting');
    assert.doesNotMatch(s, CALM, name); assert.match(s, /We could not check (what waits for you|everything)/, name); assert.match(s, /What we could not check/, name); assert.equal(row(h, 'waiting').claim.count, '?', name); assert.doesNotMatch(row(h, 'waiting').claim.words, CALM, name); assert.equal(calmState(load(w)).calm, false, name);
  }
  assert.ok(cases.length > 100, String(cases.length));
});

test('no model value at all is ever calm', () => {
  for (const drop of ['commitments', 'asks', 'attention', 'fresh', 'now', 'sources', 'max_source_age_minutes']) { const m = load(world()); delete m[drop]; assert.equal(calmState(m).calm, false, drop); }
  for (const now of ['x', null, 5]) assert.equal(calmState(load(world(), { now })).calm, false);
  assert.equal(calmState({}).calm, false);
});

test('a readable envelope is no doubt; one that asks the founder with no card is a problem, and adds nothing to For you', () => {
  const env = (e) => C(`${MARK}${JSON.stringify(e)}\n\`\`\`\n`); const w = world(); w.snapshot.repos[0].comments = [C('plain words'), env({ message_id: 'A-B-1', to: ['agent:eng'] }), env({ message_id: 'A-B-2', to: ['agent:eng'], expected_response: { kind: 'none' } })];
  assert.equal(calmState(load(w)).calm, true); w.snapshot.repos[0].comments.push(env({ message_id: 'A-B-3', to: ['human:founder'], expected_response: { kind: 'decision' } })); assert.equal(calmState(load(w)).known, true); assert.equal(calmState(load(w)).calm, true); assert.match(html(w), /Somebody asked for a decision/);
});

test('an unread GitHub source makes every GitHub number unknown, never 0 on target', () => {
  for (const f of [(w) => { w.snapshot.repos = []; }, (w) => { w.snapshot.repos[0].read_error = 'x'; }, (w) => { w.snapshot.repos.push({ name: 'b' }); }, (w) => { w.snapshot.repos[0].comments = null; }, (w) => { delete w.snapshot.repos[0].closed; }, (w) => { w.snapshot.repos[0].merged = undefined; }, (w) => { w.snapshot.repos[0].comments = [C(null)]; }, (w) => { w.snapshot.read_error = 'x'; }]) {
    const w = world(); f(w); const m = load(w);
    for (const k of m.functions.flatMap((x) => x.kpis).filter((x) => x.source === 'github')) { assert.equal(k.value, null, k.id); assert.equal(k.status, 'unknown', k.id); }
    for (const a of m.agents) { assert.equal(a.accepted, null); assert.equal(a.lazy, null); assert.equal(a.wip, null); }
    assert.match(html(w), /data-label="Working on now">unknown/);
  }
  const ok = load(world()); assert.equal(ok.functions.flatMap((x) => x.kpis).find((k) => k.id === 'requests_overdue').value, 0); assert.equal(ok.agents[0].wip, 0); 
});

test('one unreadable envelope makes only the numbers read from envelopes unknown', () => {
  const w = world(); w.snapshot.repos[0].comments = [C(`${MARK}{\n\`\`\`\n`)]; const m = load(w); const k = (id) => m.functions.flatMap((x) => x.kpis).find((x) => x.id === id);
  for (const id of ['requests_overdue']) { assert.equal(k(id).value, null, id); assert.equal(k(id).status, 'unknown', id); }
  for (const id of ['issues_open', 'prs_open', 'stalled_items']) assert.notEqual(k(id).value, null, id);
  for (const a of m.agents) assert.equal(a.wip, null); assert.equal(calmState(m).calm, false);
});

test('idle numbers are unknown when GitHub was not fully read', () => {
  const k = (w) => { const m = load(w); applyBndp(m); return ['bndp_idle', 'bndp_waiting_person'].map((id) => m.functions.flatMap((x) => x.kpis).find((x) => x.id === id).value); };
  assert.deepEqual(k(world()), [0, 0]); const w = world(); w.snapshot.repos.push({ name: 'b' }); assert.deepEqual(k(w), [null, null]);
});

test('a problem count of 0 from unproven commitments is unknown', () => {
  const get = (w, id) => { const m = load(w); applyBndp(m); return m.functions.flatMap((x) => x.kpis).find((k) => k.id === id); };
  for (const id of ['bndp_dropped', 'bndp_not_automated', 'bndp_due_14d']) for (const f of [(w) => { w.commitments.from = '2026-01-10T10:00:00Z'; }, (w) => { w.commitments.items = null; }, (w) => { w.commitments.exceptions = undefined; }, (w) => { w.commitments = []; }]) { const w = world(); w.commitments.items = []; w.commitments.exceptions = []; assert.equal(get(w, id).value, 0, id); f(w); assert.equal(get(w, id).value, null, id); assert.equal(get(w, id).status, 'unknown'); }
});

test('a date with no time proves no age, even just after midnight; a read error is doubt by itself', () => {
  const now = '2026-01-11T00:10:00Z'; const w = world(); w.snapshot.observed_at = w.commitments.from = now;
  const m = Object.assign(buildModel(w.snapshot, defs, dir, now), { commitments: w.commitments, asks: { generated_at: now, asks: [] } });
  assert.equal(calmState(m).calm, true); m.asks.generated_at = '2026-01-10'; assert.equal(calmState(m).calm, false);
  assert.deepEqual(snapshotDoubt(world().snapshot), []); assert.equal(snapshotDoubt({ ...world().snapshot, read_error: 'x' }).length, 1);
});

test('one open thing for a person is never calm', () => {
  const r = world(); r.commitments.ready_open = [item({ occurrence_id: 'F@2026-03-30', due_at: '2026-03-30T17:00:00Z', acting_owner: 'human:founder' })]; assert.equal(calmState(load(r)).known, true); assert.equal(calmState(load(r)).calm, false); assert.equal(row(html(r), 'waiting').claim.count, '1');
  const agent = world(); agent.commitments.ready_open = [item()]; assert.equal(calmState(load(agent)).calm, true);
  const closedOrphan = world(); closedOrphan.commitments.exceptions = [{ level: 'info', kind: 'orphan_record', occurrence_id: 'X@2026-01-01', responsibility_id: 'X', acting_owner: null }]; assert.equal(calmState(load(closedOrphan)).calm, true, 'a closed record nobody needs is no doubt');
  for (const state of ['superseded', 'cancelled', 'completed']) { const s = world(); s.commitments.items = [item({ state })]; assert.equal(calmState(load(s)).calm, true, state); }
  const w = world(); w.commitments.items = [item({ acting_owner: 'human:founder' })]; assert.equal(calmState(load(w)).calm, false);
  const a = world(); a.asks.asks = [{ n: 1, id: 'RR-CMT-001', kind: 'task', question: 'Q', options: [], due_at: '2026-01-12T17:00:00Z', answered: null }]; assert.equal(calmState(load(a)).calm, false);
  const g = world(); g.snapshot.repos[0].issues = [issue({ labels: ['founder-decision'] })]; assert.equal(calmState(load(g)).calm, true, 'GitHub adds nothing'); assert.match(html(g), /Somebody asked for a decision/);
});

test('a bare array of asks still shows its cards, but its age is unknown', () => {
  const w = world(); w.asks = [{ n: 1, id: 'RR-CMT-001', kind: 'task', question: 'Bare card', options: [], due_at: '2026-01-12T17:00:00Z' }];
  const h = html(w); assert.match(h, /Bare card/); assert.match(h, /This list may be missing something/); assert.match(section(h, 'waiting'), /The list of what waits for you: we could not read all of it, or it is too old/);
});

test('"Nothing we track is late or stuck" is said only when everything behind it is proven read', () => {
  const roadmap = { generated_at: AT, views: {}, exceptions: [] }; const p = (w, o = {}) => section(html(w, { roadmap, functions: [], ...o }), 'problems');
  assert.match(p(world()), /Nothing we track is late or stuck/);
  for (const f of [(w) => { w.commitments.exceptions = undefined; }, (w) => { w.commitments.items = null; }, (w) => { w.commitments.from = '2026-01-10T10:00:00Z'; }, (w) => { w.commitments = []; }, (w) => { w.asks = null; }, (w) => { w.snapshot.repos = []; }]) { const w = world(); f(w); const h = html(w, { roadmap, functions: [] }); assert.doesNotMatch(text(h), /Nothing (else )?we track/); }
  for (const f of [(w) => { w.commitments.exceptions = undefined; }, (w) => { w.commitments.items = null; }, (w) => { w.commitments.from = '2026-01-10T10:00:00Z'; }, (w) => { w.commitments = []; }]) { const w = world(); f(w); assert.doesNotMatch(text(html(w)), /Nothing due in the window/); }
  for (const o of [{ roadmap: undefined }, { roadmap: null }, { roadmap: { ...roadmap, generated_at: '2026-01-10T10:00:00Z' } }]) assert.doesNotMatch(text(html(world(), o)), /Nothing (else )?we track/);
});

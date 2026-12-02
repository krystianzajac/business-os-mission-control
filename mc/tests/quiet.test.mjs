import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { mkdtempSync } from '../tools/temp.mjs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { section, row, cards, problems, line, text as words, open } from './pages.mjs';
import { buildModel } from '../tools/model.mjs';
import { build } from '../tools/build.mjs';
import { QUIET, doubts, roadmapDoubt } from '../tools/foryou.mjs';

const NOW = '2026-01-10T12:00:00Z'; const AT = '2026-01-10T11:58:00Z';
const j = (f) => JSON.parse(readFileSync(new URL(`../${f}`, import.meta.url), 'utf8'));
const world = () => ({
  snapshot: { observed_at: AT, repos: [{ name: 'r', issues: [], comments: [], closed: [], merged: [] }] },
  commitments: { from: AT, to: '2026-01-24T12:00:00Z', items: [], ready_open: [], exceptions: [] },
  asks: { generated_at: AT, answers_read_at: AT, asks: [] }, roadmap: { generated_at: AT, views: { pm: { now: [], next: [], later: [] } }, exceptions: [] },
});
const load = (w) => Object.assign(buildModel(w.snapshot, j('kpis/functions.example.json'), j('fixtures/directory.json'), NOW), { commitments: w.commitments, asks: w.asks, roadmap: w.roadmap });
const pages = (w, change = () => {}) => { const out = mkdtempSync(join(tmpdir(), 'mcqt-')); const m = load(w); change(m); build(m, out); return readdirSync(out, { recursive: true }).filter((f) => String(f).endsWith('.html')).map((f) => readFileSync(join(out, f), 'utf8')); };
const text = (h) => h.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>|<head>[\s\S]*?<\/head>/g, '').replace(/<[^>]*>/g, '\n');
const WORD = /\b(no|none|nothing)\b/i;

// Reviewed and allowed outside the table: each is shown only beside something that was found, never instead of it.
// Those of the page: the record's own value, the policy, and sentences that have a proof and a test of their own (view.test.mjs).
const PAGE = ['No sign of work since ${clock(since)}', 'Nothing has happened since ${shortDay(since, model.now)}.', '/^running with no activity since (', ' No answer that we can see.', "'a person not in the directory'", 'has had no answer that we can see', "founderAction(rec, ids) === 'none' ? null", "founderAction(x, []) === 'none' && /^(?!(?:No|Nobody|None|Somebody|Someone|Who|Anyone|Anybody)", "? 'no' : 'yes'", "n.by === 'none' ?", "r.act === 'none'", "'For this one, you have nothing to do.'", "'You: nothing to do.'", 'content="no-referrer"', "'Nothing found.'", "'Nothing found in what we could read.'", "'This browser keeps nothing: it holds until you close the page.'"];
const ALLOWED = ["? 'none' : rec ?", "if (v === 'none') return 'none';", "return v === 'none' ? 'none' :", 'Blocked with no valid blocker named$', "r.act !== 'none'", 'No date given', 'no date given', 'It is ready, and nothing is named as stopping it.', 'Stuck, and nothing is named as stopping it', 'cannot be placed: no start time we can read.', 'Agent work that has not started, with no named blocker', 'no owner'];

test('every sentence that says nothing, no or none is in the one table, and nowhere else in the page code', () => {
  for (const f of ['build.mjs', 'foryou.mjs', 'dates.mjs', 'answers-client.mjs', 'calm-client.mjs', 'model.mjs', 'records.mjs', 'rows.mjs', 'fields.mjs', 'html.mjs', 'page.mjs', 'page-client.mjs']) {
    let s = readFileSync(new URL(`../tools/${f}`, import.meta.url), 'utf8');
    for (const cut of [/export const QUIET = \{[\s\S]*?\n\};/, /const EXCEPTION = new Map\([\s\S]*?\}\)\);/, /const CSP = "[^"]*";/]) s = s.replace(cut, '');
    s = s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[\s;{}])\/\/[^\n]*/g, '$1').replace(/none\(model, /g, 'quiet(model, ');
    for (const a of [...ALLOWED, ...PAGE]) s = s.split(a).join('');
    const hits = s.split('\n').filter((l) => WORD.test(l)).map((l) => `${f}: ${(l.match(/.{0,50}\b(?:no|none|nothing)\b.{0,50}/i) || [l])[0]}`).filter((l) => !/(const|function|let) none\b|import \{[^}]*none/.test(l));
    assert.deepEqual(hits, []);
  }
});

test('the table is complete: every line names what must be proven', () => {
  // What each claim rests on, written out here so the table cannot quietly weaken itself.
  assert.deepEqual(Object.fromEntries(Object.entries(QUIET).map(([k, q]) => [k, q.needs.join(' ')])), { needs: 'github commitments asks', due: 'commitments', tasks: 'github', card: 'asks', uncarded: 'asks', asked: 'github asks', unlisted: 'asks', waiting: 'github commitments asks answers', trouble: 'github commitments asks roadmap set', others: 'github commitments asks roadmap set', planned: 'roadmap set' });
  for (const [k, q] of Object.entries(QUIET)) { assert.ok(Array.isArray(q.needs) && q.needs.length, k); for (const n of q.needs) assert.ok(['github', 'commitments', 'asks', 'roadmap', 'answers', 'set'].includes(n), `${k} ${n}`); assert.match(q.say, WORD, k); assert.ok(q.else && !WORD.test(q.else), k); assert.match(q.else, /unknown|not confirmed|could not (check|read)/i, k); }
});

const BREAK = {
  github: [(w) => { w.snapshot.repos = []; }, (w) => { w.snapshot.read_error = 'x'; }, (w) => { w.snapshot.observed_at = '2026-01-10T10:00:00Z'; }, (w) => { w.snapshot = null; }, (w) => { w.snapshot.repos.push({ name: 'b' }); }],
  commitments: [(w) => { w.commitments = undefined; }, (w) => { w.commitments = []; }, (w) => { w.commitments.items = null; }, (w) => { delete w.commitments.ready_open; }, (w) => { w.commitments.from = '2026-01-10T10:00:00Z'; }, (w) => { w.commitments.exceptions = {}; }],
  asks: [(w) => { w.asks = undefined; }, (w) => { w.asks = []; }, (w) => { w.asks.generated_at = '2026-01-10T10:00:00Z'; }, (w) => { w.asks.asks = [null]; }],
  roadmap: [{}, [], null, 5, 'x', { views: null }, { views: [] }, { exceptions: [] }, { views: null, exceptions: [] }, { views: [], exceptions: [] }, { views: {} , exceptions: {} }, { views: { pm: null }, exceptions: [] }, { views: { pm: { now: {} } }, exceptions: [] }, { views: { pm: { now: [null] } }, exceptions: [] }, { views: { pm: { now: [{ id: 'a' }] } }, exceptions: [] }, { views: {}, exceptions: [null] }, { views: {}, exceptions: [{ level: 'action', kind: 'source_unreadable', id: 'roadmap' }] }].map((r) => (w) => { w.roadmap = r && typeof r === 'object' && !Array.isArray(r) ? { generated_at: AT, ...r } : r; }).concat([(w) => { delete w.roadmap.generated_at; }, (w) => { w.roadmap.generated_at = '2026-01-10T10:00:00Z'; }, (w) => { w.roadmap.generated_at = '2026-01-10T13:00:00Z'; }]),
};
test('no source, broken in any way, leaves a line that depends on it on any page, shown or hidden', () => {
  for (const [src, breaks] of Object.entries(BREAK)) for (const [n, b] of breaks.entries()) {
    const w = world(); b(w); let hs; assert.doesNotThrow(() => { hs = pages(w); }, `${src} ${n}`);
    assert.ok(doubts(load(w), [src]).length, `${src} ${n}`);
    for (const h of hs) for (const [k, q] of Object.entries(QUIET)) if (q.needs.includes(src)) assert.ok(!text(h).includes(q.say), `${src} ${n}: ${k}`);
  }
});
test('in a proven, empty world each line can be said, hidden until the browser proves its age, with its unknown beside it', () => {
  assert.deepEqual(doubts(load(world()), ['github', 'commitments', 'asks', 'roadmap']), []); const all = pages(world()).join('');
  for (const k of ['waiting', 'planned', 'due', 'tasks']) { const q = QUIET[k]; const i = all.indexOf(`hidden>${q.say}<`); assert.ok(i > 0, k); assert.match(all.slice(i, i + q.say.length + 160), /calmwait/, k); }
  const quiet = pages(world(), (m) => { m.functions = []; }).join(''); assert.match(quiet, /hidden>Nothing we track is late or stuck</);
});
test('what is rendered never says nothing, no or none outside the table, in any broken world', () => {
  const names = j('kpis/functions.example.json').functions.flatMap((f) => f.kpis.flatMap((k) => [k.name, k.needs])).filter(Boolean);
  for (const breaks of Object.values(BREAK)) for (const b of breaks) { const w = world(); b(w); for (const h of pages(w)) { let t = text(h); for (const x of [...names, ...ALLOWED, ...Object.values(QUIET).map((q) => q.say)]) t = t.split(x).join(''); const hit = t.match(/[^\n]*\b(?:no|none|nothing)\b[^\n]*/i); assert.equal(hit && hit[0], null); } }
});
test('a roadmap that was never configured is not a doubt; one that could not be read is', () => { assert.deepEqual(roadmapDoubt({ now: NOW, max_source_age_minutes: 30 }), []); assert.ok(roadmapDoubt({ now: NOW, max_source_age_minutes: 30, roadmap: {} }).length); const none = home({ ...world(), roadmap: undefined }); assert.equal(row(none, 'roadmap').claim.count, '?'); assert.doesNotMatch(text(none), /Nothing is planned/); });

const home = (w, change) => { const p = pages(w, change); return p.find((h) => h.includes('id="waiting"')) + p.find((h) => !h.includes('id="waiting"')); };
const LATE = /Nothing (else )?we track/;
const item = (o) => ({ occurrence_id: 'W@2026-01-12', responsibility_id: 'W', title: 'Work.', state: 'scheduled', due_at: '2026-01-12T17:00:00Z', ready_at: AT, acting_owner: 'agent:eng', automation: 'AUTOMATED', ...o });

test('every kind of problem is in Problems, outside any disclosure, and counted', () => {
  for (const [state, words] of [['blocked', 'Stuck'], ['awaiting_authority', 'Waiting for approval'], ['missed', 'Missed'], ['unknown', 'Outcome unknown']]) for (const list of ['items', 'ready_open']) {
    const w = world(); w.commitments[list] = [item({ state })]; const h = home(w); const p = open(section(h, 'problems')); assert.match(p, /Work\./, `${state} ${list}`); assert.ok(p.includes(words)); assert.doesNotMatch(text(h), LATE); assert.equal(problems(h).filter((x) => /Work\./.test(x)).length, 1);
  }
  const late = world(); late.commitments.ready_open = [item({ occurrence_id: 'W@2026-01-09', due_at: '2026-01-09T17:00:00Z' })]; assert.match(open(section(home(late), 'problems')), /Late\. It was due Fri 9 Jan/);
  const both = world(); both.commitments.items = [item({ state: 'blocked' })]; both.commitments.ready_open = [item({ state: 'blocked' })]; assert.equal((section(home(both), 'problems').match(/data-occ="W@2026-01-12"/g) || []).length, 1);
  for (const state of ['scheduled', 'due', 'running']) { const w = world(); w.commitments.items = [item({ state })]; assert.doesNotMatch(open(section(home(w), 'problems')), /Work\./, state); }
});
test('overdue requests are named in Problems, with their link, once each', () => {
  const t = (o) => ({ kind: 'request', title: 'Please answer', url: 'https://example.com/1', overdue: true, ...o });
  const q = (o) => ({ subject: 'Please answer', url: 'https://example.com/1', due: '2026-01-09T09:00:00Z', from: 'agent:arch', to: ['agent:eng'], message_id: 'EX-1', ...o }); const h = home(world(), (m) => { m.agents[0].tasks = [t({ title: 'Fine', url: 'https://example.com/2', overdue: false })]; m.agents[1].tasks = [t()]; m.requests = [q(), q()]; }); const p = open(section(h, 'problems'));
  assert.equal((p.match(/No answer that we can see/g) || []).length, 1); assert.equal((section(h, 'problems').match(/In: Please answer/g) || []).length, 1, 'its own name in Details, once'); assert.match(p, /href="https:\/\/example\.com\/1"/); assert.match(p, /Late\. It was due/); assert.doesNotMatch(p, /Fine/);
  const same = home(world(), (m) => { m.requests = [q(), q({ subject: 'Second', url: null }), q({ subject: 'Third', url: null })]; }); for (const x of ['Please answer', 'Second', 'Third']) assert.match(section(same, 'problems'), new RegExp(`In: ${x}`)); assert.equal((open(section(same, 'problems')).match(/No answer that we can see/g) || []).length, 3);
});
test('roadmap problems are in Problems whatever their horizon: late, unread status, missed, or named by an exception', () => {
  const x = (o) => ({ id: 'RM-1', title: 'Road.', status: 'proposed', owner: 'agent:eng', forecast: '2026-02-01', ...o });
  const run = (o, ex = [], h = 'later') => { const w = world(); w.roadmap.views.pm[h] = [x(o)]; w.roadmap.exceptions = ex; return home(w); };
  for (const h of ['now', 'next', 'later']) {
    for (const o of [{ forecast: '2026-01-09' }, { status: 'blocked' }, { status: undefined }, { status: 'missed' }]) { const p = open(section(run(o, [], h), 'problems')); assert.match(p, /Road\./, `${h} ${JSON.stringify(o)}`); }
    for (const level of ['action', 'note']) { const p = open(section(run({}, [{ level, kind: 'forecast_slipped', id: 'RM-1', detail: 'why' }], h), 'problems')); assert.match(p, /Road\./); assert.match(p, /Forecast is after the baseline/); }
    for (const o of [{}, { forecast: '2026-01-10' }, { status: 'done', forecast: '2026-01-01' }, { status: 'dropped', forecast: '2026-01-01' }, { status: 'approved' }, { status: 'in_progress' }, { forecast: undefined }]) assert.doesNotMatch(open(section(run(o, [], h), 'problems')), /Road\./, `${h} ${JSON.stringify(o)}`);
  }
  assert.match(open(section(run({}, [{ level: 'action', kind: 'review_overdue', id: 'RM-GONE' }]), 'problems')), /Review overdue/);
  const two = section(run({ forecast: '2026-01-01', status: 'missed' }, [{ level: 'action', kind: 'review_overdue', id: 'RM-1' }]), 'problems'); assert.equal((two.match(/<h3>Road\.<\/h3>/g) || []).length, 1); assert.match(two, /Review overdue/); assert.match(two, /Missed/);
  const bad = world(); bad.roadmap = {}; assert.match(open(section(home(bad), 'problems')), /The roadmap: we could not read all of it, or it is too old/); assert.equal(mark(home(bad)), '?');
});
test('both stale banners come before the header and the nav, on every page', () => {
  for (const h of pages(world(), (m) => { m.fresh = false; })) { const body = h.slice(h.indexOf('<body')); const head = Math.min(...['<nav', '<section'].map((t) => body.indexOf(t)).filter((x) => x > 0)); assert.ok(head > 0); for (const b of ['id="checker-stale"', 'Source stale or unreadable']) { const i = body.indexOf(b); assert.ok(i > 0 && i < head, b); } assert.ok(body.indexOf('class="skip"') < body.indexOf('id="checker-stale"')); }
  for (const h of pages(world())) assert.doesNotMatch(h, /Source stale or unreadable/);
});
test('no empty detail, a missed item says so, and the row counts what is open', () => {
  const w = world(); w.commitments.exceptions = [{ level: 'action', kind: 'missed', occurrence_id: 'W@2026-01-08', responsibility_id: 'W', acting_owner: 'agent:eng', detail: '' }]; w.roadmap.views.pm.now = [{ id: 'RM-1', title: 'Road.', status: 'missed', owner: 'agent:eng' }]; const h = home(w);
  assert.doesNotMatch(h, /<p class="quiet"><\/p>/); assert.match(line(section(h, 'roadmap')), /Road\. Missed/); assert.doesNotMatch(text(h), LATE);
  const ask = (n, o) => ({ n, id: `RR-CMT-00${n}`, kind: 'task', question: `Q${n}`, options: ['Done'], closes: ['Done'], due_at: '2026-01-12T17:00:00Z', ...o });
  const a = world(); a.asks.asks = [ask(1), ask(2, { answered: { answer: 'Done', at: AT } })]; assert.equal(row(home(a, (m) => { m.schedule = new Map([['RR-CMT-002', { kind: 'one_off' }]]); }), 'waiting').claim.count, '1');
  assert.match(h, /id="sendstate"[^>]* hidden/);
});
test('an open recorded answer says there is no record that it closes the card, only when the list is proven', () => {
  const w = world(); w.asks.asks = [{ n: 1, id: 'RR-CMT-001', kind: 'task', question: 'Q', options: ['Done'], closes: ['Done'], due_at: '2026-01-12T17:00:00Z', answered: { answer: 'Discuss', at: AT } }];
  assert.match(text(home(w)).replace(/\s+/g, ' '), /Still open: no record that this answer closes it unknown whether this answer closes it \./); w.asks.generated_at = '2026-01-10T10:00:00Z'; const t = text(home(w)).replace(/\s+/g, ' '); assert.match(t, /Still open: unknown whether this answer closes it/); assert.doesNotMatch(t, /no record/);
});

test('doubt is said beside what was found, and is in the mark', () => {
  const ok = (m) => { for (const f of m.functions) f.kpis = []; for (const a of m.agents) a.tasks = []; m.requests = []; };
  assert.equal(mark(home(world(), ok)), '0'); const r = world(); delete r.roadmap.generated_at; assert.equal(mark(home(r, ok)), '?');
  r.roadmap.views.pm.now = [{ id: 'RM-1', title: 'Road.', status: 'approved', owner: 'agent:eng' }]; assert.ok(text(section(home(r, ok), 'roadmap')).includes(QUIET.planned.else)); assert.match(section(home(r, ok), 'roadmap'), /Road\./);
  const c = world(); c.commitments.from = '2026-01-10T10:00:00Z'; c.commitments.items = [item({ state: 'blocked' }), item({ occurrence_id: 'X@2026-01-13', title: 'Next.' })]; const h = home(c, ok);
  assert.match(section(h, 'problems'), /This list may be missing something\. We could not check everything\./); assert.match(section(h, 'problems'), /The list of promised work: we could not read all of it, or it is too old/); assert.match(section(h, 'problems'), /Work\./); assert.ok(text(section(h, 'next')).includes(QUIET.due.else)); assert.match(section(h, 'next'), /Next\./); assert.equal(mark(h), '?'); assert.match(row(h, 'problems').claim.words, /Work\.[\s\S]*We could not check the rest/);
  const old = world(); old.roadmap.generated_at = '2026-01-10T11:41:00Z'; assert.match(home(old), /data-problems="2026-01-10T11:41:00Z"/);
});
test('an overdue request is counted once, and the number stays when some request has no row', () => {
  const run = (value) => home(world(), (m) => { for (const f of m.functions) f.kpis = []; for (const a of m.agents) a.tasks = []; m.requests = [{ subject: 'Please answer', url: 'https://example.com/1', due: '2026-01-09T09:00:00Z', from: 'agent:arch', to: ['agent:eng'] }]; m.functions[0].kpis = [{ id: 'requests_overdue', name: 'Overdue agent requests', value, status: 'attention', source: 'x' }]; });
  assert.equal(problems(run(1)).length, 1); assert.equal(problems(run(2)).length, 2); assert.doesNotMatch(open(section(run(1), 'problems')), /Please answer/, 'its name only in Details');
});

const bare = (m) => { for (const f of m.functions) f.kpis = []; for (const a of m.agents) a.tasks = []; m.requests = []; };
const rowsIn = (h) => problems(h).length; const nav = (h) => String(problems(h).length); const mark = (h) => row(h, 'problems').claim.count;
const road = (o) => ({ id: 'RM-1', title: 'Road.', status: 'missed', owner: 'agent:eng', forecast: '2026-02-01', ...o });
test('problems that share an id stay separate rows and are all counted', () => {
  const r = world(); r.roadmap.views = { pm: { now: [road({ title: 'One.' }), road({ title: 'Two.' })], later: [road({ title: 'Three.' })] }, it: { now: [road({ title: 'Four.' })] } }; let h = home(r, bare); for (const t of ['One', 'Two', 'Three', 'Four']) assert.match(open(section(h, 'problems')), new RegExp(`<h3>${t}\\.</h3>`)); assert.equal(rowsIn(h), 4); assert.equal(nav(h), '4');
  r.roadmap.exceptions = [{ level: 'action', kind: 'review_overdue', id: 'RM-1' }]; h = home(r, bare); assert.equal(rowsIn(h), 4); assert.equal((section(h, 'problems').match(/Review overdue/g) || []).length, 4, 'an exception that names them is on each');
  for (const id of [undefined, null, '', 'RM-GONE']) { const e = world(); e.roadmap.exceptions = [{ level: 'action', kind: 'review_overdue', id }, { level: 'action', kind: 'forecast_slipped', id }, { level: 'note', kind: 'review_overdue', id }]; h = home(e, bare); assert.equal(rowsIn(h), 3, String(id)); assert.equal(nav(h), '3'); }
  const c = world(); c.commitments.items = [item({ state: 'blocked', title: 'A.' }), item({ state: 'blocked', title: 'B.' })]; h = home(c, bare); for (const t of ['A', 'B']) assert.match(open(section(h, 'problems')), new RegExp(`<h3>${t}\\.</h3>`)); assert.equal(nav(h), '2');
  c.commitments.exceptions = [{ level: 'action', kind: 'duplicate', occurrence_id: 'W@2026-01-12', responsibility_id: 'W', acting_owner: 'agent:eng', detail: '2 records' }]; h = home(c, bare); assert.equal(nav(h), '3'); for (const t of ['A', 'B']) assert.match(open(section(h, 'problems')), new RegExp(`<h3>${t}\\.</h3>`));
  for (const occurrence_id of [undefined, null, '']) { const n = world(); n.commitments.items = [item({ occurrence_id, state: 'blocked', title: 'A.' }), item({ occurrence_id, state: 'blocked', title: 'B.' })]; h = home(n, bare); assert.equal(rowsIn(h), 2, String(occurrence_id)); }
});
test('the same record in both lists is one problem; a different one in each is two', () => {
  const same = world(); same.commitments.items = [item({ state: 'blocked', due_at: '2026-01-12T17:00:00.000Z' })]; same.commitments.ready_open = [item({ state: 'blocked' })]; assert.equal(nav(home(same, bare)), '1');
  for (const o of [{ due_at: '2026-01-13T17:00:00Z' }, { state: 'missed' }, { acting_owner: 'agent:arch' }, { responsibility_id: 'V' }, { title: 'Other.' }]) { const w = world(); w.commitments.items = [item({ state: 'blocked' })]; w.commitments.ready_open = [item({ state: 'blocked', ...o })]; assert.equal(nav(home(w, bare)), '2', JSON.stringify(o)); }
  const two = world(); two.commitments.items = [item({ state: 'blocked' }), item({ state: 'blocked' })]; two.commitments.ready_open = [item({ state: 'blocked' }), item({ state: 'blocked' }), item({ state: 'blocked' })]; assert.equal(nav(home(two, bare)), '3');
  const f = world(); f.commitments.items = [item({ state: 'blocked' })]; f.commitments.ready_open = [item({ state: 'blocked' })]; f.commitments.exceptions = [{ level: 'action', kind: 'unnamed_blocker', occurrence_id: 'W@2026-01-12', responsibility_id: 'W', acting_owner: 'agent:eng' }]; assert.equal(nav(home(f, bare)), '1', 'flagged and listed twice is one');
});
test('an unknown roadmap horizon is shown, and nothing may be claimed about the roadmap', () => {
  for (const [key, status, forecast, problem] of [['soon', 'proposed', '2026-02-01', false], ['soon', 'proposed', '2026-01-01', true], ['Now', 'in_progress', '2026-02-01', false], ['', 'missed', '2026-02-01', true], ['__proto__x', 'approved', undefined, false]]) {
    const w = world(); w.roadmap.views.pm[key] = [road({ status, forecast })]; assert.ok(roadmapDoubt(load(w)).length, key); const h = home(w, bare); const s = section(h, 'roadmap'); assert.match(open(s), /Road\./, key); assert.match(open(s), /Horizon not recognised/); assert.ok(!text(h).includes(QUIET.planned.say)); assert.ok(text(s).includes(QUIET.planned.else)); assert.equal(/<h3>Road\./.test(open(section(h, 'problems'))), problem, key); assert.equal(mark(h), '?');
  }
  const done = world(); done.roadmap.views.pm.soon = [road({ status: 'done' })]; assert.match(section(home(done, bare), 'roadmap'), /Road\./); for (const bad of [null, {}, 'x', [null], [{ id: 'a' }]]) { const w = world(); w.roadmap.views.pm.soon = bad; assert.ok(roadmapDoubt(load(w)).length); assert.doesNotThrow(() => home(w, bare)); }
  for (const views of [{ pm: { now: [] } }, { pm: {} }, {}]) { const w = world(); w.roadmap.views = views; assert.deepEqual(roadmapDoubt(load(w)), [], JSON.stringify(views)); }
  const gone = world(); gone.roadmap = null; assert.ok(roadmapDoubt(load(gone)).length); assert.ok(text(home(gone, bare)).includes(QUIET.planned.else));
  const src = world(); src.roadmap.exceptions = [{ level: 'action', kind: 'source_unreadable', id: 'roadmap' }]; assert.equal(rowsIn(home(src, bare)), 0); assert.equal(mark(home(src, bare)), '?');
});
